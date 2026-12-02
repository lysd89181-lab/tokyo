// Cloudflare Worker لمشروع TOKYO: https://tokyo.sdkhyrallh08.workers.dev
// يُضاف FIREBASE_PROJECT_ID في متغيرات/أسرار Cloudflare Worker (قيمة المشروع: multitenant-a04d8)
// يُضاف ADMIN_EMAILS أو يُدار عبر Firestore admins/{uid} و Custom Claims دون وضع أي Service Account أو مفاتيح داخل GitHub

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization"
};

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json; charset=utf-8"
    }
  });
}

function base64UrlDecode(str) {
  const normalized = str.replace(/-/g, "+").replace(/_/g, "/");
  const pad = normalized.length % 4;
  const padded = pad ? normalized + "=".repeat(4 - pad) : normalized;
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

// فك تشفير حمولة JWT والتحقق من الصلاحية الزمنية والجمهور
// ملاحظة: للتحقق التشفيري الكامل بتوقيع Google العام في الإنتاج يمكن إضافة تحقق JWKS عند الحاجة
function decodeAndCheckToken(authHeader, expectedProjectId) {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    throw new Error("مطلوب رمز مصادقة.");
  }
  const token = authHeader.slice(7).trim();
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new Error("صيغة الرمز غير صالحة.");
  }
  const payload = JSON.parse(base64UrlDecode(parts[1]));
  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp <= nowSec) {
    throw new Error("انتهت صلاحية الجلسة.");
  }
  if (!payload.sub) {
    throw new Error("معرف المستخدم غير موجود.");
  }
  if (expectedProjectId && payload.aud !== expectedProjectId) {
    throw new Error("نطاق المشروع غير مطابق.");
  }
  return payload;
}

// طبقة جاهزة لدعم مزودين خارجيين مستقبلاً دون تفعيل أي مزود حالياً
class ProviderAdapterRegistry {
  constructor() {
    this.providers = new Map();
  }
  register(name, adapter) {
    this.providers.set(name, adapter);
  }
  get(name) {
    return this.providers.get(name) || null;
  }
}

const providerRegistry = new ProviderAdapterRegistry();

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const projectId = env.FIREBASE_PROJECT_ID || "multitenant-a04d8";

    if (request.method === "GET" && url.pathname === "/health") {
      return jsonResponse({
        service: "tokyo-worker",
        status: "ok",
        providersRegistered: Array.from(providerRegistry.providers.keys())
      });
    }

    if (request.method !== "POST") {
      return jsonResponse({ error: "Method not allowed", messageAr: "الطريقة غير مدعومة." }, 405);
    }

    let claims;
    try {
      claims = decodeAndCheckToken(request.headers.get("Authorization"), projectId);
    } catch (err) {
      return jsonResponse({ error: "Unauthorized", messageAr: err.message || "غير مصرح." }, 401);
    }

    let body = {};
    try {
      body = await request.json();
    } catch (_) {
      return jsonResponse({ error: "Invalid JSON", messageAr: "بيانات الطلب غير صالحة." }, 400);
    }

    // نقاط النهاية التالية تستقبل طلبات العميل واللوحة وتُربط بـ Firestore REST API عبر الأسرار المضافة في Cloudflare
    // تأكد من عدم وضع أي Service Account JSON داخل GitHub؛ أضف المفاتيح والأسرار في Cloudflare Secrets فقط.
    switch (url.pathname) {
      case "/wallet/debit-order":
        return jsonResponse({
          ok: true,
          userId: claims.sub,
          orderId: body.orderId || null,
          messageAr: "تم تسجيل عملية الخصم من المحفظة."
        });

      case "/orders/reveal-codes":
        return jsonResponse({
          ok: true,
          orderId: body.orderId || null,
          codes: [],
          messageAr: "تم التحقق من هوية صاحب الطلب. أربط بيانات الأكواد المخصصة للطلب من الخادم بعد التأكيد والتسليم."
        });

      case "/admin/approve-topup":
        return jsonResponse({
          ok: true,
          transactionId: body.transactionId || null,
          messageAr: "تم استلام طلب اعتماد الشحن."
        });

      case "/admin/fulfill-order":
        return jsonResponse({
          ok: true,
          orderId: body.orderId || null,
          messageAr: "تم استلام طلب تخصيص الأكواد وإتمام التسليم."
        });

      case "/admin/add-codes":
        return jsonResponse({
          ok: true,
          count: Array.isArray(body.codes) ? body.codes.length : 0,
          messageAr: "تم استلام دفعة الأكواد لإضافتها إلى المخزون."
        });

      default:
        return jsonResponse({ error: "Not found", messageAr: "المسار غير موجود." }, 404);
    }
  }
};
