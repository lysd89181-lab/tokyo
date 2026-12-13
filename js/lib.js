// تهيئة Firebase ودوال مشتركة بين المتجر ولوحة الإدارة.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, connectAuthEmulator } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getFirestore, connectFirestoreEmulator } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { firebaseConfig, API_BASE, CURRENCY } from "./config.js";

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

// للتطوير المحلي فقط: http://localhost:8080/?emulator
const useEmulator = location.hostname === "localhost" && new URLSearchParams(location.search).has("emulator");
if (useEmulator) {
  connectAuthEmulator(auth, "http://localhost:9099", { disableWarnings: true });
  connectFirestoreEmulator(db, "localhost", 8085);
}
export const apiBase = useEmulator ? "http://localhost:8787" : API_BASE;

export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];

export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// المبالغ مخزنة كعدد صحيح بالقرش: 1 د.ل = 100
export const toCents = (value) => {
  const n = Number(String(value ?? "").trim().replace(",", "."));
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n * 100);
};
export const fromCents = (cents) => ((Number(cents) || 0) / 100).toFixed(2);
export const money = (cents) => `<span class="num">${fromCents(cents)}</span> ${CURRENCY}`;
export const moneyText = (cents) => `${fromCents(cents)} ${CURRENCY}`;

export const toMs = (t) => (typeof t === "number" ? t : t?.toMillis ? t.toMillis() : t?.seconds ? t.seconds * 1000 : 0);

export function fdate(t) {
  const ms = toMs(t);
  if (!ms) return "";
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function toast(message, type = "") {
  const el = $("#toast");
  if (!el) return;
  el.textContent = message;
  el.className = `on ${type}`;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { el.className = ""; }, 3500);
}

const ERRORS = {
  unauthenticated: "سجّل الدخول أولاً",
  forbidden: "ما عندك صلاحية",
  unavailable: "المنتج غير متوفر حالياً",
  insufficient_funds: "رصيد المحفظة غير كافي",
  conflict: "حصل تعارض، حاول مرة ثانية",
  bad_request: "البيانات غير صحيحة",
  not_found: "غير موجود",
  bad_state: "الحالة الحالية ما تسمح بهذي العملية",
  server_error: "خطأ في الخادم، حاول لاحقاً",
  "permission-denied": "ما عندك صلاحية لهذي العملية",
  "auth/invalid-credential": "الإيميل أو كلمة المرور غلط",
  "auth/wrong-password": "الإيميل أو كلمة المرور غلط",
  "auth/user-not-found": "الإيميل أو كلمة المرور غلط",
  "auth/email-already-in-use": "الإيميل مستخدم من قبل",
  "auth/weak-password": "كلمة المرور ضعيفة (6 أحرف على الأقل)",
  "auth/invalid-email": "الإيميل غير صحيح",
  "auth/too-many-requests": "محاولات كثيرة، استنى شوية وجرّب",
  "auth/requires-recent-login": "سجّل خروج ودخول من جديد وبعدين غيّر كلمة المرور",
  "auth/popup-closed-by-user": "تم إغلاق نافذة الدخول"
};

export const errMsg = (e) =>
  ERRORS[e?.code] || (e?.code?.startsWith?.("auth/") ? "تعذر تسجيل الدخول" : e?.message && !e.code ? e.message : "تعذر الاتصال، تأكد من الإنترنت");

export async function api(path, body) {
  const user = auth.currentUser;
  if (!user) throw Object.assign(new Error("unauthenticated"), { code: "unauthenticated" });
  const res = await fetch(apiBase + path, {
    method: "POST",
    headers: { Authorization: `Bearer ${await user.getIdToken()}`, "Content-Type": "application/json" },
    body: JSON.stringify(body || {})
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || "server_error"), { code: data.error || "server_error" });
  return data;
}

// تصغير الصورة قبل حفظها كـ data URL داخل المستند (حد Firestore 1MB للمستند).
export function compressImage(file, { maxW = 900, maxH = 900, quality = 0.72, maxBytes = 350000, background = "#fff" } = {}) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith("image/")) return reject(new Error("اختر ملف صورة"));
    if (file.size > 10 * 1024 * 1024) return reject(new Error("حجم الصورة كبير جداً"));
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const ratio = Math.min(1, maxW / img.width, maxH / img.height);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.width * ratio));
      canvas.height = Math.max(1, Math.round(img.height * ratio));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      let q = quality;
      let out = canvas.toDataURL("image/jpeg", q);
      while (out.length > maxBytes && q > 0.35) {
        q -= 0.1;
        out = canvas.toDataURL("image/jpeg", q);
      }
      if (out.length > maxBytes) return reject(new Error("الصورة كبيرة، اختر صورة أصغر"));
      resolve(out);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("تعذر قراءة الصورة")); };
    img.src = url;
  });
}

// طرق الدفع الافتراضية لو الإعدادات فاضية
export const DEFAULT_METHODS = [
  { id: "libyana", name: "ليبيانا", image: "", account: "", note: "", feePercent: 0, requiresReceipt: false, inputLabel: "الرقم المحوّل منه", active: true },
  { id: "almadar", name: "المدار", image: "", account: "", note: "", feePercent: 0, requiresReceipt: false, inputLabel: "الرقم المحوّل منه", active: true },
  { id: "bank", name: "تحويل مصرفي", image: "", account: "", note: "", feePercent: 0, requiresReceipt: true, inputLabel: "رقم الحساب المحوّل منه", active: true },
  { id: "usdt", name: "USDT", image: "", account: "", note: "", feePercent: 5, requiresReceipt: true, inputLabel: "رقم العملية (TxID)", active: true }
];

export function normalizeMethods(settings) {
  const raw = Array.isArray(settings?.paymentMethods) && settings.paymentMethods.length ? settings.paymentMethods : DEFAULT_METHODS;
  return raw.filter(Boolean).map((m, i) => ({
    id: String(m.id || `pm_${i}`),
    name: String(m.name || "طريقة دفع").trim(),
    image: String(m.image || m.imageUrl || "").trim(),
    account: String(m.account || "").trim(),
    note: String(m.note || "").trim(),
    feePercent: Math.max(0, Math.min(90, Number(m.feePercent ?? m.commission ?? 0) || 0)),
    requiresReceipt: m.requiresReceipt !== false,
    inputLabel: String(m.inputLabel || "مرجع التحويل").trim(),
    active: m.active !== false
  }));
}

export const depositFee = (amount, feePercent) => Math.round(amount * (Number(feePercent) || 0) / 100);

export const ORDER_STATUS = {
  pending: ["قيد التنفيذ", "t-pend"],
  processing: ["جاري التنفيذ", "t-proc"],
  done: ["مكتمل", "t-done"],
  cancelled: ["ملغي", "t-bad"]
};

export const DEPOSIT_STATUS = {
  pending: ["قيد المراجعة", "t-pend"],
  approved: ["معتمد", "t-done"],
  rejected: ["مرفوض", "t-bad"]
};

export const statusTag = (map, key) => {
  const [label, cls] = Object.hasOwn(map, key) ? map[key] : Object.values(map)[0];
  return `<span class="tag ${cls}">${label}</span>`;
};
