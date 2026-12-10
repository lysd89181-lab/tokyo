import {
  collection,
  query,
  orderBy,
  limit,
  onSnapshot
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const WORKER_NOTIFY_URL = "https://tokyo.sdkhyrallh08.workers.dev/push/notify";

function playBeep() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.25);
  } catch (_) {}
}

function showBanner(text, isError = false) {
  let box = document.getElementById("tokyo-deposit-alert-banner");
  if (!box) {
    box = document.createElement("div");
    box.id = "tokyo-deposit-alert-banner";
    box.style.cssText = [
      "position:fixed",
      "top:16px",
      "left:50%",
      "transform:translateX(-50%)",
      "z-index:99999",
      "max-width:92vw",
      "padding:12px 16px",
      "border-radius:12px",
      "font-family:inherit",
      "font-size:14px",
      "font-weight:600",
      "color:#fff",
      "box-shadow:0 10px 25px rgba(0,0,0,0.35)"
    ].join(";");
    document.body.appendChild(box);
  }
  box.style.background = isError ? "#991b1b" : "#065f46";
  box.textContent = text;
  clearTimeout(box._hideTimer);
  box._hideTimer = setTimeout(() => {
    box.remove();
  }, 6000);
}

async function triggerPushNotify({ auth, title, body, url = "/admin.html?v=15" }) {
  const currentUser = auth?.currentUser;
  if (!currentUser) {
    console.warn("[DepositWatcher] لا يوجد مستخدم مسجل دخول لإرسال الإشعار.");
    return { ok: false, reason: "no_auth_user" };
  }

  const idToken = await currentUser.getIdToken();
  const res = await fetch(WORKER_NOTIFY_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${idToken}`
    },
    body: JSON.stringify({ title, body, url })
  });

  const data = await res.json().catch(() => ({}));
  console.log("[DepositWatcher] رد /push/notify:", res.status, data);
  return { ok: res.ok && data.ok !== false, status: res.status, data };
}

/**
 * يراقب الإيداعات الجديدة في Firestore
 * @param {Object} opts
 * @param {import("firebase/firestore").Firestore} opts.db
 * @param {import("firebase/auth").Auth} opts.auth
 * @param {string} [opts.collectionName="deposits"] - غيّرها إذا كان اسم المجموعة مختلفاً
 * @param {string} [opts.orderField="createdAt"] - حقل الترتيب الزمني إن وجد
 */
export function startDepositWatcher({
  db,
  auth,
  collectionName = "deposits",
  orderField = "createdAt"
}) {
  let isFirstSnapshot = true;
  const seenIds = new Set();

  const q = orderField
    ? query(collection(db, collectionName), orderBy(orderField, "desc"), limit(20))
    : query(collection(db, collectionName), limit(20));

  const unsubscribe = onSnapshot(
    q,
    async (snapshot) => {
      if (isFirstSnapshot) {
        snapshot.docChanges().forEach((change) => {
          seenIds.add(change.doc.id);
        });
        isFirstSnapshot = false;
        console.log(`[DepositWatcher] المراقبة فعّالة على (${collectionName}) بانتظار إيداعات جديدة.`);
        return;
      }

      for (const change of snapshot.docChanges()) {
        if (change.type !== "added") continue;
        if (seenIds.has(change.doc.id)) continue;
        seenIds.add(change.doc.id);

        const item = change.doc.data() || {};
        const amount = item.amount ?? item.value ?? "";
        const method = item.method ?? item.gateway ?? "";
        const title = "إيداع جديد بانتظار المراجعة";
        const body = amount
          ? `تم استلام طلب إيداع بقيمة ${amount}${method ? ` (${method})` : ""}`
          : "تم استلام طلب إيداع جديد في المنصة";

        playBeep();
        showBanner(`🔔 ${body}`, false);

        const pushResult = await triggerPushNotify({
          auth,
          title,
          body,
          url: "/admin.html?v=15"
        });

        if (!pushResult.ok) {
          const errDetail = pushResult.data?.error || pushResult.reason || `HTTP ${pushResult.status}`;
          showBanner(`⚠️ تنبيه الإشعار: ${errDetail}`, true);
        }
      }
    },
    (err) => {
      console.error("[DepositWatcher] خطأ في مراقبة Firestore:", err);
      showBanner(`⚠️ خطأ في مراقبة الإيداعات: ${err.message}`, true);
    }
  );

  return unsubscribe;
}
