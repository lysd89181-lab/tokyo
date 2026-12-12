// يعطي حساب صلاحية الإدارة (role = "admin" في users/{uid}).
// الاستخدام (على جهازك فقط، ولا ترفع ملف المفتاح للمستودع):
//   GOOGLE_APPLICATION_CREDENTIALS=./service-account.json node scripts/set-admin.mjs user@example.com
import admin from "firebase-admin";

const email = process.argv[2];
if (!email) {
  console.error("usage: node scripts/set-admin.mjs <email>");
  process.exit(1);
}

admin.initializeApp({ credential: admin.credential.applicationDefault() });
const user = await admin.auth().getUserByEmail(email);
await admin.firestore().doc(`users/${user.uid}`).set({ role: "admin" }, { merge: true });
console.log(`admin: ${user.uid} (${email})`);
