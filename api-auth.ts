// Verifies Firebase ID tokens (RS256) with Web Crypto — no dependencies.
const JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
export interface AuthUser { uid: string; admin: boolean; email?: string }

const b64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const json = (s: string) => JSON.parse(new TextDecoder().decode(b64(s)));

export async function verifyIdToken(req: Request, projectId: string): Promise<AuthUser | null> {
  const h = req.headers.get("Authorization") || "";
  if (!h.startsWith("Bearer ")) return null;
  const [hp, pp, sp] = h.slice(7).split(".");
  if (!hp || !pp || !sp) return null;
  try {
    const header = json(hp), p = json(pp), now = Math.floor(Date.now() / 1000);
    if (header.alg !== "RS256") return null;
    if (p.aud !== projectId || p.iss !== `https://securetoken.google.com/${projectId}`) return null;
    if (!p.sub || p.exp < now || p.iat > now + 60) return null;
    const { keys } = await (await fetch(JWKS_URL, { cf: { cacheTtl: 3600 } } as RequestInit)).json() as { keys: JsonWebKey[] & { kid: string }[] };
    const jwk = (keys as any[]).find(k => k.kid === header.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64(sp), new TextEncoder().encode(`${hp}.${pp}`));
    return ok ? { uid: p.sub, admin: p.admin === true, email: p.email } : null;
  } catch { return null; }
}
