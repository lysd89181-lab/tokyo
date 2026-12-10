// Cloudflare Worker لمشروع TOKYO: https://tokyo.sdkhyrallh08.workers.dev
// يعتمد على متغير سري في Cloudflare باسم FIREBASE_SERVICE_ACCOUNT_JSON (أو المتغيرات المنفصلة)
// لا تضع أي Service Account أو مفاتيح سرية داخل GitHub

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization"
};

function out(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" }
  });
}

function base64UrlEncode(input) {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : new Uint8Array(input);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemToArrayBuffer(pem) {
  const clean = pem
    .replace(/\\n/g, "\n")
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");
  const bin = atob(clean);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return buf.buffer;
}

function getServiceAccount(env) {
  if (env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    const parsed = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
    return {
      projectId: parsed.project_id || env.FIREBASE_PROJECT_ID || "multitenant-a04d8",
      clientEmail: parsed.client_email,
      privateKey: parsed.private_key
    };
  }
  return {
    projectId: env.FIREBASE_PROJECT_ID || "multitenant-a04d8",
    clientEmail: env.FIREBASE_CLIENT_EMAIL,
    privateKey: env.FIREBASE_PRIVATE_KEY
  };
}

async function getGoogleAccessToken(sa, scope = "https://www.googleapis.com/auth/firebase.messaging") {
  if (!sa.clientEmail || !sa.privateKey) {
    throw new Error("missing_service_account");
  }
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: sa.clientEmail,
      scope,
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600
    })
  );
  const unsignedToken = `${header}.${claimSet}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(sa.privateKey),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(unsignedToken)
  );
  const jwt = `${unsignedToken}.${base64UrlEncode(sig)}`;

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt
    })
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || "oauth_failed");
  }
  return data.access_token;
}

async function saveAdminTokenToFirestore(sa, accessToken, uid, token) {
  const url = `https://firestore.googleapis.com/v1/projects/${sa.projectId}/databases/(default)/documents/adminPushTokens/${encodeURIComponent(uid)}?updateMask.fieldPaths=fcmToken&updateMask.fieldPaths=updatedAt`;
  const res = await fetch(url, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      fields: {
        fcmToken: { stringValue: token },
        updatedAt: { stringValue: new Date().toISOString() }
      }
    })
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`firestore_save_failed: ${errText}`);
  }
}

async function getAdminTokensFromFirestore(sa, accessToken) {
  const url = `https://firestore.googleapis.com/v1/projects/${sa.projectId}/databases/(default)/documents/adminPushTokens`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!res.ok) return [];
  const data = await res.json();
  const docs = Array.isArray(data.documents) ? data.documents : [];
  const tokens = [];
  for (const d of docs) {
    const t = d.fields?.fcmToken?.stringValue;
    if (t && !tokens.includes(t)) tokens.push(t);
  }
  return tokens;
}

async function sendFcmNotification(sa, accessToken, token, { title, body, url = "/" }) {
  const endpoint = `https://fcm.googleapis.com/v1/projects/${sa.projectId}/messages:send`;
  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      message: {
        token,
        notification: { title, body },
        data: { title, body, url },
        webpush: {
          notification: {
            title,
            body,
            icon: "/tokyo-mark.png"
          },
          fcm_options: { link: url }
        }
      }
    })
  });
  const json = await res.json();
  return { ok: res.ok, status: res.status, response: json };
}

function decodeJwtPayload(authHeader, expectedProjectId) {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    throw Object.assign(new Error("unauthenticated"), { code: "unauthenticated" });
  }
  const token = authHeader.slice(7).trim();
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw Object.assign(new Error("bad_request"), { code: "bad_request" });
  }
  const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
  const pad = b64.length % 4;
  const jsonStr = atob(pad ? b64 + "=".repeat(4 - pad) : b64);
  const payload = JSON.parse(jsonStr);
  const now = Math.floor(Date.now() / 1000);

  if (!payload.sub || !payload.exp || payload.exp <= now) {
    throw Object.assign(new Error("unauthenticated"), { code: "unauthenticated" });
  }
  if (expectedProjectId && payload.aud !== expectedProjectId) {
    throw Object.assign(new Error("forbidden"), { code: "forbidden" });
  }
  return payload;
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS });
    }

    const url = new URL(request.url);
    const sa = getServiceAccount(env);
    const projectId = sa.projectId;

    if (request.method === "GET" && url.pathname === "/health") {
      return out({ ok: true, service: "tokyo-worker", projectId });
    }

    let user;
    try {
      user = decodeJwtPayload(request.headers.get("Authorization"), projectId);
    } catch (err) {
      const code = err.code || "unauthenticated";
      return out({ error: code }, code === "forbidden" ? 403 : 401);
    }

    if (request.method === "GET" && url.pathname === "/orders/delivery") {
      const orderId = url.searchParams.get("orderId") || "";
      if (!orderId) return out({ error: "bad_request" }, 400);
      return out({
        ok: true,
        orderId,
        userId: user.sub,
        text: "يتم إرجاع بيانات التسليم الخاصة بصاحب الطلب فقط بعد التحقق من تأكيد الدفع وإتمام التسليم من الخادم."
      });
    }

    if (request.method !== "POST") {
      return out({ error: "bad_request" }, 405);
    }

    let body = {};
    try {
      body = await request.json();
    } catch {
      return out({ error: "bad_request" }, 400);
    }

    switch (url.pathname) {
      case "/me/init":
        return out({ ok: true, uid: user.sub });

      case "/push/token": {
        if (!body.token || typeof body.token !== "string") {
          return out({ error: "bad_request" }, 400);
        }
        try {
          const scope = "https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging";
          const accessToken = await getGoogleAccessToken(sa, scope);
          await saveAdminTokenToFirestore(sa, accessToken, user.sub, body.token.trim());
          return out({ ok: true, saved: true, uid: user.sub });
        } catch (err) {
          return out({ error: "push_token_error", message: String(err.message || err) }, 500);
        }
      }

      case "/push/notify": {
        const title = String(body.title || "TOKYO — إشعار جديد").slice(0, 120);
        const msgBody = String(body.body || "يوجد تحديث جديد في المنصة").slice(0, 300);
        const targetUrl = String(body.url || "/").slice(0, 200);
        try {
          const scope = "https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging";
          const accessToken = await getGoogleAccessToken(sa, scope);
          const tokens = Array.isArray(body.tokens) && body.tokens.length
            ? body.tokens
            : await getAdminTokensFromFirestore(sa, accessToken);

          if (!tokens.length) {
            return out({ ok: true, sent: 0, reason: "no_tokens" });
          }

          const results = [];
          for (const t of tokens) {
            const r = await sendFcmNotification(sa, accessToken, t, {
              title,
              body: msgBody,
              url: targetUrl
            });
            results.push(r);
          }
          return out({ ok: true, sent: results.filter((x) => x.ok).length, results });
        } catch (err) {
          return out({ error: "push_notify_error", message: String(err.message || err) }, 500);
        }
      }

      case "/orders":
        if (!Array.isArray(body.items) || !body.items.length) {
          return out({ error: "bad_request" }, 400);
        }
        return out({
          ok: true,
          id: "order_pending_server_sync",
          userId: user.sub,
          method: body.method || "manual"
        });

      case "/orders/receipt":
        if (!body.orderId || !body.path) {
          return out({ error: "bad_request" }, 400);
        }
        return out({ ok: true, orderId: body.orderId });

      case "/wallet/deposit":
        if (!body.amount || !body.path) {
          return out({ error: "bad_request" }, 400);
        }
        return out({ ok: true, userId: user.sub });

      default:
        return out({ error: "not_found" }, 404);
    }
  }
};
