import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  setDoc,
  query,
  where,
  orderBy,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  getStorage,
  ref,
  uploadBytes,
  getDownloadURL
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-storage.js";
import { FIREBASE_CONFIG, WORKER_BASE_URL } from "./firebase-config.js";

export function hasFirebaseKeys() {
  return Boolean(FIREBASE_CONFIG.apiKey && FIREBASE_CONFIG.appId);
}

let appInstance = null;
let authInstance = null;
let dbInstance = null;
let storageInstance = null;

export function initFirebaseServices() {
  if (!hasFirebaseKeys()) {
    return { ready: false, reason: "missing_config" };
  }
  if (!getApps().length) {
    appInstance = initializeApp(FIREBASE_CONFIG);
  } else {
    appInstance = getApps()[0];
  }
  authInstance = getAuth(appInstance);
  dbInstance = getFirestore(appInstance);
  storageInstance = getStorage(appInstance);
  return {
    ready: true,
    auth: authInstance,
    db: dbInstance,
    storage: storageInstance
  };
}

export function formatLYD(amount) {
  const num = Number(amount || 0);
  const formatted = Number.isFinite(num) ? num.toFixed(2) : "0.00";
  return `${formatted} د.ل`;
}

export function formatDateArabic(value) {
  if (!value) return "—";
  const date = typeof value?.toDate === "function" ? value.toDate() : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("ar-LY", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function showToast(message, type = "info") {
  const region = document.getElementById("toastRegion");
  if (!region) return;
  const item = document.createElement("div");
  item.className = "toast-item";
  item.setAttribute("role", "status");
  if (type === "error") {
    item.style.borderColor = "rgba(239, 68, 68, 0.5)";
  } else if (type === "success") {
    item.style.borderColor = "rgba(16, 185, 129, 0.5)";
  }
  item.textContent = message;
  region.appendChild(item);

  setTimeout(() => {
    item.style.opacity = "0";
    setTimeout(() => item.remove(), 240);
  }, 3400);
}

export function getFriendlyErrorMessage(err, fallback = "تعذر إتمام العملية حالياً. يرجى المحاولة مرة أخرى.") {
  if (err) {
    console.error("[TOKYO]", err);
  }
  return fallback;
}

export async function callWorkerEndpoint(path, { method = "POST", body = null, auth = null } = {}) {
  const headers = {
    "Content-Type": "application/json"
  };
  if (auth?.currentUser) {
    const idToken = await auth.currentUser.getIdToken();
    headers.Authorization = `Bearer ${idToken}`;
  }
  const response = await fetch(`${WORKER_BASE_URL}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : null
  });
  let data = null;
  try {
    data = await response.json();
  } catch (_) {
    data = null;
  }
  if (!response.ok) {
    const message = data?.messageAr || data?.error || "تعذر الاتصال بالخادم.";
    throw new Error(message);
  }
  return data;
}

export function paymentStatusBadge(status) {
  switch (status) {
    case "paid":
      return '<span class="status-pill status-success">مؤكد الدفع</span>';
    case "pending_review":
      return '<span class="status-pill status-warning">بانتظار مراجعة الدفع</span>';
    case "rejected":
      return '<span class="status-pill status-danger">مرفوض</span>';
    default:
      return '<span class="status-pill status-neutral">قيد المتابعة</span>';
  }
}

export function deliveryStatusBadge(status) {
  switch (status) {
    case "delivered":
      return '<span class="status-pill status-success">تم التسليم</span>';
    case "processing":
      return '<span class="status-pill status-warning">قيد التجهيز</span>';
    case "cancelled":
      return '<span class="status-pill status-danger">ملغي</span>';
    default:
      return '<span class="status-pill status-neutral">بانتظار التسليم</span>';
  }
}

export {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  collection,
  doc,
  getDoc,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  setDoc,
  query,
  where,
  orderBy,
  serverTimestamp,
  ref,
  uploadBytes,
  getDownloadURL
};
