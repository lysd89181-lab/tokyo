import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  signOut
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  setDoc,
  getDocs,
  query,
  where,
  limit,
  onSnapshot
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import {
  getStorage,
  ref,
  uploadBytes,
  getDownloadURL
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-storage.js";
import { firebaseConfig, API_BASE } from "./config.js";

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
export const storage = getStorage(app);

export {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  signOut,
  collection,
  doc,
  getDoc,
  setDoc,
  getDocs,
  query,
  where,
  limit,
  onSnapshot,
  ref,
  uploadBytes,
  getDownloadURL
};

export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));

// الأموال مخزنة كعدد صحيح بالدرهم (1 LYD = 1000) وتُعرض حتى 3 منازل عشرية
export const fmt = (n) => {
  const v = (Number(n) || 0) / 1000;
  return v.toLocaleString("en-US", { maximumFractionDigits: 3 }) + " د.ل";
};

export const parseLyd = (s) => {
  const v = Math.round(Number(String(s).replace(",", ".")) * 1000);
  return Number.isSafeInteger(v) && v > 0 ? v : null;
};

const P = {
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  cart: '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  wallet: '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
  package: '<path d="m7.5 4.27 9 5.15"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  minus: '<path d="M5 12h14"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  menu: '<path d="M4 12h16"/><path d="M4 6h16"/><path d="M4 18h16"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  image: '<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21"/>',
  out: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  alert: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
  layers: '<path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/>',
  tag: '<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>',
  help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>'
};

export const icon = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${P[n] || ""}</svg>`;
export const $ = (s, r = document) => r.querySelector(s);

export function toast(m) {
  const t = $("#toast");
  if (!t) return;
  t.innerHTML = `<div>${esc(m)}</div>`;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => {
    t.innerHTML = "";
  }, 3500);
}

const ERR = {
  unauthenticated: "سجّل الدخول أولاً",
  forbidden: "ما عندك صلاحية",
  unavailable: "منتج غير متوفر حالياً",
  insufficient_funds: "رصيد المحفظة غير كافي",
  conflict: "حصل تعارض، حاول مرة ثانية",
  bad_request: "البيانات غير صحيحة",
  not_found: "غير موجود",
  bad_state: "الحالة الحالية ما تسمح بهالعملية",
  server_error: "خطأ في الخادم، حاول لاحقاً"
};

export const errMsg = (e) =>
  ERR[e?.code] ||
  (e?.code?.startsWith?.("auth/")
    ? {
        "auth/invalid-credential": "الإيميل أو كلمة السر غلط",
        "auth/email-already-in-use": "الإيميل مستخدم من قبل",
        "auth/weak-password": "كلمة السر ضعيفة (6 أحرف على الأقل)",
        "auth/invalid-email": "الإيميل غير صحيح"
      }[e.code] || "تعذر تسجيل الدخول"
    : "تعذر الاتصال، تأكد من الإنترنت");

export async function api(path, { method = "GET", body } = {}) {
  const u = auth.currentUser;
  if (!u) throw Object.assign(new Error("x"), { code: "unauthenticated" });
  const t = await u.getIdToken();
  const r = await fetch(API_BASE + path, {
    method,
    headers: {
      Authorization: "Bearer " + t,
      ...(body ? { "Content-Type": "application/json" } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || "error"), { code: j.error || "server_error" });
  return j;
}

export async function uploadReceipt(file) {
  const ok = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[file?.type];
  if (!ok) throw Object.assign(new Error("t"), { code: "bad_request" });
  if (file.size > 5 * 1024 * 1024) throw Object.assign(new Error("s"), { code: "bad_request" });
  const path = `receipts/${auth.currentUser.uid}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ok}`;
  await uploadBytes(ref(storage, path), file);
  return path;
}

export const cart = {
  get() {
    try {
      return JSON.parse(localStorage.getItem("tokyo_cart")) || {};
    } catch {
      return {};
    }
  },
  set(c) {
    try {
      localStorage.setItem("tokyo_cart", JSON.stringify(c));
    } catch {}
  },
  add(id) {
    const c = this.get();
    c[id] = Math.min(10, (c[id] || 0) + 1);
    this.set(c);
  },
  setQty(id, q) {
    const c = this.get();
    if (q < 1) delete c[id];
    else c[id] = Math.min(10, q);
    this.set(c);
  },
  clear() {
    this.set({});
  },
  count() {
    return Object.values(this.get()).reduce((a, b) => a + b, 0);
  }
};

export const authReady = new Promise((res) => {
  const un = onAuthStateChanged(auth, () => {
    un();
    res();
  });
});

export const PAY = {
  unpaid: ["بانتظار الدفع", "clock", "t-wait"],
  pending_review: ["قيد مراجعة الإيصال", "clock", "t-wait"],
  paid: ["مدفوع", "check", "t-ok"],
  rejected: ["مرفوض", "alert", "t-bad"],
  pending: ["قيد المراجعة", "clock", "t-wait"],
  approved: ["تمت الموافقة", "check", "t-ok"]
};

export const FUL = {
  pending: ["قيد التنفيذ", "clock", "t-wait"],
  delivered: ["تم التسليم", "check", "t-ok"]
};

export const badge = (m) => `<span class="tag ${m[2]}">${icon(m[1])}${m[0]}</span>`;

export const fdate = (t) => {
  const d = t?.toDate ? t.toDate() : new Date(t);
  return isNaN(d) ? "" : d.toLocaleString("ar-LY", { dateStyle: "medium", timeStyle: "short" });
};
