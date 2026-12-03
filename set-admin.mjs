// Usage: GOOGLE_APPLICATION_CREDENTIALS=./key.json node scripts/set-admin.mjs user@email.com
// Run locally only. Never commit the key file.
import admin from "firebase-admin";
const email = process.argv[2];
if (!email) { console.error("usage: node scripts/set-admin.mjs <email>"); process.exit(1); }
admin.initializeApp({ credential: admin.credential.applicationDefault() });
const u = await admin.auth().getUserByEmail(email);
await admin.auth().setCustomUserClaims(u.uid, { admin: true });
console.log("admin set for", u.uid, "- sign out and in again to refresh the token");
