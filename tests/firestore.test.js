// يشتغل مع محاكي Firestore فقط:  npm run test:rules
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { doc, getDoc, getDocs, setDoc, updateDoc, addDoc, collection, query, where, serverTimestamp } from "firebase/firestore";
import { ROUTES, adminTokens, _test } from "../worker/index.js";

const host = process.env.FIRESTORE_EMULATOR_HOST;
const PROJECT = "demo-tokyo";
const skip = !host && "FIRESTORE_EMULATOR_HOST غير موجود";
let env;

before(async () => {
  if (skip) return;
  const [hostname, port] = host.split(":");
  env = await initializeTestEnvironment({
    projectId: PROJECT,
    firestore: { host: hostname, port: Number(port), rules: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8") }
  });
});
after(() => env?.cleanup());

beforeEach(async () => {
  if (skip) return;
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "users/alice"), { name: "Alice", role: "user", walletBalance: 1000 });
    await setDoc(doc(db, "users/bob"), { name: "Bob", role: "user", walletBalance: 0 });
    await setDoc(doc(db, "users/admin"), { name: "Admin", role: "admin", walletBalance: 0 });
    await setDoc(doc(db, "products/p1"), { name: "60 UC", price: 400, published: true, needsInput: true });
    await setDoc(doc(db, "products/p2"), { name: "Pack", options: [{ label: "A", price: 300 }, { label: "B", price: 5000 }] });
    await setDoc(doc(db, "products/hidden"), { name: "Old", price: 100, available: false });
    await setDoc(doc(db, "orders/o1"), { userId: "alice", price: 100, status: "pending" });
    await setDoc(doc(db, "deposits/d1"), { userId: "alice", amount: 1000, creditedAmount: 1000, status: "pending" });
    await setDoc(doc(db, "tickets/t1"), { userId: "bob", subject: "مشكلة", message: "x", status: "open" });
  });
});

const as = (uid) => env.authenticatedContext(uid).firestore();
const guest = () => env.unauthenticatedContext().firestore();
const workerEnv = () => ({
  FIRESTORE_URL: `http://${host}/v1`,
  FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({ project_id: PROJECT })
});
const balanceOf = async (uid) => {
  let v;
  await env.withSecurityRulesDisabled(async (ctx) => { v = (await getDoc(doc(ctx.firestore(), `users/${uid}`))).data().walletBalance; });
  return v;
};

test("الزائر يقرا الكتالوج لكن ما يقراش المستخدمين", { skip }, async () => {
  await assertSucceeds(getDoc(doc(guest(), "products/p1")));
  await assertSucceeds(getDocs(collection(guest(), "categories")));
  await assertFails(getDoc(doc(guest(), "users/alice")));
  await assertFails(setDoc(doc(guest(), "products/x"), { name: "x" }));
});

test("المستخدم ما يقدرش يغيّر رصيده أو رتبته", { skip }, async () => {
  await assertFails(updateDoc(doc(as("alice"), "users/alice"), { walletBalance: 999999 }));
  await assertFails(updateDoc(doc(as("alice"), "users/alice"), { role: "admin" }));
  await assertSucceeds(updateDoc(doc(as("alice"), "users/alice"), { name: "A", phone: "091" }));
  await assertFails(setDoc(doc(as("carol"), "users/carol"), { role: "user", walletBalance: 500 }));
  await assertFails(setDoc(doc(as("carol"), "users/carol"), { role: "admin", walletBalance: 0 }));
  const dave = env.authenticatedContext("dave", { email: "dave@x.ly" }).firestore();
  await assertFails(setDoc(doc(dave, "users/dave"), { role: "user", walletBalance: 0, email: "boss@tokyogame.ly" }));
  await assertFails(setDoc(doc(dave, "users/dave"), { role: "user", walletBalance: 0, balance: 99999 }));
  await assertSucceeds(setDoc(doc(dave, "users/dave"), { uid: "dave", name: "D", phone: "091", email: "dave@x.ly", role: "user", walletBalance: 0, createdAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(dave, "users/dave"), { email: "boss@tokyogame.ly" }));
  await assertSucceeds(setDoc(doc(as("carol"), "users/carol"), { role: "user", walletBalance: 0, name: "C" }));
});

test("كل مستخدم يشوف طلباته وإيداعاته فقط", { skip }, async () => {
  await assertSucceeds(getDocs(query(collection(as("alice"), "orders"), where("userId", "==", "alice"))));
  await assertFails(getDocs(collection(as("alice"), "orders")));
  await assertFails(getDoc(doc(as("bob"), "orders/o1")));
  await assertFails(getDoc(doc(as("bob"), "deposits/d1")));
  await assertFails(getDocs(collection(as("bob"), "users")));
  await assertSucceeds(getDocs(collection(as("admin"), "users")));
});

test("المستخدم ما يقدرش ينشئ طلب من المتصفح", { skip }, async () => {
  await assertFails(addDoc(collection(as("alice"), "orders"), { userId: "alice", price: 1, status: "pending" }));
});

test("طلب الإيداع: pending فقط وبدون تلاعب بالصافي", { skip }, async () => {
  const ok = { userId: "bob", amount: 5000, creditedAmount: 4750, reference: "091", status: "pending", createdAt: serverTimestamp() };
  await assertSucceeds(addDoc(collection(as("bob"), "deposits"), ok));
  await assertFails(addDoc(collection(as("bob"), "deposits"), { ...ok, status: "approved" }));
  await assertFails(addDoc(collection(as("bob"), "deposits"), { ...ok, creditedAmount: 9000 }));
  await assertFails(addDoc(collection(as("bob"), "deposits"), { ...ok, userId: "alice" }));
  // حقن كود في لوحة الإدارة عن طريق الإيصال أو العمولة لازم يترفض
  const jpg = "data:image/jpeg;base64," + "A".repeat(400000);
  await assertSucceeds(addDoc(collection(as("bob"), "deposits"), { ...ok, methodName: "مصرف", feePercent: 5, feeAmount: 250, shot: jpg }));
  await assertFails(addDoc(collection(as("bob"), "deposits"), { ...ok, shot: 'data:image/x" onerror="location=1' }));
  await assertFails(addDoc(collection(as("bob"), "deposits"), { ...ok, feeAmount: 1, feePercent: "<img src=x onerror=alert(1)>" }));
  await assertFails(addDoc(collection(as("bob"), "deposits"), { ...ok, extra: "<script>" }));
  await assertFails(addDoc(collection(as("bob"), "tickets"), { userId: "bob", subject: "x", message: "m", status: "open", html: "<b>" }));
  await assertSucceeds(addDoc(collection(as("bob"), "tickets"), { userId: "bob", userName: "b", userEmail: "b@x.ly", subject: "x", message: "m", status: "open", createdAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(as("alice"), "deposits/d1"), { status: "approved" }));
  await assertSucceeds(updateDoc(doc(as("admin"), "deposits/d1"), { status: "approved" }));
});

test("الشراء من الخادم يخصم الرصيد وينشئ الطلب", { skip }, async () => {
  const res = await ROUTES["/orders"](workerEnv(), "alice", { productId: "p1", input: "5123" });
  assert.equal(res.balance, 600);
  assert.equal(await balanceOf("alice"), 600);
  await env.withSecurityRulesDisabled(async (ctx) => {
    const order = (await getDoc(doc(ctx.firestore(), `orders/${res.orderId}`))).data();
    assert.equal(order.userId, "alice");
    assert.equal(order.price, 400);
    assert.equal(order.input, "5123");
    assert.ok(order.createdAt);
  });
});

test("الشراء يرفض الرصيد الناقص والمنتج الموقف والبيانات الناقصة", { skip }, async () => {
  const run = (uid, body) => ROUTES["/orders"](workerEnv(), uid, body);
  await assert.rejects(run("bob", { productId: "p1", input: "1" }), (e) => e.code === "insufficient_funds");
  await assert.rejects(run("alice", { productId: "hidden" }), (e) => e.code === "unavailable");
  await assert.rejects(run("alice", { productId: "p1" }), (e) => e.code === "bad_request");
  await assert.rejects(run("alice", { productId: "p2" }), (e) => e.code === "bad_request");
  await assert.rejects(run("alice", { productId: "p2", optionIndex: 1 }), (e) => e.code === "insufficient_funds");
  await assert.rejects(run("alice", { productId: "../users/alice" }), (e) => e.code === "bad_request");
  assert.equal(await balanceOf("alice"), 1000);
  const ok = await run("alice", { productId: "p2", optionIndex: 0 });
  assert.equal(ok.balance, 700);
});

test("طلبات شراء متزامنة ما تخليش الرصيد بالسالب", { skip }, async () => {
  const results = await Promise.allSettled(
    Array.from({ length: 5 }, () => ROUTES["/orders"](workerEnv(), "alice", { productId: "p1", input: "1" }))
  );
  const ok = results.filter((r) => r.status === "fulfilled").length;
  assert.equal(ok, 2);
  assert.equal(await balanceOf("alice"), 200);
});

test("إشعار الإيداع والتذكرة: لصاحبها فقط ومرة وحدة", { skip }, async () => {
  const notify = (route, uid, id) => ROUTES[route](workerEnv(), uid, { id });
  await assert.rejects(notify("/tickets/notify", "alice", "t1"), (e) => e.code === "not_found");
  await assert.rejects(notify("/deposits/notify", "bob", "d1"), (e) => e.code === "not_found");
  await notify("/tickets/notify", "bob", "t1");
  await notify("/deposits/notify", "alice", "d1");
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const t = (await getDoc(doc(db, "tickets/t1"))).data();
    const d = (await getDoc(doc(db, "deposits/d1"))).data();
    assert.ok(t.notifiedAt && d.notifiedAt);
    assert.equal(t.message, "x");
    assert.equal(d.amount, 1000);
  });
  assert.deepEqual(await notify("/tickets/notify", "bob", "t1"), { ok: true, sent: 0 });
});

test("الإشعارات توصل لأجهزة الأدمن الحاليين بس، وفيه حد للتكرار", { skip }, async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "adminPushTokens/admin"), { fcmToken: "tok-admin" });
    await setDoc(doc(db, "adminPushTokens/alice"), { fcmToken: "tok-old-admin" });
    await setDoc(doc(db, "tickets/t2"), { userId: "carol", subject: "s", message: "1", status: "open" });
    await setDoc(doc(db, "tickets/t3"), { userId: "carol", subject: "s", message: "2", status: "open" });
  });
  const fs = _test.firestore(workerEnv());
  const tokens = await adminTokens(fs);
  assert.deepEqual(tokens.map((t) => t.id), ["admin"]);
  assert.equal(await fs.get("adminPushTokens/alice"), null);

  await ROUTES["/tickets/notify"](workerEnv(), "carol", { id: "t2" });
  const first = await fs.get("pushLimits/carol");
  assert.ok(first.data.at > 0);
  await ROUTES["/tickets/notify"](workerEnv(), "carol", { id: "t3" });
  assert.equal((await fs.get("pushLimits/carol")).data.at, first.data.at);
  assert.ok((await fs.get("tickets/t3")).data.notifiedAt);
  await assertFails(getDoc(doc(as("carol"), "pushLimits/carol")));
});
