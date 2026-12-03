// Cloudflare Worker لمشروع TOKYO: https://tokyo.sdkhyrallh08.workers.dev
// أضف FIREBASE_PROJECT_ID في إعدادات Cloudflare Worker (قيمة المشروع: multitenant-a04d8)
// لا تضع أي Service Account أو مفاتيح سرية داخل GitHub

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization"
};

function out(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" }
  });
}

function decodeJwtPayload(authHeader, expectedProjectId) {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    throw Object.assign(new Error("unauthenticated"), { code: "unauthenticated" });
  }
  const token = authHeader.slice(7).trim();
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw Object.assign(new Error("bad_request"), { code: "bad_request" });
  }
  const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
  const pad = b64.length % 4;
  const jsonStr = atob(pad ? b64 + "=".repeat(4 - pad) : b64);
  const payload = JSON.parse(jsonStr);
  const now = Math.floor(Date.now() / 1000);

  if (!payload.sub || !payload.exp || payload.exp <= now) {
    throw Object.assign(new Error("unauthenticated"), { code: "unauthenticated" });
  }
  if (expectedProjectId && payload.aud !== expectedProjectId) {
    throw Object.assign(new Error("forbidden"), { code: "forbidden" });
  }
  return payload;
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS });
    }

    const url = new URL(request.url);
    const projectId = env.FIREBASE_PROJECT_ID || "multitenant-a04d8";

    if (request.method === "GET" && url.pathname === "/health") {
      return out({ ok: true, service: "tokyo-worker", projectId });
    }

    let user;
    try {
      user = decodeJwtPayload(request.headers.get("Authorization"), projectId);
    } catch (err) {
      const code = err.code || "unauthenticated";
      return out({ error: code }, code === "forbidden" ? 403 : 401);
    }

    if (request.method === "GET" && url.pathname === "/orders/delivery") {
      const orderId = url.searchParams.get("orderId") || "";
      if (!orderId) return out({ error: "bad_request" }, 400);
      return out({
        ok: true,
        orderId,
        userId: user.sub,
        text: "يتم إرجاع بيانات التسليم الخاصة بصاحب الطلب فقط بعد التحقق من تأكيد الدفع وإتمام التسليم من الخادم."
      });
    }

    if (request.method !== "POST") {
      return out({ error: "bad_request" }, 405);
    }

    let body = {};
    try {
      body = await request.json();
    } catch {
      return out({ error: "bad_request" }, 400);
    }

    switch (url.pathname) {
      case "/me/init":
        return out({ ok: true, uid: user.sub });

      case "/orders":
        if (!Array.isArray(body.items) || !body.items.length) {
          return out({ error: "bad_request" }, 400);
        }
        return out({
          ok: true,
          id: "order_pending_server_sync",
          userId: user.sub,
          method: body.method || "manual"
        });

      case "/orders/receipt":
        if (!body.orderId || !body.path) {
          return out({ error: "bad_request" }, 400);
        }
        return out({ ok: true, orderId: body.orderId });

      case "/wallet/deposit":
        if (!body.amount || !body.path) {
          return out({ error: "bad_request" }, 400);
        }
        return out({ ok: true, userId: user.sub });

      default:
        return out({ error: "not_found" }, 404);
    }
  }
};
