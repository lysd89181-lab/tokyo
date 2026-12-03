import { verifyIdToken, AuthUser } from "./api-auth";
import { Env, getDoc, getMany, commit, Write } from "./api-fs";

type Handler = (req: Request, env: Env, u: AuthUser) => Promise<Response>;
interface Route { method: string; path: string; auth: "none" | "user" | "admin"; handler: Handler }
class HttpError extends Error { constructor(public status: number, public code: string) { super(code); } }
const bad = (c = "bad_request", s = 400) => new HttpError(s, c);
const reply = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const rid = () => crypto.randomUUID().replace(/-/g, "").slice(0, 20);
const body = async (r: Request): Promise<any> => { try { const b = await r.json(); if (b && typeof b === "object") return b; } catch {} throw bad(); };
const str = (v: unknown, max: number, req = false) => { if (v === undefined || v === null || v === "") { if (req) throw bad(); return ""; } if (typeof v !== "string" || v.length > max) throw bad(); return v.trim(); };
const int = (v: unknown, min: number, max: number) => { if (!Number.isSafeInteger(v) || (v as number) < min || (v as number) > max) throw bad(); return v as number; };
const now = () => new Date();

// ---- user ----
const meInit: Handler = async (req, env, u) => {
  const b = await body(req);
  const [usr, wal] = await Promise.all([getDoc(env, `users/${u.uid}`), getDoc(env, `wallets/${u.uid}`)]);
  const w: Write[] = [];
  if (!usr) w.push({ op: "set", path: `users/${u.uid}`, data: { email: u.email || "", name: str(b.name, 60), createdAt: now() }, pre: { exists: false } });
  if (!wal) w.push({ op: "set", path: `wallets/${u.uid}`, data: { balance: 0, createdAt: now() }, pre: { exists: false } });
  if (w.length) await commit(env, w);
  return reply({ ok: true });
};

// ---- orders: prices are ALWAYS taken from the database, never from the client ----
const createOrder: Handler = async (req, env, u) => {
  const b = await body(req);
  if (b.method !== "wallet" && b.method !== "manual") throw bad();
  if (!Array.isArray(b.items) || b.items.length < 1 || b.items.length > 20) throw bad();
  const qty = new Map<string, number>();
  for (const i of b.items) { if (typeof i?.productId !== "string" || !ID.test(i.productId)) throw bad(); qty.set(i.productId, int(i.qty, 1, 10)); }
  const ids = [...qty.keys()], docs = await getMany(env, ids.map(i => `products/${i}`));
  let total = 0;
  const items = ids.map((id, k) => {
    const p = docs[k]?.data;
    if (!p || p.published !== true || p.available !== true || !Number.isSafeInteger(p.price) || p.price < 0) throw bad("unavailable");
    total += p.price * qty.get(id)!;
    return { productId: id, name: String(p.name), price: p.price, qty: qty.get(id)! };
  });
  const orderId = rid(), t = now();
  const order: Record<string, unknown> = { userId: u.uid, number: "TK-" + String(Math.floor(Math.random() * 1e6)).padStart(6, "0"), items, total, fulfillment: "pending", createdAt: t, updatedAt: t,
    payment: { method: b.method, status: b.method === "wallet" ? "paid" : "unpaid", receiptPath: null } };
  const w: Write[] = [{ op: "set", path: `orders/${orderId}`, data: order, pre: { exists: false } }];
  if (b.method === "wallet") {
    const wal = await getDoc(env, `wallets/${u.uid}`);
    if (!wal || wal.data.balance < total) throw bad("insufficient_funds", 402);
    const after = wal.data.balance - total;
    w.push({ op: "patch", path: `wallets/${u.uid}`, data: { balance: after }, pre: { updateTime: wal.updateTime } });
    w.push({ op: "set", path: `ledger/${rid()}`, data: { userId: u.uid, type: "order_payment", amount: -total, balanceAfter: after, ref: orderId, createdAt: t }, pre: { exists: false } });
  }
  await commit(env, w);
  return reply({ id: orderId });
};
const okPath = (p: unknown, uid: string) => typeof p === "string" && p.startsWith(`receipts/${uid}/`) && /^receipts\/[\w-]+\/[\w.-]+$/.test(p);
const submitReceipt: Handler = async (req, env, u) => {
  const b = await body(req);
  if (typeof b.orderId !== "string" || !ID.test(b.orderId) || !okPath(b.path, u.uid)) throw bad();
  const o = await getDoc(env, `orders/${b.orderId}`);
  if (!o || o.data.userId !== u.uid) throw bad("not_found", 404);
  const p = o.data.payment;
  if (p.method !== "manual" || (p.status !== "unpaid" && p.status !== "rejected")) throw bad("bad_state", 409);
  await commit(env, [{ op: "patch", path: `orders/${b.orderId}`, data: { payment: { ...p, status: "pending_review", receiptPath: b.path }, updatedAt: now() }, pre: { updateTime: o.updateTime } }]);
  return reply({ ok: true });
};
const getDelivery: Handler = async (req, env, u) => {
  const id = new URL(req.url).searchParams.get("orderId") || "";
  if (!ID.test(id)) throw bad();
  const o = await getDoc(env, `orders/${id}`);
  if (!o || o.data.userId !== u.uid) throw bad("not_found", 404);
  if (o.data.payment.status !== "paid" || o.data.fulfillment !== "delivered") throw bad("forbidden", 403);
  const d = await getDoc(env, `deliveries/${id}`);
  if (!d || d.data.userId !== u.uid) throw bad("not_found", 404);
  return reply({ text: d.data.text });
};

// ---- wallet ----
const requestDeposit: Handler = async (req, env, u) => {
  const b = await body(req);
  if (!okPath(b.path, u.uid)) throw bad();
  await commit(env, [{ op: "set", path: `deposits/${rid()}`, data: { userId: u.uid, amount: int(b.amount, 1, 1_000_000_000), receiptPath: b.path, status: "pending", createdAt: now() }, pre: { exists: false } }]);
  return reply({ ok: true });
};

// ---- admin ----
const review: Handler = async (req, env, u) => {
  const b = await body(req);
  if (typeof b.id !== "string" || !ID.test(b.id) || typeof b.approve !== "boolean") throw bad();
  const t = now();
  if (b.kind === "order") {
    const o = await getDoc(env, `orders/${b.id}`);
    if (!o) throw bad("not_found", 404);
    if (o.data.payment.status !== "pending_review") throw bad("bad_state", 409);
    await commit(env, [{ op: "patch", path: `orders/${b.id}`, data: { payment: { ...o.data.payment, status: b.approve ? "paid" : "rejected", reviewedBy: u.uid }, updatedAt: t }, pre: { updateTime: o.updateTime } }]);
  } else if (b.kind === "deposit") {
    const d = await getDoc(env, `deposits/${b.id}`);
    if (!d) throw bad("not_found", 404);
    if (d.data.status !== "pending") throw bad("bad_state", 409);
    const w: Write[] = [{ op: "patch", path: `deposits/${b.id}`, data: { status: b.approve ? "approved" : "rejected", reviewedBy: u.uid, reviewedAt: t }, pre: { updateTime: d.updateTime } }];
    if (b.approve) {
      const wal = await getDoc(env, `wallets/${d.data.userId}`), after = (wal?.data.balance || 0) + d.data.amount;
      w.push(wal ? { op: "patch", path: `wallets/${d.data.userId}`, data: { balance: after }, pre: { updateTime: wal.updateTime } }
                 : { op: "set", path: `wallets/${d.data.userId}`, data: { balance: after, createdAt: t }, pre: { exists: false } });
      w.push({ op: "set", path: `ledger/${rid()}`, data: { userId: d.data.userId, type: "deposit", amount: d.data.amount, balanceAfter: after, ref: b.id, createdAt: t }, pre: { exists: false } });
    }
    await commit(env, w);
  } else throw bad();
  return reply({ ok: true });
};
const fulfill: Handler = async (req, env) => {
  const b = await body(req);
  if (typeof b.orderId !== "string" || !ID.test(b.orderId)) throw bad();
  const text = str(b.delivery, 2000, true);
  const o = await getDoc(env, `orders/${b.orderId}`);
  if (!o) throw bad("not_found", 404);
  if (o.data.payment.status !== "paid" || o.data.fulfillment !== "pending") throw bad("bad_state", 409);
  const t = now();
  await commit(env, [
    { op: "set", path: `deliveries/${b.orderId}`, data: { userId: o.data.userId, text, createdAt: t }, pre: { exists: false } },
    { op: "patch", path: `orders/${b.orderId}`, data: { fulfillment: "delivered", updatedAt: t }, pre: { updateTime: o.updateTime } }]);
  return reply({ ok: true });
};
const upsert = (col: "products" | "categories"): Handler => async (req, env) => {
  const b = await body(req), id = b.id ? str(b.id, 64) : rid();
  if (!ID.test(id)) throw bad();
  const old = await getDoc(env, `${col}/${id}`), t = now();
  const base = { name: str(b.name, 120, true), published: b.published === true, updatedAt: t, createdAt: old ? old.data.createdAt : t };
  const data = col === "products"
    ? { ...base, price: int(b.price, 0, 1_000_000_000), categoryId: str(b.categoryId, 64), imageUrl: str(b.imageUrl, 500), description: str(b.description, 2000), requirements: str(b.requirements, 1000), delivery: str(b.delivery, 1000), available: b.available === true }
    : { ...base, order: int(b.order ?? 0, 0, 10000) };
  await commit(env, [{ op: "set", path: `${col}/${id}`, data }]);
  return reply({ id });
};
const saveSettings: Handler = async (req, env) => {
  const b = await body(req);
  await commit(env, [{ op: "set", path: "settings/public", data: { paymentInstructions: str(b.paymentInstructions, 2000), supportText: str(b.supportText, 2000), updatedAt: now() } }]);
  return reply({ ok: true });
};

const routes: Route[] = [
  { method: "GET", path: "/health", auth: "none", handler: async () => reply({ ok: true }) },
  { method: "POST", path: "/me/init", auth: "user", handler: meInit },
  { method: "POST", path: "/orders", auth: "user", handler: createOrder },
  { method: "POST", path: "/orders/receipt", auth: "user", handler: submitReceipt },
  { method: "GET", path: "/orders/delivery", auth: "user", handler: getDelivery },
  { method: "POST", path: "/wallet/deposit", auth: "user", handler: requestDeposit },
  { method: "POST", path: "/admin/review", auth: "admin", handler: review },
  { method: "POST", path: "/admin/fulfill", auth: "admin", handler: fulfill },
  { method: "POST", path: "/admin/products", auth: "admin", handler: upsert("products") },
  { method: "POST", path: "/admin/categories", auth: "admin", handler: upsert("categories") },
  { method: "POST", path: "/admin/settings", auth: "admin", handler: saveSettings },
];

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const cors: Record<string, string> = { "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN, Vary: "Origin", "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Allow-Methods": "GET,POST,OPTIONS" };
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const path = new URL(req.url).pathname, route = routes.find(r => r.method === req.method && r.path === path);
    let res: Response;
    try {
      if (!route) throw bad("not_found", 404);
      const u = route.auth === "none" ? null : await verifyIdToken(req, env.FIREBASE_PROJECT_ID);
      if (route.auth !== "none" && !u) throw bad("unauthenticated", 401);
      if (route.auth === "admin" && !u!.admin) throw bad("forbidden", 403);
      res = await route.handler(req, env, u as AuthUser);
    } catch (e) {
      res = e instanceof HttpError ? reply({ error: e.code }, e.status) : reply({ error: (e as Error).message === "conflict" ? "conflict" : "server_error" }, (e as Error).message === "conflict" ? 409 : 500);
    }
    Object.entries(cors).forEach(([k, v]) => res.headers.set(k, v));
    return res;
  },
};
