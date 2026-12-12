// إعدادات Firebase العامة (مفاتيح عامة بطبيعتها، الحماية تكون في firestore.rules).
export const firebaseConfig = {
  apiKey: "AIzaSyDn1JGRcu86y4uqevA8XP_SKzoWVrWOf5k",
  authDomain: "multitenant-a04d8.firebaseapp.com",
  projectId: "multitenant-a04d8",
  storageBucket: "multitenant-a04d8.firebasestorage.app",
  messagingSenderId: "1068100234025",
  appId: "1:1068100234025:web:73ac045bdd30d20ddfa538"
};

// رابط Cloudflare Worker (مجلد worker/)
export const API_BASE = "https://tokyo.sdkhyrallh08.workers.dev";

// مفتاح VAPID العام لإشعارات الويب (Firebase Console > Cloud Messaging > Web Push certificates).
// يُترك فارغاً لاستخدام المفتاح الافتراضي.
export const VAPID_KEY = "";

export const CURRENCY = "د.ل";
