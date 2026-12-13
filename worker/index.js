// TOKYO API — Cloudflare Worker
//
// المسارات (كلها POST وتحتاج Firebase ID token في Authorization: Bearer):
//   /orders          شراء منتج من رصيد المحفظة (السعر والخصم يتحسبوا هنا، مش في المتصفح) + إشعار للإدارة
//   /deposits/notify تنبيه الأدمن بطلب إيداع جديد
//   /tickets/notify  تنبيه الأدمن بتذكرة دعم جديدة
//   /push/token      حفظ رمز إشعارات جهاز الأدمن (أدمن فقط)
//   /push/test       إشعار تجريبي (أدمن فقط)
//   GET /health
//
// المتغيرات (wrangler secret / vars):
//   FIREBASE_SERVICE_ACCOUNT_JSON  مفتاح حساب الخدمة كامل (secret)
//   FIREBASE_PROJECT_ID            اختياري، الافتراضي من حساب الخدمة
//   ALLOWED_ORIGINS                اختياري، قائمة مفصولة بفواصل. الافتراضي *
//   FIRESTORE_URL                  للتطوير مع المحاكي فقط: http://localhost:8085/v1

const JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
const SCOPES = "https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging";

class HttpError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

// ---------- base64url ----------

const b64urlEncode = (bytes) => {
  let bin = "";
  for (const b of new Uint8Array(bytes)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const b64urlDecode = (str) => {
  const s = str.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(s + "=".repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const utf8 = (s) => new TextEncoder().encode(s);

// ---------- التحقق من Firebase ID token ----------

let jwksCache = { keys: null, expires: 0 };

async function fetchJwks() {
  if (jwksCache.keys && jwksCache.expires > Date.now()) return jwksCache.keys;
  const res = await fetch(JWKS_URL);
  if (!res.ok) throw new HttpError(503, "server_error");
  const { keys } = await res.json();
  const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get("cache-control") || "")?.[1] || 3600);
  jwksCache = { keys, expires: Date.now() + maxAge * 1000 };
  return keys;
}

export async function verifyIdToken(token, projectId, getKeys = fetchJwks) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) throw new HttpError(401, "unauthenticated");

  let header, payload;
  try {
    header = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[0])));
    payload = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1])));
  } catch {
    throw new HttpError(401, "unauthenticated");
  }
  if (header.alg !== "RS256" || !header.kid) throw new HttpError(401, "unauthenticated");

  const jwk = (await getKeys()).find((k) => k.kid === header.kid);
  if (!jwk) throw new HttpError(401, "unauthenticated");

  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlDecode(parts[2]), utf8(`${parts[0]}.${parts[1]}`));
  if (!valid) throw new HttpError(401, "unauthenticated");

  const now = Math.floor(Date.now() / 1000);
  const skew = 300;
  if (
    payload.aud !== projectId ||
    payload.iss !== `https://securetoken.google.com/${projectId}` ||
    typeof payload.sub !== "string" || !payload.sub || payload.sub.length > 128 ||
    !(payload.exp > now) ||
    !(payload.iat <= now + skew)
  ) {
    throw new HttpError(401, "unauthenticated");
  }
  return payload;
}

// ---------- حساب الخدمة و Firestore REST ----------

// يقبل المفتاح كملف JSON كامل، أو كمتغيرات منفصلة (FIREBASE_CLIENT_EMAIL و FIREBASE_PRIVATE_KEY)
function serviceAccount(env) {
  const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON || "{}");
  return {
    projectId: env.FIREBASE_PROJECT_ID || sa.project_id || "multitenant-a04d8",
    clientEmail: sa.client_email || env.FIREBASE_CLIENT_EMAIL,
    privateKey: String(sa.private_key || env.FIREBASE_PRIVATE_KEY || "").replace(/\\n/g, "\n")
  };
}

let tokenCache = { value: null, expires: 0 };

async function googleAccessToken(sa) {
  if (tokenCache.value && tokenCache.expires > Date.now() + 60_000) return tokenCache.value;
  if (!sa.clientEmail || !sa.privateKey) throw new Error("missing_service_account");

  const now = Math.floor(Date.now() / 1000);
  const head = b64urlEncode(utf8(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const claims = b64urlEncode(utf8(JSON.stringify({
    iss: sa.clientEmail, scope: SCOPES, aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600
  })));
  const der = Uint8Array.from(atob(sa.privateKey.replace(/-----[^-]+-----|\s/g, "")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, utf8(`${head}.${claims}`));

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${claims}.${b64urlEncode(sig)}` })
  });
  const data = await res.json();
  if (!data.access_token) throw new Error("oauth_failed");
  tokenCache = { value: data.access_token, expires: Date.now() + (data.expires_in || 3600) * 1000 };
  return tokenCache.value;
}

const encodeValue = (v) => {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === "string") return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(encodeValue) } };
  return { mapValue: { fields: encodeFields(v) } };
};
const encodeFields = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined).map(([k, v]) => [k, encodeValue(v)]));

const decodeValue = (v) => {
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("stringValue" in v) return v.stringValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("timestampValue" in v) return v.timestampValue;
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(decodeValue);
  if ("mapValue" in v) return decodeFields(v.mapValue.fields || {});
  return null;
};
const decodeFields = (fields) => Object.fromEntries(Object.entries(fields || {}).map(([k, v]) => [k, decodeValue(v)]));

function firestore(env) {
  const sa = serviceAccount(env);
  const emulator = Boolean(env.FIRESTORE_URL);
  const root = `projects/${sa.projectId}/databases/(default)/documents`;
  const base = `${env.FIRESTORE_URL || "https://firestore.googleapis.com/v1"}/${root}`;

  const call = async (url, init = {}) => {
    const token = emulator ? "owner" : await googleAccessToken(sa);
    const res = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } });
    if (res.status === 404) return null;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error?.message || `firestore_${res.status}`);
      err.status = res.status;
      throw err;
    }
    return data;
  };

  const docName = (path) => `${root}/${path}`;

  return {
    sa,
    async get(path) {
      const doc = await call(`${base}/${path}`);
      return doc ? { data: decodeFields(doc.fields), updateTime: doc.updateTime } : null;
    },
    // قراءة عدة مستندات في طلب واحد (داخل معاملة لو تم تمرير transaction)
    async getMany(paths, transaction) {
      const body = { documents: paths.map(docName) };
      if (transaction) body.transaction = transaction;
      const rows = await call(`${base}:batchGet`, { method: "POST", body: JSON.stringify(body) });
      const byName = new Map(rows.filter((r) => r.found).map((r) => [r.found.name, r.found]));
      return paths.map((p) => {
        const doc = byName.get(docName(p));
        return doc ? { data: decodeFields(doc.fields), updateTime: doc.updateTime } : null;
      });
    },
    async list(collection) {
      const data = await call(`${base}/${collection}?pageSize=300`);
      return (data?.documents || []).map((d) => ({ id: d.name.split("/").pop(), data: decodeFields(d.fields) }));
    },
    async beginTransaction() {
      const data = await call(`${base}:beginTransaction`, { method: "POST", body: "{}" });
      return data.transaction;
    },
    async rollback(transaction) {
      await call(`${base}:rollback`, { method: "POST", body: JSON.stringify({ transaction }) }).catch(() => {});
    },
    // writes: [{ path, data, merge?: string[], exists?: boolean, updateTime?: string, serverTime?: string[] }]
    async commit(writes, transaction) {
      const body = {
        writes: writes.map((w) => {
          const out = { update: { name: docName(w.path), fields: encodeFields(w.data) } };
          // الحقول اللي ياخذوا وقت الخادم ما يتحطوش في updateMask
          if (w.merge) out.updateMask = { fieldPaths: w.merge.filter((f) => !w.serverTime?.includes(f)) };
          if (w.exists !== undefined) out.currentDocument = { exists: w.exists };
          if (w.updateTime) out.currentDocument = { updateTime: w.updateTime };
          if (w.serverTime) out.updateTransforms = w.serverTime.map((fieldPath) => ({ fieldPath, setToServerValue: "REQUEST_TIME" }));
          return out;
        })
      };
      if (transaction) body.transaction = transaction;
      return call(`${base}:commit`, { method: "POST", body: JSON.stringify(body) });
    },
    async remove(path) {
      await call(`${base}/${path}`, { method: "DELETE" });
    }
  };
}

// ---------- منطق المتجر ----------

const randomId = () => b64urlEncode(crypto.getRandomValues(new Uint8Array(15))).replace(/[-_]/g, "x");

export function walletBalanceOf(user) {
  if (user.walletBalance !== undefined) return Math.max(0, Math.trunc(Number(user.walletBalance) || 0));
  if (user.balance !== undefined) return Math.max(0, Math.trunc(Number(user.balance) || 0));
  return Math.max(0, Object.values(user.wallets || {}).reduce((s, v) => s + (Number(v) || 0), 0));
}

// نفس قواعد عرض الباقات في المتجر: باقة وحيدة بدون اسم = سعر مباشر
export function resolvePrice(product, optionIndex) {
  const options = Array.isArray(product.options) ? product.options.filter((o) => o && !o.off) : [];
  const single = options.length === 1 ? String(options[0].label || "").trim() : "";
  const hasPackages = options.length > 1 || (options.length === 1 && single && single !== "باقة أساسية");

  if (hasPackages) {
    const opt = options[optionIndex];
    if (!Number.isInteger(optionIndex) || !opt) throw new HttpError(400, "bad_request");
    return { price: Math.trunc(Number(opt.price) || 0), optionLabel: String(opt.label || "") };
  }
  const price = options.length === 1 ? options[0].price : product.price;
  return { price: Math.trunc(Number(price) || 0), optionLabel: "" };
}

async function createOrder(env, uid, body, ctx) {
  const productId = String(body.productId || "");
  const input = String(body.input || "").trim().slice(0, 120);
  if (!/^[\w-]{1,128}$/.test(productId)) throw new HttpError(400, "bad_request");

  const fs = firestore(env);
  // محاولة ثانية لو تعارضت المعاملة مع عملية ثانية على نفس الحساب
  for (let attempt = 0; attempt < 3; attempt++) {
    const tx = await fs.beginTransaction();
    try {
      const [product, user] = await fs.getMany([`products/${productId}`, `users/${uid}`], tx);
      if (!product || product.data.published === false || product.data.available === false) throw new HttpError(409, "unavailable");
      if (!user) throw new HttpError(400, "bad_request");

      const p = product.data;
      const { price, optionLabel } = resolvePrice(p, body.optionIndex === undefined ? undefined : Number(body.optionIndex));
      if (!(price > 0)) throw new HttpError(409, "unavailable");

      const needsInput = Boolean(p.needsInput ?? p.requirements);
      if (needsInput && !input) throw new HttpError(400, "bad_request");

      const balance = walletBalanceOf(user.data);
      if (balance < price) throw new HttpError(409, "insufficient_funds");

      const orderId = randomId();
      await fs.commit([
        { path: `users/${uid}`, data: { walletBalance: balance - price }, merge: ["walletBalance"] },
        {
          path: `orders/${orderId}`,
          exists: false,
          serverTime: ["createdAt"],
          data: {
            userId: uid,
            no: String(Date.now()).slice(-6),
            productId,
            productName: String(p.name || ""),
            optionLabel,
            input: needsInput ? input : "",
            price,
            total: price,
            status: "pending",
            payment: { status: "paid", method: "wallet" }
          }
        }
      ], tx);
      const push = sendPush(fs, {
        title: "طلب شراء جديد",
        body: `${p.name || "منتج"}${optionLabel ? ` · ${optionLabel}` : ""} · ${fromCents(price)} د.ل`,
        url: "/admin.html#orders"
      }).catch((err) => console.error("push", err));
      // الإشعار يكمل في الخلفية بدون ما يأخر رد الشراء
      if (ctx?.waitUntil) ctx.waitUntil(push);
      else await push;
      return { ok: true, orderId, balance: balance - price };
    } catch (err) {
      await fs.rollback(tx);
      if (err instanceof HttpError) throw err;
      if (err.status === 409) continue; // ABORTED: تعارض مع معاملة ثانية
      throw err;
    }
  }
  throw new HttpError(409, "conflict");
}

async function isAdmin(fs, uid) {
  const user = await fs.get(`users/${uid}`);
  return user?.data.role === "admin";
}

// رموز الأجهزة لحسابات مازالت admin فقط. لو حساب انشالت منه الصلاحية، جهازه ينمسح
// وما يوصله حتى إشعار فيه بيانات العملاء.
export async function adminTokens(fs) {
  const tokens = await fs.list("adminPushTokens");
  if (!tokens.length) return [];
  const owners = await fs.getMany(tokens.map((t) => `users/${t.id}`));
  const keep = [];
  for (const [i, t] of tokens.entries()) {
    if (owners[i]?.data.role === "admin" && t.data.fcmToken) keep.push(t);
    else await fs.remove(`adminPushTokens/${t.id}`).catch(() => {});
  }
  return keep;
}

async function sendPush(fs, { title, body, url = "/admin.html" }) {
  const tokens = await adminTokens(fs);
  if (!tokens.length) return 0;
  const accessToken = await googleAccessToken(fs.sa);
  let sent = 0;
  for (const t of tokens) {
    const res = await fetch(`https://fcm.googleapis.com/v1/projects/${fs.sa.projectId}/messages:send`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        message: {
          token: t.data.fcmToken,
          data: { title, body, url },
          webpush: { notification: { title, body, icon: "/tokyo-mark.png" }, fcm_options: { link: url } }
        }
      })
    });
    if (res.ok) sent++;
    else if (res.status === 404) await fs.remove(`adminPushTokens/${t.id}`).catch(() => {});
  }
  return sent;
}

// إشعار الإدارة بإيداع أو تذكرة جديدة. العميل ينادي هذا بعد ما ينشئ المستند.
const NOTIFY = {
  deposit: {
    collection: "deposits",
    waiting: (d) => (d.status || "pending") === "pending",
    message: (d) => ({
      title: "طلب إيداع جديد",
      body: `${fromCents(d.amount)} د.ل عبر ${d.methodName || "تحويل"}${d.userName ? ` · ${d.userName}` : ""}`,
      url: "/admin.html#deposits"
    })
  },
  ticket: {
    collection: "tickets",
    waiting: (t) => (t.status || "open") === "open",
    message: (t) => ({
      title: `تذكرة دعم: ${t.subject || "استفسار"}`,
      body: `${t.userName || t.userEmail || ""}: ${String(t.message || "").slice(0, 120)}`,
      url: "/admin.html#tickets"
    })
  }
};

const NOTIFY_GAP_MS = 30_000;
const fromCents = (v) => ((Number(v) || 0) / 100).toFixed(2);

async function notifyNew(env, uid, body, type) {
  const kind = NOTIFY[type];
  const id = String(body.id || "");
  if (!/^[\w-]{1,128}$/.test(id)) throw new HttpError(400, "bad_request");

  const fs = firestore(env);
  const path = `${kind.collection}/${id}`;
  const doc = await fs.get(path);
  if (!doc || doc.data.userId !== uid) throw new HttpError(404, "not_found");
  if (!kind.waiting(doc.data) || doc.data.notifiedAt) return { ok: true, sent: 0 };

  // تعليم المستند قبل الإرسال حتى ما يتكرر الإشعار لو العميل نادى مرتين
  await fs.commit([{ path, data: {}, merge: ["notifiedAt"], updateTime: doc.updateTime, serverTime: ["notifiedAt"] }]);

  // إشعار وحدة كل 30 ثانية لنفس العميل، باش ما يقدرش يغرق جهاز الأدمن بإشعارات
  const limitPath = `pushLimits/${uid}`;
  const last = await fs.get(limitPath);
  if (last && Date.now() - Number(last.data.at || 0) < NOTIFY_GAP_MS) return { ok: true, sent: 0 };
  await fs.commit([{ path: limitPath, data: { at: Date.now() } }]);

  const sent = await sendPush(fs, kind.message(doc.data)).catch((err) => {
    console.error("push", err);
    return 0;
  });
  return { ok: true, sent };
}

async function saveAdminToken(env, uid, body) {
  const token = String(body.token || "").trim();
  if (!token || token.length > 4096) throw new HttpError(400, "bad_request");
  const fs = firestore(env);
  if (!(await isAdmin(fs, uid))) throw new HttpError(403, "forbidden");
  await fs.commit([{ path: `adminPushTokens/${uid}`, data: { fcmToken: token }, merge: ["fcmToken", "updatedAt"], serverTime: ["updatedAt"] }]);
  return { ok: true };
}

async function testPush(env, uid) {
  const fs = firestore(env);
  if (!(await isAdmin(fs, uid))) throw new HttpError(403, "forbidden");
  const sent = await sendPush(fs, { title: "إشعار تجريبي", body: "الإشعارات شغالة على هذا الجهاز" });
  return { ok: true, sent };
}

// ---------- HTTP ----------

export const _test = { firestore };

export const ROUTES = {
  "/orders": createOrder,
  "/deposits/notify": (env, uid, body) => notifyNew(env, uid, body, "deposit"),
  "/tickets/notify": (env, uid, body) => notifyNew(env, uid, body, "ticket"),
  "/push/token": saveAdminToken,
  "/push/test": testPush
};

function corsHeaders(request, env) {
  const allowed = String(env.ALLOWED_ORIGINS || "*").split(",").map((s) => s.trim()).filter(Boolean);
  const origin = request.headers.get("Origin") || "";
  const allow = allowed.includes("*") ? "*" : allowed.includes(origin) ? origin : allowed[0];
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin"
  };
}

export default {
  async fetch(request, env, ctx) {
    const cors = corsHeaders(request, env);
    const json = (data, status = 200) =>
      new Response(JSON.stringify(data), { status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8" } });

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    const { pathname } = new URL(request.url);
    if (request.method === "GET" && pathname === "/health") return json({ ok: true });

    const handler = ROUTES[pathname];
    if (!handler) return json({ error: "not_found" }, 404);
    if (request.method !== "POST") return json({ error: "bad_request" }, 405);

    try {
      const auth = request.headers.get("Authorization") || "";
      if (!auth.startsWith("Bearer ")) throw new HttpError(401, "unauthenticated");
      const projectId = serviceAccount(env).projectId;
      const user = await verifyIdToken(auth.slice(7).trim(), projectId);

      const body = await request.json().catch(() => null);
      if (!body || typeof body !== "object") throw new HttpError(400, "bad_request");

      return json(await handler(env, user.sub, body, ctx));
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.code }, err.status);
      console.error(pathname, err);
      return json({ error: "server_error" }, 500);
    }
  }
};
