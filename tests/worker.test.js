import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyIdToken, resolvePrice, walletBalanceOf } from "../worker/index.js";

const PROJECT = "demo-tokyo";
const b64u = (buf) => Buffer.from(buf).toString("base64url");

const { publicKey, privateKey } = await crypto.subtle.generateKey(
  { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
  true, ["sign", "verify"]
);
const jwk = { ...(await crypto.subtle.exportKey("jwk", publicKey)), kid: "k1", alg: "RS256", use: "sig" };
const keys = async () => [jwk];

async function sign(claims, { kid = "k1", key = privateKey } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: "RS256", kid, typ: "JWT" }));
  const body = b64u(JSON.stringify({
    aud: PROJECT, iss: `https://securetoken.google.com/${PROJECT}`, sub: "user1", iat: now, exp: now + 3600, ...claims
  }));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64u(sig)}`;
}

const rejects = (p) => assert.rejects(p, (e) => e.code === "unauthenticated");

test("يقبل توكن صحيح", async () => {
  const payload = await verifyIdToken(await sign({}), PROJECT, keys);
  assert.equal(payload.sub, "user1");
});

test("يرفض توكن بتوقيع مزوّر", async () => {
  const other = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign"]
  );
  await rejects(verifyIdToken(await sign({}, { key: other.privateKey }), PROJECT, keys));
});

test("يرفض توكن معدّل المحتوى", async () => {
  const [h, , s] = (await sign({})).split(".");
  const forged = b64u(JSON.stringify({ aud: PROJECT, iss: `https://securetoken.google.com/${PROJECT}`, sub: "admin", exp: 9e9, iat: 1 }));
  await rejects(verifyIdToken(`${h}.${forged}.${s}`, PROJECT, keys));
});

test("يرفض توكن بدون توقيع (alg none)", async () => {
  const head = b64u(JSON.stringify({ alg: "none", kid: "k1" }));
  const body = b64u(JSON.stringify({ aud: PROJECT, sub: "x", exp: 9e9 }));
  await rejects(verifyIdToken(`${head}.${body}.`, PROJECT, keys));
});

test("يرفض توكن منتهي أو لمشروع ثاني أو بمفتاح غير معروف", async () => {
  await rejects(verifyIdToken(await sign({ exp: Math.floor(Date.now() / 1000) - 10 }), PROJECT, keys));
  await rejects(verifyIdToken(await sign({ aud: "other" }), PROJECT, keys));
  await rejects(verifyIdToken(await sign({ iss: "https://evil" }), PROJECT, keys));
  await rejects(verifyIdToken(await sign({}, { kid: "nope" }), PROJECT, keys));
  await rejects(verifyIdToken("garbage", PROJECT, keys));
});

test("حساب السعر من الباقات", () => {
  assert.deepEqual(resolvePrice({ price: 500 }), { price: 500, optionLabel: "" });
  assert.deepEqual(resolvePrice({ price: 1, options: [{ label: "", price: 700 }] }), { price: 700, optionLabel: "" });
  const p = { options: [{ label: "60", price: 500 }, { label: "325", price: 2400, off: true }, { label: "660", price: 4500 }] };
  assert.deepEqual(resolvePrice(p, 1), { price: 4500, optionLabel: "660" });
  assert.throws(() => resolvePrice(p, undefined), (e) => e.code === "bad_request");
  assert.throws(() => resolvePrice(p, 5), (e) => e.code === "bad_request");
});

test("قراءة الرصيد من الحقول القديمة", () => {
  assert.equal(walletBalanceOf({ walletBalance: 1500 }), 1500);
  assert.equal(walletBalanceOf({ balance: 900 }), 900);
  assert.equal(walletBalanceOf({ wallets: { a: 100, b: 200 } }), 300);
  assert.equal(walletBalanceOf({ walletBalance: -5 }), 0);
});
