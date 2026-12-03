// Minimal Firestore REST client for the Worker (service account auth, no dependencies).
export interface Env { FIREBASE_PROJECT_ID: string; ALLOWED_ORIGIN: string; FIREBASE_SERVICE_ACCOUNT_JSON: string }
export type Pre = { exists: boolean } | { updateTime: string };
export interface Write { op: "set" | "patch"; path: string; data: Record<string, unknown>; pre?: Pre }
export interface Doc { data: any; updateTime: string }

const b64u = (s: string) => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
let cached: { t: string; e: number } | null = null;

async function token(env: Env): Promise<string> {
  if (cached && cached.e > Date.now() + 60_000) return cached.t;
  const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON), now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64u(JSON.stringify({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/datastore", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }));
  const der = Uint8Array.from(atob(String(sa.private_key).replace(/-----[^-]+-----|\s/g, "")), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${head}.${claim}`)));
  const jwt = `${head}.${claim}.${b64u(String.fromCharCode(...sig))}`;
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${jwt}` });
  const j = await r.json() as any;
  if (!j.access_token) throw new Error("token_failed");
  cached = { t: j.access_token, e: Date.now() + (j.expires_in || 3600) * 1000 };
  return cached.t;
}

const enc = (v: any): any =>
  v === null ? { nullValue: null } : typeof v === "boolean" ? { booleanValue: v } :
  typeof v === "number" ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }) :
  typeof v === "string" ? { stringValue: v } : v instanceof Date ? { timestampValue: v.toISOString() } :
  Array.isArray(v) ? { arrayValue: { values: v.map(enc) } } : { mapValue: { fields: encF(v) } };
const encF = (o: Record<string, any>) => Object.fromEntries(Object.entries(o).filter(([, x]) => x !== undefined).map(([k, x]) => [k, enc(x)]));
const dec = (v: any): any =>
  "stringValue" in v ? v.stringValue : "integerValue" in v ? Number(v.integerValue) : "doubleValue" in v ? v.doubleValue :
  "booleanValue" in v ? v.booleanValue : "timestampValue" in v ? v.timestampValue : "arrayValue" in v ? (v.arrayValue.values || []).map(dec) :
  "mapValue" in v ? decF(v.mapValue.fields || {}) : null;
const decF = (f: Record<string, any>) => Object.fromEntries(Object.entries(f).map(([k, x]) => [k, dec(x)]));

const root = (env: Env) => `projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents`;
const call = async (env: Env, url: string, body: unknown) => {
  const r = await fetch(`https://firestore.googleapis.com/v1/${url}`, { method: "POST", headers: { Authorization: `Bearer ${await token(env)}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(r.status === 409 || r.status === 400 || r.status === 412 ? "conflict" : "firestore_error");
  return r.json() as Promise<any>;
};

export async function getMany(env: Env, paths: string[]): Promise<(Doc | null)[]> {
  if (!paths.length) return [];
  const res = await call(env, `${root(env)}:batchGet`, { documents: paths.map(p => `${root(env)}/${p}`) });
  const map = new Map<string, Doc>();
  for (const x of res) if (x.found) map.set(x.found.name, { data: decF(x.found.fields || {}), updateTime: x.found.updateTime });
  return paths.map(p => map.get(`${root(env)}/${p}`) || null);
}
export const getDoc = async (env: Env, path: string) => (await getMany(env, [path]))[0];

export async function commit(env: Env, writes: Write[]): Promise<void> {
  await call(env, `${root(env)}:commit`, { writes: writes.map(w => ({
    update: { name: `${root(env)}/${w.path}`, fields: encF(w.data) },
    ...(w.op === "patch" ? { updateMask: { fieldPaths: Object.keys(w.data) } } : {}),
    ...(w.pre ? { currentDocument: w.pre } : {}),
  })) });
}
