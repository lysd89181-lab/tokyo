# TOKYO

متجر شحن ألعاب وبطاقات رقمية بالدينار الليبي، مع محفظة ولوحة إدارة.

## البنية

| المسار | الوصف |
|---|---|
| `index.html`, `js/store.js`, `css/store.css` | المتجر |
| `admin.html`, `js/admin.js`, `css/admin.css` | لوحة الإدارة |
| `js/lib.js`, `js/config.js`, `css/base.css` | مشترك: Firebase، تنسيق المبالغ، الأخطاء |
| `worker/` | Cloudflare Worker: الشراء من المحفظة وإشعارات الإدارة |
| `firestore.rules` | قواعد الحماية لقاعدة البيانات |
| `tests/` | اختبارات الـ Worker والقواعد |

المبالغ كلها مخزنة كعدد صحيح **بالقرش** (1 د.ل = 100).

## كيف تمشي العمليات المالية

- **الشراء**: المتصفح يبعت للـ Worker (`POST /orders`) رقم المنتج والباقة فقط. الـ Worker يتحقق من التوكن، يقرا السعر من قاعدة البيانات، ويخصم الرصيد وينشئ الطلب في معاملة واحدة.
- **الشحن**: العميل ينشئ طلب إيداع بحالة `pending`، والأدمن يعتمده من اللوحة؛ الاعتماد وإضافة الرصيد في معاملة واحدة، وما يتعتمدش مرتين.
- **إلغاء طلب** من اللوحة يرجّع المبلغ لمحفظة العميل.
- العميل ما يقدرش يعدّل رصيده أو رتبته، ولا يشوف طلبات غيره (`firestore.rules`).

## النشر

لازم تتنشر الثلاث حاجات مع بعض، لأن المتجر الجديد يعتمد على الـ Worker والقواعد:

بالترتيب هذا (القواعد آخر حاجة، لأن الموقع القديم ما يشتغلش معاها):

1. الـ Worker: `cd worker && npx wrangler deploy` (المفتاح `FIREBASE_SERVICE_ACCOUNT_JSON` يتحط مرة وحدة بـ `npx wrangler secret put`)، أو انسخ `worker/index.js` في محرر Cloudflare.
2. الموقع: ادمج الفرع في `main`.
3. قواعد Firestore: `npx firebase deploy --only firestore:rules`، أو انسخ `firestore.rules` في Firebase Console > Firestore > Rules.

إعطاء حساب صلاحية الإدارة:

```bash
GOOGLE_APPLICATION_CREDENTIALS=./service-account.json npm run set-admin -- user@example.com
```

## الاختبارات

```bash
npm test             # اختبارات التحقق من التوكن وحساب السعر
npm run test:rules   # كل الاختبارات مع محاكي Firestore (يحتاج Java)
```

## التطوير المحلي

شغّل المحاكيات (`npx firebase emulators:start`) وافتح الموقع على `http://localhost:8080/?emulator`.
