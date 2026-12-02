// اختبارات بنية وتوافق أساسية قابلة للتشغيل في Node أو متصفح المطور
import fs from "node:fs";

const REQUIRED_FILES = [
  "index.html",
  "admin.html",
  "styles-tokens.css",
  "styles-base.css",
  "styles-components.css",
  "styles-admin.css",
  "firebase-config.js",
  "shared-core.js",
  "app-store.js",
  "app-admin.js",
  "worker.js",
  "firestore.rules",
  "storage.rules"
];

let failed = 0;

for (const file of REQUIRED_FILES) {
  if (!fs.existsSync(file)) {
    console.error("MISSING FILE:", file);
    failed += 1;
  }
}

const indexHtml = fs.existsSync("index.html") ? fs.readFileSync("index.html", "utf8") : "";
if (!indexHtml.includes('dir="rtl"') || !indexHtml.includes('lang="ar"')) {
  console.error("index.html missing ar/rtl attributes");
  failed += 1;
}

const firestoreRules = fs.existsSync("firestore.rules") ? fs.readFileSync("firestore.rules", "utf8") : "";
if (!firestoreRules.includes("match /digital_codes/{codeId}")) {
  console.error("firestore.rules missing digital_codes guard");
  failed += 1;
}

if (failed > 0) {
  process.exit(1);
}

console.log("TOKYO smoke check passed:", REQUIRED_FILES.length, "files verified.");
