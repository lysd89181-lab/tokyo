import {
  hasFirebaseKeys,
  initFirebaseServices,
  formatLYD,
  formatDateArabic,
  escapeHtml,
  showToast,
  getFriendlyErrorMessage,
  callWorkerEndpoint,
  paymentStatusBadge,
  deliveryStatusBadge,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  collection,
  doc,
  getDoc,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  setDoc,
  orderBy,
  query,
  serverTimestamp
} from "./shared-core.js";

const PUSH_WORKER_URL = "https://tokyo.sdkhyrallh08.workers.dev";
// ضع هنا VAPID Public Key من Firebase Console -> Cloud Messaging -> Web push certificates إذا رغبت
const FCM_VAPID_KEY = "";

const state = {
  firebaseReady: false,
  auth: null,
  db: null,
  user: null,
  isAdmin: false,
  pushRegistered: false,
  activeTab: "orders",
  categories: [],
  subcategories: [],
  products: [],
  orders: [],
  walletTx: [],
  paymentMethods: []
};

async function syncAdminPushToken(user) {
  if (!user || state.pushRegistered) return;
  if (!("Notification" in window) || !("serviceWorker" in navigator)) return;

  try {
    let permission = Notification.permission;
    if (permission === "default") {
      permission = await Notification.requestPermission();
    }
    if (permission !== "granted") return;

    if (!window.firebase?.apps?.length && window.firebase?.initializeApp) {
      window.firebase.initializeApp({
        apiKey: "AIzaSyDn1JGRcu86y4uqevA8XP_SKzoWVrWOf5k",
        authDomain: "multitenant-a04d8.firebaseapp.com",
        projectId: "multitenant-a04d8",
        storageBucket: "multitenant-a04d8.firebasestorage.app",
        messagingSenderId: "1068100234025",
        appId: "1:1068100234025:web:73ac045bdd30d20ddfa538"
      });
    }

    if (!window.firebase?.messaging) return;

    const swRegistration = await navigator.serviceWorker.register("/firebase-messaging-sw.js");
    const messaging = window.firebase.messaging();
    const tokenOptions = { serviceWorkerRegistration: swRegistration };
    if (FCM_VAPID_KEY) {
      tokenOptions.vapidKey = FCM_VAPID_KEY;
    }

    const fcmToken = await messaging.getToken(tokenOptions);
    if (!fcmToken) return;

    const idToken = await user.getIdToken();
    const res = await fetch(`${PUSH_WORKER_URL}/push/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`
      },
      body: JSON.stringify({ token: fcmToken })
    });

    if (res.ok) {
      state.pushRegistered = true;
    }
  } catch (err) {
    console.warn("[TOKYO push setup]", err);
  }
}

function askConfirmation(title, message, onConfirm) {
  const modal = document.getElementById("confirmModal");
  const titleEl = document.getElementById("confirmModalTitle");
  const bodyEl = document.getElementById("confirmModalBody");
  if (!modal || !titleEl || !bodyEl) return;

  titleEl.textContent = title;
  bodyEl.innerHTML = `
    <p class="muted-text" style="margin-top: 0; margin-bottom: 20px;">${escapeHtml(message)}</p>
    <div style="display: flex; gap: 10px; justify-content: flex-end;">
      <button type="button" class="btn btn-secondary btn-sm" id="cancelConfirmActionBtn">إلغاء</button>
      <button type="button" class="btn btn-danger btn-sm" id="proceedConfirmActionBtn">تأكيد</button>
    </div>
  `;
  modal.hidden = false;

  const close = () => {
    modal.hidden = true;
  };
  document.getElementById("cancelConfirmActionBtn")?.addEventListener("click", close, { once: true });
  document.getElementById("proceedConfirmActionBtn")?.addEventListener(
    "click",
    async () => {
      close();
      await onConfirm();
    },
    { once: true }
  );
}

function bindAdminShell() {
  const sidebar = document.getElementById("adminSidebar");
  const backdrop = document.getElementById("adminDrawerBackdrop");

  const closeDrawer = () => {
    sidebar?.classList.remove("is-open");
    backdrop?.classList.remove("is-open");
  };

  document.getElementById("adminMenuToggle")?.addEventListener("click", () => {
    sidebar?.classList.toggle("is-open");
    backdrop?.classList.toggle("is-open");
  });

  backdrop?.addEventListener("click", closeDrawer);

  document.getElementById("closeConfirmModalBtn")?.addEventListener("click", () => {
    const m = document.getElementById("confirmModal");
    if (m) m.hidden = true;
  });

  document.querySelectorAll("[data-admin-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activeTab = btn.dataset.adminTab;
      document.querySelectorAll("[data-admin-tab]").forEach((b) => {
        b.classList.toggle("is-active", b === btn);
      });
      closeDrawer();
      renderActiveTab();
    });
  });

  document.getElementById("adminLogoutBtn")?.addEventListener("click", async () => {
    state.pushRegistered = false;
    await signOut(state.auth);
    showToast("تم تسجيل الخروج.", "info");
  });
}

function renderGate(statusMessage = "") {
  const gate = document.getElementById("adminGate");
  const layout = document.getElementById("adminLayout");
  const logoutBtn = document.getElementById("adminLogoutBtn");
  const card = document.getElementById("adminGateCard");

  if (layout) layout.hidden = true;
  if (gate) gate.hidden = false;
  if (logoutBtn) logoutBtn.hidden = !state.user;
  if (!card) return;

  if (!state.firebaseReady) {
    card.innerHTML = `
      <h1 class="section-title" style="margin-bottom: 8px;">لوحة إدارة TOKYO</h1>
      <p class="muted-text">أدخل إعدادات Firebase في ملف firebase-config.js أولاً.</p>
    `;
    return;
  }

  if (!state.user) {
    card.innerHTML = `
      <h1 class="section-title" style="margin-bottom: 8px;">دخول الإدارة</h1>
      <p class="muted-text" style="margin-bottom: 16px;">سجّل الدخول بحساب مدير معتمد.</p>
      ${statusMessage ? `<p class="status-pill status-warning" style="margin-bottom: 12px;">${escapeHtml(statusMessage)}</p>` : ""}
      <form id="adminLoginForm">
        <div class="field-group">
          <label for="adminEmail" class="field-label">البريد الإلكتروني</label>
          <input type="email" id="adminEmail" class="input-field" required>
        </div>
        <div class="field-group">
          <label for="adminPassword" class="field-label">كلمة المرور</label>
          <input type="password" id="adminPassword" class="input-field" required>
        </div>
        <button type="submit" class="btn btn-primary" style="width: 100%;" id="adminLoginBtn">دخول</button>
      </form>
    `;

    document.getElementById("adminLoginForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = document.getElementById("adminLoginBtn");
      const email = document.getElementById("adminEmail")?.value?.trim() || "";
      const password = document.getElementById("adminPassword")?.value || "";
      if (btn) btn.disabled = true;
      try {
        await signInWithEmailAndPassword(state.auth, email, password);
      } catch (err) {
        showToast(getFriendlyErrorMessage(err, "تعذر تسجيل الدخول."), "error");
      } finally {
        if (btn) btn.disabled = false;
      }
    });
    return;
  }

  card.innerHTML = `
    <h1 class="section-title" style="margin-bottom: 8px;">صلاحية الإدارة مطلوبة</h1>
    <p class="muted-text" style="margin-bottom: 16px;">الحساب (${escapeHtml(state.user.email || state.user.uid)}) لا يمتلك صلاحية إدارة مفعّلة في النظام.</p>
    <button type="button" class="btn btn-secondary" id="gateSwitchAccountBtn">تسجيل الخروج</button>
  `;
  document.getElementById("gateSwitchAccountBtn")?.addEventListener("click", () => signOut(state.auth));
}

async function checkAdminPermission(user) {
  if (!user) return false;
  try {
    const tokenResult = await user.getIdTokenResult(true);
    if (tokenResult?.claims?.admin === true) return true;
    const adminDoc = await getDoc(doc(state.db, "admins", user.uid));
    return adminDoc.exists() && adminDoc.data()?.active === true;
  } catch (err) {
    console.error("[TOKYO admin check]", err);
    return false;
  }
}

async function loadAllAdminData() {
  try {
    const [catSnap, prodSnap, ordersSnap, txSnap, paySnap] = await Promise.all([
      getDocs(collection(state.db, "categories")),
      getDocs(collection(state.db, "products")),
      getDocs(query(collection(state.db, "orders"), orderBy("createdAt", "desc"))),
      getDocs(query(collection(state.db, "wallet_transactions"), orderBy("createdAt", "desc"))),
      getDocs(collection(state.db, "payment_methods"))
    ]);

    try {
      const subSnap = await getDocs(collection(state.db, "subcategories"));
      state.subcategories = subSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    } catch (_) {
      state.subcategories = [];
    }

    state.categories = catSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    state.products = prodSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    state.orders = ordersSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    state.walletTx = txSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    state.paymentMethods = paySnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderActiveTab();
  } catch (err) {
    showToast(getFriendlyErrorMessage(err, "تعذر تحميل بيانات الإدارة."), "error");
  }
}

function renderActiveTab() {
  const host = document.getElementById("adminTabContent");
  if (!host) return;

  switch (state.activeTab) {
    case "wallets":
      renderWalletsTab(host);
      break;
    case "products":
      renderProductsTab(host);
      break;
    case "codes":
      renderCodesTab(host);
      break;
    case "categories":
      renderCategoriesTab(host);
      break;
    case "orders":
    default:
      renderOrdersTab(host);
      break;
  }
}

function renderOrdersTab(host) {
  if (!state.orders.length) {
    host.innerHTML = `<div class="admin-panel"><h2 class="section-title">الطلبات والتسليم</h2><p class="muted-text">لا توجد طلبات حتى الآن.</p></div>`;
    return;
  }

  host.innerHTML = `<div class="admin-panel">
    <h2 class="section-title" style="margin-bottom: 16px;">الطلبات والتسليم</h2>
    <div class="table-wrap">
      <table class="admin-table">
        <thead>
          <tr>
            <th>الطلب</th>
            <th>العميل</th>
            <th>الإجمالي</th>
            <th>الدفع</th>
            <th>التسليم</th>
            <th>الإجراءات</th>
          </tr>
        </thead>
        <tbody>
          ${state.orders
            .map((ord) => {
              const itemsStr = Array.isArray(ord.items)
                ? ord.items.map((i) => `${i.name} (×${i.qty})`).join("، ")
                : "";
              return `<tr>
                <td>
                  <strong class="ltr-num">#${escapeHtml(ord.id.slice(0, 8))}</strong>
                  <div class="muted-text">${escapeHtml(formatDateArabic(ord.createdAt))}</div>
                  <div class="muted-text">${escapeHtml(itemsStr)}</div>
                  ${ord.receiptUrl ? `<div><a href="${escapeHtml(ord.receiptUrl)}" target="_blank" rel="noopener" class="nav-link" style="padding:0;">عرض الإيصال</a></div>` : ""}
                </td>
                <td>${escapeHtml(ord.userEmail || ord.userId || "—")}</td>
                <td class="ltr-num"><strong>${escapeHtml(formatLYD(ord.totalLyd))}</strong></td>
                <td>${paymentStatusBadge(ord.paymentStatus)}</td>
                <td>${deliveryStatusBadge(ord.deliveryStatus)}</td>
                <td>
                  <div style="display: flex; flex-direction: column; gap: 6px;">
                    ${
                      ord.paymentStatus !== "paid"
                        ? `<button type="button" class="btn btn-primary btn-sm" data-confirm-pay="${escapeHtml(ord.id)}">تأكيد الدفع</button>`
                        : ""
                    }
                    ${
                      ord.paymentStatus === "paid" && ord.deliveryStatus !== "delivered"
                        ? `<button type="button" class="btn btn-secondary btn-sm" data-assign-deliver="${escapeHtml(ord.id)}">تخصيص كود وإتمام التسليم</button>`
                        : ""
                    }
                    ${
                      ord.paymentStatus !== "rejected" && ord.deliveryStatus !== "delivered"
                        ? `<button type="button" class="btn btn-danger btn-sm" data-reject-order="${escapeHtml(ord.id)}">رفض الطلب</button>`
                        : ""
                    }
                  </div>
                </td>
              </tr>`;
            })
            .join("")}
        </tbody>
      </table>
    </div>
  </div>`;

  host.querySelectorAll("[data-confirm-pay]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const orderId = btn.dataset.confirmPay;
      askConfirmation(
        "تأكيد استلام الدفع",
        "هل تأكدت من صحة إيصال أو تحويل هذا الطلب؟",
        async () => {
          try {
            await updateDoc(doc(state.db, "orders", orderId), {
              paymentStatus: "paid",
              paidAt: serverTimestamp()
            });
            showToast("تم تأكيد الدفع.", "success");
            await loadAllAdminData();
          } catch (err) {
            showToast(getFriendlyErrorMessage(err, "تعذر تأكيد الدفع."), "error");
          }
        }
      );
    });
  });

  host.querySelectorAll("[data-assign-deliver]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const orderId = btn.dataset.assignDeliver;
      askConfirmation(
        "تخصيص الأكواد وإتمام التسليم",
        "سيقوم الخادم بتخصيص الأكواد المتوفرة للطلب وتغيير حالة التسليم إلى (تم التسليم).",
        async () => {
          try {
            await callWorkerEndpoint("/admin/fulfill-order", {
              body: { orderId },
              auth: state.auth
            });
            showToast("تم تخصيص الأكواد وإتمام التسليم.", "success");
            await loadAllAdminData();
          } catch (err) {
            showToast(getFriendlyErrorMessage(err, "تعذر إتمام التسليم."), "error");
          }
        }
      );
    });
  });

  host.querySelectorAll("[data-reject-order]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const orderId = btn.dataset.rejectOrder;
      askConfirmation(
        "رفض الطلب",
        "هل تريد رفض هذا الطلب؟",
        async () => {
          try {
            await updateDoc(doc(state.db, "orders", orderId), {
              paymentStatus: "rejected",
              deliveryStatus: "cancelled"
            });
            showToast("تم رفض الطلب.", "info");
            await loadAllAdminData();
          } catch (err) {
            showToast(getFriendlyErrorMessage(err, "تعذر تحديث حالة الطلب."), "error");
          }
        }
      );
    });
  });
}

function renderWalletsTab(host) {
  const pendingTx = state.walletTx.filter((t) => t.type === "credit");
  host.innerHTML = `<div class="admin-panel">
    <h2 class="section-title" style="margin-bottom: 16px;">طلبات شحن المحافظ</h2>
    ${
      !pendingTx.length
        ? `<p class="muted-text">لا توجد طلبات شحن مسجلة.</p>`
        : `<div class="table-wrap"><table class="admin-table">
            <thead>
              <tr>
                <th>العميل</th>
                <th>المبلغ</th>
                <th>الحالة</th>
                <th>الإيصال</th>
                <th>الإجراء</th>
              </tr>
            </thead>
            <tbody>
              ${pendingTx
                .map((tx) => `<tr>
                  <td>${escapeHtml(tx.userEmail || tx.userId)}</td>
                  <td class="ltr-num"><strong>${escapeHtml(formatLYD(tx.amountLyd))}</strong></td>
                  <td>${paymentStatusBadge(tx.status)}</td>
                  <td>${tx.receiptUrl ? `<a href="${escapeHtml(tx.receiptUrl)}" target="_blank" rel="noopener">عرض</a>` : "—"}</td>
                  <td>
                    ${
                      tx.status === "pending_review"
                        ? `<button type="button" class="btn btn-primary btn-sm" data-approve-tx="${escapeHtml(tx.id)}">اعتماد وإضافة الرصيد</button>`
                        : `<span class="muted-text">تمت المعالجة</span>`
                    }
                  </td>
                </tr>`)
                .join("")}
            </tbody>
          </table></div>`
    }
  </div>`;

  host.querySelectorAll("[data-approve-tx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const txId = btn.dataset.approveTx;
      askConfirmation(
        "اعتماد شحن المحفظة",
        "سيتم اعتماد الشحن وإضافة المبلغ إلى رصيد محفظة العميل عبر الخادم.",
        async () => {
          try {
            await callWorkerEndpoint("/admin/approve-topup", {
              body: { transactionId: txId },
              auth: state.auth
            });
            showToast("تم اعتماد الشحن وإضافة الرصيد.", "success");
            await loadAllAdminData();
          } catch (err) {
            showToast(getFriendlyErrorMessage(err, "تعذر اعتماد الشحن."), "error");
          }
        }
      );
    });
  });
}

function renderProductsTab(host) {
  const catOptions = state.categories
    .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`)
    .join("");

  const subOptions = state.subcategories.length
    ? state.subcategories
        .map((sc) => `<option value="${escapeHtml(sc.id)}">${escapeHtml(sc.name)}</option>`)
        .join("")
    : `<option value="direct">نشحنها لك</option><option value="codes">أكواد جاهزة</option>`;

  host.innerHTML = `
    <div class="admin-panel">
      <h2 class="section-title" style="margin-bottom: 16px;">إضافة منتج جديد</h2>
      <form id="addProductForm" class="admin-form-grid admin-form-grid-2">
        <div class="field-group">
          <label for="prodName" class="field-label">اسم المنتج</label>
          <input type="text" id="prodName" class="input-field" required>
        </div>
        <div class="field-group">
          <label for="prodPrice" class="field-label">السعر (LYD)</label>
          <input type="number" id="prodPrice" class="input-field" step="0.01" min="0" required>
        </div>
        <div class="field-group">
          <label for="prodCategory" class="field-label">القسم الرئيسي</label>
          <select id="prodCategory" class="select-field">${catOptions}</select>
        </div>
        <div class="field-group">
          <label for="prodSubcategory" class="field-label">القسم الفرعي</label>
          <select id="prodSubcategory" class="select-field">${subOptions}</select>
        </div>
        <div class="field-group">
          <label for="prodRegion" class="field-label">المنطقة / التوافق (اختياري)</label>
          <input type="text" id="prodRegion" class="input-field" placeholder="مثال: حساب ليبي / عالمي">
        </div>
        <div class="field-group">
          <label for="prodImageUrl" class="field-label">رابط صورة المنتج (اختياري)</label>
          <input type="url" id="prodImageUrl" class="input-field" placeholder="https://...">
        </div>
        <div class="field-group">
          <label for="prodDesc" class="field-label">وصف مختصر (اختياري)</label>
          <input type="text" id="prodDesc" class="input-field">
        </div>
      </form>
      <button type="submit" form="addProductForm" class="btn btn-primary" id="saveProductBtn">حفظ المنتج</button>
    </div>

    <div class="admin-panel">
      <h2 class="section-title" style="margin-bottom: 16px;">المنتجات الحالية</h2>
      ${
        !state.products.length
          ? `<p class="muted-text">لا توجد منتجات مضافة حتى الآن.</p>`
          : `<div class="table-wrap"><table class="admin-table">
              <thead>
                <tr>
                  <th>الاسم</th>
                  <th>السعر</th>
                  <th>التوفر</th>
                  <th>إجراء</th>
                </tr>
              </thead>
              <tbody>
                ${state.products
                  .map((p) => `<tr>
                    <td><strong>${escapeHtml(p.name)}</strong></td>
                    <td class="ltr-num">${escapeHtml(formatLYD(p.priceLyd))}</td>
                    <td>${p.available !== false ? "متوفر" : "غير متوفر"}</td>
                    <td>
                      <button type="button" class="btn btn-danger btn-sm" data-del-prod="${escapeHtml(p.id)}">حذف</button>
                    </td>
                  </tr>`)
                  .join("")}
              </tbody>
            </table></div>`
      }
    </div>
  `;

  document.getElementById("addProductForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = document.getElementById("saveProductBtn");
    if (btn) btn.disabled = true;
    try {
      const subVal = document.getElementById("prodSubcategory").value;
      await addDoc(collection(state.db, "products"), {
        name: document.getElementById("prodName").value.trim(),
        priceLyd: Number(document.getElementById("prodPrice").value),
        categoryId: document.getElementById("prodCategory").value,
        subcategoryId: subVal,
        needsInput: subVal === "direct",
        region: document.getElementById("prodRegion").value.trim(),
        imageUrl: document.getElementById("prodImageUrl").value.trim(),
        shortDesc: document.getElementById("prodDesc").value.trim(),
        available: true,
        active: true,
        published: true,
        fulfillmentMode: "manual",
        createdAt: serverTimestamp()
      });
      e.target.reset();
      showToast("تمت إضافة المنتج.", "success");
      await loadAllAdminData();
    } catch (err) {
      showToast(getFriendlyErrorMessage(err, "تعذر إضافة المنتج."), "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  host.querySelectorAll("[data-del-prod]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.delProd;
      askConfirmation("حذف المنتج", "هل تريد حذف هذا المنتج من المتجر؟", async () => {
        try {
          await deleteDoc(doc(state.db, "products", id));
          showToast("تم حذف المنتج.", "info");
          await loadAllAdminData();
        } catch (err) {
          showToast(getFriendlyErrorMessage(err, "تعذر حذف المنتج."), "error");
        }
      });
    });
  });
}

function renderCodesTab(host) {
  const prodOptions = state.products
    .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`)
    .join("");

  host.innerHTML = `<div class="admin-panel">
    <h2 class="section-title" style="margin-bottom: 12px;">إضافة أكواد رقمية للمخزون</h2>
    <p class="muted-text" style="margin-bottom: 16px;">أدخل كل كود في سطر مستقل. تُحفظ الأكواد وتُصرَف حصراً لصاحب الطلب المؤكد بعد التسليم.</p>
    <form id="addCodesForm">
      <div class="field-group">
        <label for="codeProductSelect" class="field-label">المنتج</label>
        <select id="codeProductSelect" class="select-field" required>${prodOptions}</select>
      </div>
      <div class="field-group">
        <label for="codesTextarea" class="field-label">الأكواد (كود واحد في كل سطر)</label>
        <textarea id="codesTextarea" class="textarea-field" required placeholder="XXXX-YYYY-ZZZZ"></textarea>
      </div>
      <button type="submit" class="btn btn-primary" id="saveCodesBtn">إضافة الأكواد</button>
    </form>
  </div>`;

  document.getElementById("addCodesForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = document.getElementById("saveCodesBtn");
    const productId = document.getElementById("codeProductSelect")?.value || "";
    const rawLines = document.getElementById("codesTextarea")?.value || "";
    const codes = rawLines
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (!productId || !codes.length) {
      showToast("اختر منتجاً وأدخل كوداً واحداً على الأقل.", "error");
      return;
    }

    if (btn) btn.disabled = true;
    try {
      await callWorkerEndpoint("/admin/add-codes", {
        body: { productId, codes },
        auth: state.auth
      });
      e.target.reset();
      showToast(`تمت إضافة ${codes.length} كود إلى المخزون.`, "success");
    } catch (err) {
      showToast(getFriendlyErrorMessage(err, "تعذر إضافة الأكواد."), "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  });
}

function renderCategoriesTab(host) {
  const catOptions = state.categories
    .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`)
    .join("");

  host.innerHTML = `
    <div class="admin-panel">
      <h2 class="section-title" style="margin-bottom: 16px;">إضافة قسم رئيسي</h2>
      <form id="addCategoryForm" class="admin-form-grid admin-form-grid-2">
        <div class="field-group">
          <label for="catName" class="field-label">اسم القسم</label>
          <input type="text" id="catName" class="input-field" required>
        </div>
        <div class="field-group">
          <label for="catImageUrl" class="field-label">رابط صورة القسم الطولية (اختياري)</label>
          <input type="url" id="catImageUrl" class="input-field" placeholder="https://...">
        </div>
        <div class="field-group">
          <label for="catDesc" class="field-label">وصف مختصر (اختياري)</label>
          <input type="text" id="catDesc" class="input-field">
        </div>
      </form>
      <button type="submit" form="addCategoryForm" class="btn btn-primary" id="saveCatBtn">حفظ القسم</button>
    </div>

    <div class="admin-panel">
      <h2 class="section-title" style="margin-bottom: 16px;">إضافة قسم فرعي</h2>
      <form id="addSubcategoryForm" class="admin-form-grid admin-form-grid-2">
        <div class="field-group">
          <label for="subParentCat" class="field-label">القسم الرئيسي التابع له</label>
          <select id="subParentCat" class="select-field">${catOptions}</select>
        </div>
        <div class="field-group">
          <label for="subName" class="field-label">اسم القسم الفرعي (مثال: نشحنها لك / أكواد ببجي)</label>
          <input type="text" id="subName" class="input-field" required>
        </div>
        <div class="field-group">
          <label for="subSubtitle" class="field-label">وصف فرعي (اختياري)</label>
          <input type="text" id="subSubtitle" class="input-field" placeholder="مثال: شحن فوري بالمعرّف">
        </div>
        <div class="field-group">
          <label for="subImageUrl" class="field-label">رابط صورة القسم الفرعي (اختياري)</label>
          <input type="url" id="subImageUrl" class="input-field" placeholder="https://...">
        </div>
      </form>
      <button type="submit" form="addSubcategoryForm" class="btn btn-secondary" id="saveSubBtn">حفظ القسم الفرعي</button>
    </div>

    <div class="admin-panel">
      <h2 class="section-title" style="margin-bottom: 16px;">وسائل الدفع اليدوي</h2>
      <form id="addPaymentMethodForm" class="admin-form-grid admin-form-grid-2">
        <div class="field-group">
          <label for="pmName" class="field-label">اسم وسيلة الدفع</label>
          <input type="text" id="pmName" class="input-field" required placeholder="مثال: حوالة مصرفية / محفظة إلكترونية">
        </div>
        <div class="field-group">
          <label for="pmInstructions" class="field-label">تعليمات للمستخدم</label>
          <input type="text" id="pmInstructions" class="input-field" placeholder="مثال: ارفع صورة الإيصال بوضوح">
        </div>
      </form>
      <button type="submit" form="addPaymentMethodForm" class="btn btn-secondary" id="savePmBtn">إضافة وسيلة دفع</button>
    </div>
  `;

  document.getElementById("addCategoryForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = document.getElementById("saveCatBtn");
    if (btn) btn.disabled = true;
    try {
      await addDoc(collection(state.db, "categories"), {
        name: document.getElementById("catName").value.trim(),
        imageUrl: document.getElementById("catImageUrl").value.trim(),
        description: document.getElementById("catDesc").value.trim(),
        published: true,
        createdAt: serverTimestamp()
      });
      e.target.reset();
      showToast("تمت إضافة القسم.", "success");
      await loadAllAdminData();
    } catch (err) {
      showToast(getFriendlyErrorMessage(err, "تعذر إضافة القسم."), "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById("addSubcategoryForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = document.getElementById("saveSubBtn");
    if (btn) btn.disabled = true;
    try {
      await addDoc(collection(state.db, "subcategories"), {
        categoryId: document.getElementById("subParentCat").value,
        name: document.getElementById("subName").value.trim(),
        subtitle: document.getElementById("subSubtitle").value.trim(),
        imageUrl: document.getElementById("subImageUrl").value.trim(),
        published: true,
        createdAt: serverTimestamp()
      });
      e.target.reset();
      showToast("تمت إضافة القسم الفرعي.", "success");
      await loadAllAdminData();
    } catch (err) {
      showToast(getFriendlyErrorMessage(err, "تعذر إضافة القسم الفرعي."), "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById("addPaymentMethodForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = document.getElementById("savePmBtn");
    if (btn) btn.disabled = true;
    try {
      await addDoc(collection(state.db, "payment_methods"), {
        name: document.getElementById("pmName").value.trim(),
        instructions: document.getElementById("pmInstructions").value.trim(),
        active: true
      });
      e.target.reset();
      showToast("تمت إضافة وسيلة الدفع.", "success");
      await loadAllAdminData();
    } catch (err) {
      showToast(getFriendlyErrorMessage(err, "تعذر إضافة وسيلة الدفع."), "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  });
}

function bootAdmin() {
  bindAdminShell();

  if (!hasFirebaseKeys()) {
    state.firebaseReady = false;
    renderGate();
    return;
  }

  const services = initFirebaseServices();
  state.firebaseReady = services.ready;
  state.auth = services.auth;
  state.db = services.db;

  onAuthStateChanged(state.auth, async (user) => {
    state.user = user || null;
    if (!user) {
      state.isAdmin = false;
      state.pushRegistered = false;
      renderGate();
      return;
    }

    const allowed = await checkAdminPermission(user);
    state.isAdmin = allowed;

    if (!allowed) {
      renderGate();
      return;
    }

    document.getElementById("adminGate").hidden = true;
    document.getElementById("adminLayout").hidden = false;
    document.getElementById("adminLogoutBtn").hidden = false;
    await loadAllAdminData();
    await syncAdminPushToken(user);
  });
}

bootAdmin();
