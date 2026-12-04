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
  createUserWithEmailAndPassword,
  signOut,
  collection,
  doc,
  getDoc,
  getDocs,
  addDoc,
  query,
  where,
  orderBy,
  serverTimestamp,
  ref,
  uploadBytes,
  getDownloadURL
} from "./shared-core.js";

const CART_STORAGE_KEY = "tokyo_cart_v1";
const FAV_STORAGE_KEY = "tokyo_favorites_v1";

const state = {
  firebaseReady: false,
  auth: null,
  db: null,
  storage: null,
  user: null,
  categories: [],
  subcategories: [],
  products: [],
  paymentMethods: [],
  orders: [],
  wallet: { balance: 0 },
  walletTx: [],
  selectedCategoryId: null,
  selectedSubcategoryId: null,
  searchQuery: "",
  cart: loadCart(),
  favorites: loadFavorites(),
  loadingCatalog: true,
  catalogError: false
};

function loadCart() {
  try {
    const raw = localStorage.getItem(CART_STORAGE_KEY);
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function saveCart() {
  try {
    localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(state.cart));
  } catch (_) {
    // ignore storage errors
  }
  updateCartBadge();
}

function loadFavorites() {
  try {
    const raw = localStorage.getItem(FAV_STORAGE_KEY);
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function saveFavorites() {
  try {
    localStorage.setItem(FAV_STORAGE_KEY, JSON.stringify(state.favorites));
  } catch (_) {
    // ignore storage errors
  }
}

function isFavorite(productId) {
  return state.favorites.includes(productId);
}

function toggleFavorite(productId) {
  if (isFavorite(productId)) {
    state.favorites = state.favorites.filter((id) => id !== productId);
    showToast("تمت إزالة المنتج من المفضلة.", "info");
  } else {
    state.favorites = [...state.favorites, productId];
    showToast("تمت إضافة المنتج إلى المفضلة.", "success");
  }
  saveFavorites();
  renderProducts();
}

function updateCartBadge() {
  const badge = document.getElementById("cartCount");
  if (!badge) return;
  const totalQty = state.cart.reduce((sum, item) => sum + Number(item.qty || 1), 0);
  badge.textContent = String(totalQty);
}

function syncHeaderBalance() {
  const el = document.getElementById("headerBalanceValue");
  if (!el) return;
  el.textContent = formatLYD(state.wallet?.balance || 0);
}

function placeholderSvg() {
  return `<div class="placeholder-thumb" aria-hidden="true">
    <svg viewBox="0 0 24 24">
      <rect x="3" y="5" width="18" height="14" rx="2"/>
      <path d="M8 15l3-3 2 2 3-4 2 3"/>
    </svg>
  </div>`;
}

function emptyBoxHtml(title, desc, actionId = "", actionLabel = "") {
  const btnHtml = actionId
    ? `<button type="button" class="btn btn-secondary btn-sm" id="${escapeHtml(actionId)}">${escapeHtml(actionLabel)}</button>`
    : "";
  return `<div class="state-box">
    <div class="empty-icon" aria-hidden="true">
      <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/></svg>
    </div>
    <strong>${escapeHtml(title)}</strong>
    <p class="muted-text">${escapeHtml(desc)}</p>
    ${btnHtml}
  </div>`;
}

function skeletonHtml(count = 3) {
  return `<div class="skeleton-grid">${Array.from({ length: count })
    .map(() => `<div class="skeleton-card"></div>`)
    .join("")}</div>`;
}

function openModal(id) {
  const el = document.getElementById(id);
  if (el) el.hidden = false;
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.hidden = true;
}

function setActiveBottomNav(targetId) {
  document.querySelectorAll(".bottom-nav-item").forEach((item) => {
    item.classList.toggle("is-active", item.dataset.navTarget === targetId);
  });
}

function getSubcategoriesForCategory(cat) {
  if (!cat) return [];
  const fromDb = state.subcategories.filter(
    (sc) => (sc.categoryId || sc.catId) === cat.id && sc.published !== false
  );
  if (fromDb.length) return fromDb;

  return [
    {
      id: "direct",
      categoryId: cat.id,
      name: "نشحنها لك",
      subtitle: "شحن مباشر بالمعرّف",
      imageUrl: cat.directImage || cat.imageUrl || ""
    },
    {
      id: "codes",
      categoryId: cat.id,
      name: `أكواد ${cat.name}`,
      subtitle: "قسائم وأكواد جاهزة",
      imageUrl: cat.codesImage || cat.imageUrl || ""
    }
  ];
}

function bindShellEvents() {
  const searchInput = document.getElementById("searchInput");
  const clearSearchBtn = document.getElementById("clearSearchBtn");

  searchInput?.addEventListener("input", (e) => {
    state.searchQuery = e.target.value.trim().toLowerCase();
    if (clearSearchBtn) clearSearchBtn.hidden = !state.searchQuery;
    renderProducts();
  });

  clearSearchBtn?.addEventListener("click", () => {
    state.searchQuery = "";
    if (searchInput) searchInput.value = "";
    clearSearchBtn.hidden = true;
    renderProducts();
  });

  document.querySelectorAll(".bottom-nav-item").forEach((item) => {
    item.addEventListener("click", () => {
      const target = item.dataset.navTarget;
      if (target) setActiveBottomNav(target);
    });
  });

  const mobileDrawer = document.getElementById("mobileDrawer");
  document.getElementById("openMobileNavBtn")?.addEventListener("click", () => {
    if (mobileDrawer) mobileDrawer.hidden = false;
  });
  document.getElementById("closeMobileNavBtn")?.addEventListener("click", () => {
    if (mobileDrawer) mobileDrawer.hidden = true;
  });
  document.getElementById("mobileDrawerBackdrop")?.addEventListener("click", () => {
    if (mobileDrawer) mobileDrawer.hidden = true;
  });
  mobileDrawer?.querySelectorAll(".drawer-link").forEach((link) => {
    link.addEventListener("click", () => {
      mobileDrawer.hidden = true;
    });
  });

  document.getElementById("resetCategoryBtn")?.addEventListener("click", () => {
    state.selectedCategoryId = null;
    state.selectedSubcategoryId = null;
    document.getElementById("resetCategoryBtn").hidden = true;
    renderCategories();
    renderProducts();
  });

  document.getElementById("openCartBtn")?.addEventListener("click", () => {
    renderCartModal();
    openModal("cartModal");
  });

  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
  });

  document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) backdrop.hidden = true;
    });
  });
}

function renderSubcategoriesPanel() {
  const panel = document.getElementById("subcategoriesContainer");
  if (!panel) return;

  if (!state.selectedCategoryId) {
    panel.innerHTML = "";
    return;
  }

  const cat = state.categories.find((c) => c.id === state.selectedCategoryId);
  if (!cat) {
    panel.innerHTML = "";
    return;
  }

  const subs = getSubcategoriesForCategory(cat);
  panel.innerHTML = `
    <div class="subcat-box">
      <div class="subcat-head">
        <strong>الأقسام الفرعية — ${escapeHtml(cat.name)}</strong>
        ${
          state.selectedSubcategoryId
            ? `<button type="button" class="btn btn-ghost btn-sm" id="clearSubcatBtn">كل باقات القسم</button>`
            : ""
        }
      </div>
      <div class="subcat-grid">
        ${subs
          .map((sc) => {
            const active = state.selectedSubcategoryId === sc.id ? "is-selected" : "";
            const img = sc.imageUrl
              ? `<img src="${escapeHtml(sc.imageUrl)}" alt="${escapeHtml(sc.name)}" loading="lazy">`
              : placeholderSvg();
            return `<button type="button" class="subcat-card ${active}" data-sub-id="${escapeHtml(sc.id)}">
              <div class="subcat-thumb">${img}</div>
              <span class="subcat-title">${escapeHtml(sc.name)}</span>
              <span class="muted-text">${escapeHtml(sc.subtitle || "")}</span>
            </button>`;
          })
          .join("")}
      </div>
    </div>
  `;

  panel.querySelectorAll("[data-sub-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const subId = btn.dataset.subId;
      state.selectedSubcategoryId = state.selectedSubcategoryId === subId ? null : subId;
      renderSubcategoriesPanel();
      renderProducts();
    });
  });

  document.getElementById("clearSubcatBtn")?.addEventListener("click", () => {
    state.selectedSubcategoryId = null;
    renderSubcategoriesPanel();
    renderProducts();
  });
}

function renderCategories() {
  const container = document.getElementById("categoriesContainer");
  if (!container) return;

  if (state.loadingCatalog) {
    container.innerHTML = skeletonHtml(3);
    renderSubcategoriesPanel();
    return;
  }

  if (state.catalogError) {
    container.innerHTML = emptyBoxHtml(
      "تعذر تحميل الأقسام",
      "حدث خطأ أثناء جلب الأقسام. يرجى إعادة المحاولة.",
      "retryCatalogBtn",
      "إعادة المحاولة"
    );
    document.getElementById("retryCatalogBtn")?.addEventListener("click", loadCatalogData);
    return;
  }

  if (!state.categories.length) {
    container.innerHTML = emptyBoxHtml(
      "لا توجد أقسام حالياً",
      "تُضاف الأقسام من لوحة الإدارة."
    );
    renderSubcategoriesPanel();
    return;
  }

  container.innerHTML = state.categories
    .map((cat) => {
      const active = state.selectedCategoryId === cat.id ? "is-selected" : "";
      const imgHtml = cat.imageUrl
        ? `<img src="${escapeHtml(cat.imageUrl)}" alt="${escapeHtml(cat.name)}" loading="lazy">`
        : placeholderSvg();
      return `<button type="button" class="category-card ${active}" data-cat-id="${escapeHtml(cat.id)}">
        <div class="category-portrait">${imgHtml}</div>
        <span class="category-name">${escapeHtml(cat.name)}</span>
        <span class="muted-text">${escapeHtml(cat.description || "قسم رقمي")}</span>
      </button>`;
    })
    .join("");

  container.querySelectorAll(".category-card").forEach((btn) => {
    btn.addEventListener("click", () => {
      const clickedId = btn.dataset.catId;
      if (state.selectedCategoryId === clickedId) {
        state.selectedCategoryId = null;
        state.selectedSubcategoryId = null;
      } else {
        state.selectedCategoryId = clickedId;
        state.selectedSubcategoryId = null;
      }
      const resetBtn = document.getElementById("resetCategoryBtn");
      if (resetBtn) resetBtn.hidden = !state.selectedCategoryId;
      renderCategories();
      renderProducts();
      document.getElementById("featured")?.scrollIntoView({ behavior: "smooth" });
    });
  });

  renderSubcategoriesPanel();
}

function getFilteredProducts() {
  return state.products.filter((prod) => {
    if (prod.active === false) return false;
    if (state.selectedCategoryId && prod.categoryId !== state.selectedCategoryId) {
      return false;
    }
    if (state.selectedSubcategoryId) {
      const pSub = prod.subcategoryId || prod.subId || prod.mode || "";
      if (state.selectedSubcategoryId === "direct") {
        if (pSub !== "direct" && !prod.needsInput) return false;
      } else if (state.selectedSubcategoryId === "codes") {
        if (pSub !== "codes" && (pSub === "direct" || prod.needsInput)) return false;
      } else if (pSub !== state.selectedSubcategoryId) {
        return false;
      }
    }
    if (state.searchQuery) {
      const hay = `${prod.name || ""} ${prod.region || ""} ${prod.shortDesc || ""}`.toLowerCase();
      if (!hay.includes(state.searchQuery)) return false;
    }
    return true;
  });
}

function renderProducts() {
  const container = document.getElementById("productsContainer");
  if (!container) return;

  if (state.loadingCatalog) {
    container.innerHTML = skeletonHtml(4);
    return;
  }

  if (state.catalogError) {
    container.innerHTML = emptyBoxHtml(
      "تعذر تحميل المنتجات",
      "تعذر جلب قائمة المنتجات حالياً.",
      "retryProductsBtn",
      "إعادة المحاولة"
    );
    document.getElementById("retryProductsBtn")?.addEventListener("click", loadCatalogData);
    return;
  }

  const list = getFilteredProducts();
  if (!list.length) {
    container.innerHTML = emptyBoxHtml(
      "لا توجد منتجات متاحة حالياً",
      state.selectedCategoryId || state.selectedSubcategoryId || state.searchQuery
        ? "لا توجد منتجات مطابقة للتصفية الحالية."
        : "لا توجد منتجات مضافة حتى الآن. تُضاف المنتجات من لوحة الإدارة."
    );
    return;
  }

  container.innerHTML = list
    .map((prod) => {
      const available = prod.available !== false;
      const fav = isFavorite(prod.id);
      const imgHtml = prod.imageUrl
        ? `<img src="${escapeHtml(prod.imageUrl)}" alt="${escapeHtml(prod.name)}" loading="lazy">`
        : placeholderSvg();

      return `<article class="product-card">
        <div>
          <div class="product-media" data-open-product="${escapeHtml(prod.id)}">
            ${imgHtml}
            <button type="button" class="fav-toggle-btn ${fav ? "is-fav" : ""}" data-toggle-fav="${escapeHtml(prod.id)}" aria-label="المفضلة">♥</button>
          </div>
          <div class="product-meta-row" style="margin-top: 10px;">
            <span class="status-pill ${available ? "status-success" : "status-neutral"}">
              ${available ? "متوفر" : "غير متوفر"}
            </span>
            ${prod.region ? `<span class="muted-text">${escapeHtml(prod.region)}</span>` : ""}
          </div>
          <h3 class="product-title" style="margin-top: 6px;" data-open-product="${escapeHtml(prod.id)}">${escapeHtml(prod.name)}</h3>
        </div>

        <div>
          <div class="product-meta-row" style="margin-bottom: 10px;">
            <strong class="product-price ltr-num">${escapeHtml(formatLYD(prod.priceLyd))}</strong>
          </div>
          <div class="product-actions">
            <button type="button" class="btn btn-primary btn-sm" data-add-cart="${escapeHtml(prod.id)}" ${available ? "" : "disabled"}>
              ${available ? "إضافة للسلة" : "غير متوفر"}
            </button>
            <button type="button" class="btn btn-secondary btn-sm" data-open-product="${escapeHtml(prod.id)}">
              التفاصيل
            </button>
          </div>
        </div>
      </article>`;
    })
    .join("");

  container.querySelectorAll("[data-open-product]").forEach((el) => {
    el.addEventListener("click", () => openProductDetail(el.dataset.openProduct));
  });

  container.querySelectorAll("[data-toggle-fav]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleFavorite(btn.dataset.toggleFav);
    });
  });

  container.querySelectorAll("[data-add-cart]").forEach((btn) => {
    btn.addEventListener("click", () => addToCart(btn.dataset.addCart, 1));
  });
}

function openProductDetail(productId) {
  const prod = state.products.find((p) => p.id === productId);
  const body = document.getElementById("productModalBody");
  const title = document.getElementById("productModalTitle");
  if (!prod || !body || !title) return;

  title.textContent = prod.name;
  const available = prod.available !== false;
  const deliveryLabel = prod.deliveryNote
    ? prod.deliveryNote
    : prod.instantDelivery === true
      ? "تسليم تلقائي بعد تأكيد الدفع"
      : "يتم التسليم بعد مراجعة وتأكيد الدفع وإتمام التسليم";

  body.innerHTML = `
    <div class="product-media" style="margin-bottom: 16px;">
      ${prod.imageUrl ? `<img src="${escapeHtml(prod.imageUrl)}" alt="${escapeHtml(prod.name)}">` : placeholderSvg()}
    </div>
    <div class="product-meta-row" style="margin-bottom: 12px;">
      <strong class="product-price ltr-num">${escapeHtml(formatLYD(prod.priceLyd))}</strong>
      <span class="status-pill ${available ? "status-success" : "status-neutral"}">
        ${available ? "متوفر" : "غير متوفر حالياً"}
      </span>
    </div>
    ${prod.shortDesc ? `<p class="section-desc" style="margin-bottom: 12px;">${escapeHtml(prod.shortDesc)}</p>` : ""}
    <div class="data-row-card" style="margin-bottom: 16px;">
      <div><strong>معلومات التسليم:</strong> <span>${escapeHtml(deliveryLabel)}</span></div>
      ${prod.region ? `<div><strong>التوافق / المنطقة:</strong> <span>${escapeHtml(prod.region)}</span></div>` : ""}
    </div>
    <button type="button" class="btn btn-primary" style="width: 100%;" id="modalAddCartBtn" ${available ? "" : "disabled"}>
      ${available ? "إضافة إلى السلة" : "المنتج غير متوفر حالياً"}
    </button>
  `;

  document.getElementById("modalAddCartBtn")?.addEventListener("click", () => {
    addToCart(prod.id, 1);
    closeModal("productModal");
  });

  openModal("productModal");
}

function addToCart(productId, qty = 1) {
  const prod = state.products.find((p) => p.id === productId);
  if (!prod || prod.available === false) {
    showToast("هذا المنتج غير متوفر حالياً.", "error");
    return;
  }
  const existing = state.cart.find((item) => item.productId === productId);
  if (existing) {
    existing.qty += qty;
  } else {
    state.cart.push({
      productId: prod.id,
      name: prod.name,
      priceLyd: Number(prod.priceLyd || 0),
      qty
    });
  }
  saveCart();
  showToast("تمت إضافة المنتج إلى السلة.", "success");
}

function renderCartModal() {
  const body = document.getElementById("cartModalBody");
  if (!body) return;

  if (!state.cart.length) {
    body.innerHTML = emptyBoxHtml(
      "السلة فارغة حالياً",
      "أضف منتجاً واحداً أو أكثر للبدء في إنشاء طلب."
    );
    return;
  }

  let subtotal = 0;
  const itemsHtml = state.cart
    .map((item) => {
      const lineTotal = Number(item.priceLyd || 0) * Number(item.qty || 1);
      subtotal += lineTotal;
      return `<div class="data-row-card">
        <div class="data-row-head">
          <strong>${escapeHtml(item.name)}</strong>
          <strong class="ltr-num">${escapeHtml(formatLYD(lineTotal))}</strong>
        </div>
        <div class="product-meta-row">
          <div style="display: flex; align-items: center; gap: 8px;">
            <button type="button" class="btn btn-secondary btn-sm" data-qty-dec="${escapeHtml(item.productId)}" aria-label="إنقاص الكمية">-</button>
            <span class="ltr-num">${Number(item.qty)}</span>
            <button type="button" class="btn btn-secondary btn-sm" data-qty-inc="${escapeHtml(item.productId)}" aria-label="زيادة الكمية">+</button>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" data-remove-item="${escapeHtml(item.productId)}">حذف</button>
        </div>
      </div>`;
    })
    .join("");

  const methodsOptions = state.paymentMethods.length
    ? state.paymentMethods
        .filter((m) => m.active !== false)
        .map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.name)}</option>`)
        .join("")
    : "";

  body.innerHTML = `
    <div class="data-list" style="margin-bottom: 16px;">${itemsHtml}</div>
    <div class="data-row-card" style="margin-bottom: 16px;">
      <div class="summary-row" style="border: 0; padding: 0;">
        <span>المجموع الفرعي</span>
        <span class="ltr-num">${escapeHtml(formatLYD(subtotal))}</span>
      </div>
      <div class="summary-row" style="border: 0; padding: 0;">
        <strong>الإجمالي النهائي (LYD)</strong>
        <strong class="ltr-num">${escapeHtml(formatLYD(subtotal))}</strong>
      </div>
    </div>

    ${
      !state.user
        ? `<div class="state-box">
            <strong>يلزم تسجيل الدخول لإتمام الطلب</strong>
            <p class="muted-text">سجّل دخولك أو أنشئ حساباً جديداً لمتابعة طلبك واستلام الأكواد الخاصة به.</p>
            <button type="button" class="btn btn-primary btn-sm" id="cartLoginPromptBtn">تسجيل الدخول</button>
          </div>`
        : `<form id="checkoutForm">
            <div class="field-group">
              <label for="paymentMethodSelect" class="field-label">طريقة السداد</label>
              <select id="paymentMethodSelect" class="select-field" required>
                <option value="wallet">رصيد المحفظة (المتاح: ${escapeHtml(formatLYD(state.wallet.balance))})</option>
                ${methodsOptions}
                <option value="manual_other">تحويل يدوي (إرفاق إيصال)</option>
              </select>
            </div>

            <div class="field-group" id="manualReceiptGroup">
              <label for="receiptFileInput" class="field-label">إيصال الدفع (للدفع اليدوي غير المباشر)</label>
              <input type="file" id="receiptFileInput" class="input-field" accept="image/*,application/pdf">
              <p class="muted-text">يتم إرسال الطلب بحالة (بانتظار مراجعة الدفع) حتى يتم التحقق من الإيصال وتأكيده من الإدارة.</p>
            </div>

            <div class="field-group">
              <label for="orderNoteInput" class="field-label">ملاحظة إضافية (اختياري)</label>
              <input type="text" id="orderNoteInput" class="input-field" placeholder="مثال: رقم الحساب أو ملاحظة للمراجعة">
            </div>

            <button type="submit" class="btn btn-primary" style="width: 100%;" id="submitOrderBtn">تأكيد إنشاء الطلب</button>
          </form>`
    }
  `;

  body.querySelectorAll("[data-qty-inc]").forEach((b) => {
    b.addEventListener("click", () => {
      const item = state.cart.find((i) => i.productId === b.dataset.qtyInc);
      if (item) {
        item.qty += 1;
        saveCart();
        renderCartModal();
      }
    });
  });

  body.querySelectorAll("[data-qty-dec]").forEach((b) => {
    b.addEventListener("click", () => {
      const item = state.cart.find((i) => i.productId === b.dataset.qtyDec);
      if (!item) return;
      if (item.qty <= 1) {
        state.cart = state.cart.filter((i) => i.productId !== b.dataset.qtyDec);
      } else {
        item.qty -= 1;
      }
      saveCart();
      renderCartModal();
    });
  });

  body.querySelectorAll("[data-remove-item]").forEach((b) => {
    b.addEventListener("click", () => {
      state.cart = state.cart.filter((i) => i.productId !== b.dataset.removeItem);
      saveCart();
      renderCartModal();
    });
  });

  document.getElementById("cartLoginPromptBtn")?.addEventListener("click", () => {
    closeModal("cartModal");
    renderAuthModal();
    openModal("authModal");
  });

  const methodSelect = document.getElementById("paymentMethodSelect");
  const receiptGroup = document.getElementById("manualReceiptGroup");
  const syncReceiptVisibility = () => {
    if (!methodSelect || !receiptGroup) return;
    receiptGroup.hidden = methodSelect.value === "wallet";
  };
  methodSelect?.addEventListener("change", syncReceiptVisibility);
  syncReceiptVisibility();

  document.getElementById("checkoutForm")?.addEventListener("submit", handleCreateOrder);
}

async function handleCreateOrder(e) {
  e.preventDefault();
  if (!state.firebaseReady || !state.user) {
    showToast("يلزم تسجيل الدخول أولاً.", "error");
    return;
  }

  const submitBtn = document.getElementById("submitOrderBtn");
  const methodId = document.getElementById("paymentMethodSelect")?.value || "manual_other";
  const note = document.getElementById("orderNoteInput")?.value?.trim() || "";
  const fileInput = document.getElementById("receiptFileInput");
  const file = fileInput?.files?.[0] || null;

  const totalLyd = state.cart.reduce(
    (sum, item) => sum + Number(item.priceLyd || 0) * Number(item.qty || 1),
    0
  );

  if (methodId === "wallet" && Number(state.wallet.balance || 0) < totalLyd) {
    showToast("رصيد المحفظة غير كافٍ لإتمام هذا الطلب.", "error");
    return;
  }

  if (methodId !== "wallet" && !file) {
    showToast("يرجى إرفاق إيصال الدفع اليدوي قبل إرسال الطلب.", "error");
    return;
  }

  if (submitBtn) submitBtn.disabled = true;

  try {
    let receiptUrl = "";
    let receiptPath = "";
    if (file && methodId !== "wallet") {
      const safeName = `${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
      receiptPath = `receipts/${state.user.uid}/${safeName}`;
      const storageRef = ref(state.storage, receiptPath);
      await uploadBytes(storageRef, file);
      receiptUrl = await getDownloadURL(storageRef);
    }

    const selectedMethodObj = state.paymentMethods.find((m) => m.id === methodId);
    const paymentMethodLabel =
      methodId === "wallet"
        ? "المحفظة"
        : selectedMethodObj
          ? selectedMethodObj.name
          : "تحويل يدوي";

    const orderDoc = await addDoc(collection(state.db, "orders"), {
      userId: state.user.uid,
      userEmail: state.user.email || "",
      items: state.cart.map((i) => ({
        productId: i.productId,
        name: i.name,
        priceLyd: Number(i.priceLyd),
        qty: Number(i.qty)
      })),
      totalLyd: Number(totalLyd),
      currency: "LYD",
      paymentMethod: methodId,
      paymentMethodLabel,
      paymentStatus: methodId === "wallet" ? "paid" : "pending_review",
      deliveryStatus: "pending",
      receiptUrl,
      receiptPath,
      note,
      createdAt: serverTimestamp()
    });

    if (methodId === "wallet") {
      await callWorkerEndpoint("/wallet/debit-order", {
        body: { orderId: orderDoc.id, amountLyd: Number(totalLyd) },
        auth: state.auth
      });
    }

    state.cart = [];
    saveCart();
    closeModal("cartModal");
    showToast(
      methodId === "wallet"
        ? "تم تسجيل الطلب وخصم رصيد المحفظة. بانتظار إتمام التسليم."
        : "تم إرسال الطلب. الطلب ينتظر مراجعة الدفع من الإدارة.",
      "success"
    );
    await loadUserPrivateData();
  } catch (err) {
    showToast(getFriendlyErrorMessage(err, "تعذر إرسال الطلب. تحقق من البيانات والاتصال."), "error");
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
}

function renderWalletSection() {
  const container = document.getElementById("walletSectionContainer");
  if (!container) return;

  if (!state.firebaseReady) {
    container.innerHTML = emptyBoxHtml(
      "إعدادات Firebase غير مكتملة",
      "أدخل بيانات مشروع Firebase في ملف firebase-config.js لتفعيل المحفظة."
    );
    return;
  }

  if (!state.user) {
    container.innerHTML = emptyBoxHtml(
      "سجّل الدخول لعرض المحفظة",
      "تتيح المحفظة عرض الرصيد وسجل العمليات وتقديم طلب شحن مع إرفاق الإيصال.",
      "walletLoginBtn",
      "تسجيل الدخول"
    );
    document.getElementById("walletLoginBtn")?.addEventListener("click", () => {
      renderAuthModal();
      openModal("authModal");
    });
    return;
  }

  const txHtml = state.walletTx.length
    ? `<div class="data-list">${state.walletTx
        .map((tx) => {
          const isCredit = tx.type === "credit" || tx.type === "topup";
          const typeLabel = isCredit ? "عملية إضافة رصيد" : "عملية خصم رصيد";
          const pillClass = isCredit ? "status-success" : "status-warning";
          return `<div class="data-row-card">
            <div class="data-row-head">
              <div>
                <span class="status-pill ${pillClass}">${escapeHtml(typeLabel)}</span>
                <strong class="ltr-num" style="margin-inline-start: 8px;">${escapeHtml(formatLYD(tx.amountLyd))}</strong>
              </div>
              <span class="muted-text">${escapeHtml(formatDateArabic(tx.createdAt))}</span>
            </div>
            <div class="muted-text">${escapeHtml(tx.description || "معاملة محفظة")} • الحالة: ${escapeHtml(tx.status || "مسجلة")}</div>
          </div>`;
        })
        .join("")}</div>`
    : `<p class="muted-text">لا توجد معاملات مسجلة في المحفظة حتى الآن.</p>`;

  container.innerHTML = `<div class="panel-card">
    <div class="wallet-top">
      <div>
        <div class="muted-text">الرصيد الحالي</div>
        <div class="wallet-balance ltr-num">${escapeHtml(formatLYD(state.wallet.balance))}</div>
      </div>
    </div>

    <form id="walletTopupForm" style="margin-bottom: 24px;">
      <h3 class="section-title" style="font-size: 1.05rem; margin-bottom: 12px;">طلب شحن رصيد (دفع يدوي)</h3>
      <div class="admin-form-grid admin-form-grid-2">
        <div class="field-group">
          <label for="topupAmountInput" class="field-label">المبلغ (LYD)</label>
          <input type="number" id="topupAmountInput" class="input-field" min="1" step="0.01" required placeholder="مثال: 50">
        </div>
        <div class="field-group">
          <label for="topupReceiptInput" class="field-label">إيصال التحويل</label>
          <input type="file" id="topupReceiptInput" class="input-field" accept="image/*,application/pdf" required>
        </div>
      </div>
      <div class="field-group">
        <label for="topupNoteInput" class="field-label">ملاحظة التحويل (اختياري)</label>
        <input type="text" id="topupNoteInput" class="input-field" placeholder="أي مرجع أو ملاحظة تساعد الإدارة في المراجعة">
      </div>
      <button type="submit" class="btn btn-primary" id="submitTopupBtn">إرسال طلب الشحن</button>
    </form>

    <h3 class="section-title" style="font-size: 1.05rem; margin-bottom: 12px;">سجل المعاملات</h3>
    ${txHtml}
  </div>`;

  document.getElementById("walletTopupForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = document.getElementById("submitTopupBtn");
    const amount = Number(document.getElementById("topupAmountInput")?.value || 0);
    const note = document.getElementById("topupNoteInput")?.value?.trim() || "";
    const file = document.getElementById("topupReceiptInput")?.files?.[0];

    if (amount <= 0 || !file) {
      showToast("يرجى إدخال مبلغ صحيح وإرفاق الإيصال.", "error");
      return;
    }

    if (btn) btn.disabled = true;
    try {
      const safeName = `${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
      const storagePath = `receipts/${state.user.uid}/wallet_${safeName}`;
      const storageRef = ref(state.storage, storagePath);
      await uploadBytes(storageRef, file);
      const receiptUrl = await getDownloadURL(storageRef);

      await addDoc(collection(state.db, "wallet_transactions"), {
        userId: state.user.uid,
        userEmail: state.user.email || "",
        type: "credit",
        amountLyd: amount,
        currency: "LYD",
        status: "pending_review",
        description: note || "طلب شحن محفظة يدوي",
        receiptUrl,
        receiptPath: storagePath,
        createdAt: serverTimestamp()
      });

      e.target.reset();
      showToast("تم إرسال طلب الشحن وهو بانتظار مراجعة الإدارة.", "success");
      await loadUserPrivateData();
    } catch (err) {
      showToast(getFriendlyErrorMessage(err, "تعذر إرسال طلب الشحن."), "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  });
}

function renderOrdersSection() {
  const container = document.getElementById("ordersSectionContainer");
  if (!container) return;

  if (!state.firebaseReady) {
    container.innerHTML = emptyBoxHtml(
      "إعدادات Firebase غير مكتملة",
      "أدخل بيانات مشروع Firebase لعرض الطلبات."
    );
    return;
  }

  if (!state.user) {
    container.innerHTML = emptyBoxHtml(
      "سجّل الدخول لعرض طلباتك",
      "تظهر هنا طلباتك وحالة الدفع والتسليم، وتُعرض الأكواد الرقمية لصاحب الطلب بعد التأكيد والتسليم.",
      "ordersLoginBtn",
      "تسجيل الدخول"
    );
    document.getElementById("ordersLoginBtn")?.addEventListener("click", () => {
      renderAuthModal();
      openModal("authModal");
    });
    return;
  }

  if (!state.orders.length) {
    container.innerHTML = emptyBoxHtml(
      "لا توجد طلبات حتى الآن",
      "عند إتمام أي طلب سيظهر هنا مع حالته وتفاصيله."
    );
    return;
  }

  container.innerHTML = `<div class="data-list">${state.orders
    .map((ord) => {
      const itemsText = Array.isArray(ord.items)
        ? ord.items.map((i) => `${i.name} (×${i.qty})`).join("، ")
        : "";
      const canClaimCode = ord.paymentStatus === "paid" && ord.deliveryStatus === "delivered";

      return `<div class="data-row-card">
        <div class="data-row-head">
          <div>
            <strong>طلب #${escapeHtml(ord.id.slice(0, 8))}</strong>
            <span class="muted-text" style="margin-inline-start: 8px;">${escapeHtml(formatDateArabic(ord.createdAt))}</span>
          </div>
          <strong class="ltr-num">${escapeHtml(formatLYD(ord.totalLyd))}</strong>
        </div>
        <div style="display: flex; flex-wrap: wrap; gap: 8px;">
          ${paymentStatusBadge(ord.paymentStatus)}
          ${deliveryStatusBadge(ord.deliveryStatus)}
        </div>
        <div class="muted-text">${escapeHtml(itemsText)}</div>
        <div id="codeBox_${escapeHtml(ord.id)}">
          ${
            canClaimCode
              ? `<button type="button" class="btn btn-primary btn-sm" data-reveal-code="${escapeHtml(ord.id)}">عرض الأكواد الرقمية</button>`
              : `<span class="muted-text">الأكواد الرقمية غير متاحة قبل تأكيد الدفع وإتمام التسليم.</span>`
          }
        </div>
      </div>`;
    })
    .join("")}</div>`;

  container.querySelectorAll("[data-reveal-code]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const orderId = btn.dataset.revealCode;
      btn.disabled = true;
      try {
        const res = await callWorkerEndpoint("/orders/reveal-codes", {
          body: { orderId },
          auth: state.auth
        });
        const codes = Array.isArray(res?.codes) ? res.codes : [];
        const target = document.getElementById(`codeBox_${orderId}`);
        if (target) {
          target.innerHTML = codes.length
            ? `<div class="code-box">${codes.map((c) => `<div>${escapeHtml(c)}</div>`).join("")}</div>`
            : `<span class="muted-text">لا توجد أكواد مسجلة لهذا الطلب بعد.</span>`;
        }
      } catch (err) {
        btn.disabled = false;
        showToast(getFriendlyErrorMessage(err, "تعذر جلب الأكواد الرقمية حالياً."), "error");
      }
    });
  });
}

function renderAccountSection() {
  const container = document.getElementById("accountSectionContainer");
  if (!container) return;

  if (!state.firebaseReady) {
    container.innerHTML = emptyBoxHtml(
      "إعدادات Firebase غير مكتملة",
      "أدخل بيانات مشروع Firebase في ملف firebase-config.js لتفعيل الحساب."
    );
    return;
  }

  if (!state.user) {
    container.innerHTML = `<div class="panel-card">
      <div class="account-profile-box">
        <div>
          <strong>زائر في TOKYO</strong>
          <div class="muted-text">سجّل الدخول لإدارة المحفظة ومتابعة الطلبات</div>
        </div>
        <button type="button" class="btn btn-primary btn-sm" id="openAuthFromAccountBtn">تسجيل الدخول</button>
      </div>
      <div class="account-group-list">
        <div class="account-row-item">
          <div>
            <strong>الأمان والخصوصية</strong>
            <div class="muted-text">تظهر الأكواد لصاحب الطلب بعد تأكيد الدفع والتسليم</div>
          </div>
        </div>
        <div class="account-row-item">
          <div>
            <strong>الدعم</strong>
            <div class="muted-text">تواصل مع الإدارة ووضّح رقم الطلب عند الاستفسار</div>
          </div>
        </div>
      </div>
    </div>`;

    document.getElementById("openAuthFromAccountBtn")?.addEventListener("click", () => {
      renderAuthModal();
      openModal("authModal");
    });
    return;
  }

  container.innerHTML = `<div class="panel-card">
    <div class="account-profile-box">
      <div>
        <strong>${escapeHtml(state.user.email || "حساب عميل")}</strong>
        <div class="muted-text ltr-num">الرصيد: ${escapeHtml(formatLYD(state.wallet.balance))}</div>
      </div>
      <div style="display: flex; gap: 8px; flex-wrap: wrap;">
        <a href="#wallet" class="btn btn-primary btn-sm">شحن المحفظة</a>
        <button type="button" class="btn btn-secondary btn-sm" id="logoutBtn">تسجيل الخروج</button>
      </div>
    </div>

    <div class="account-shortcuts">
      <a href="#orders" class="account-tile">
        <span class="account-tile-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/></svg>
        </span>
        <span>طلباتي</span>
      </a>
      <a href="#wallet" class="account-tile">
        <span class="account-tile-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M16 12h6"/></svg>
        </span>
        <span>المحفظة</span>
      </a>
      <button type="button" class="account-tile" id="accountOpenCartBtn">
        <span class="account-tile-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M6 6h15l-1.5 9h-12z"/><path d="M6 6 5 3H2"/></svg>
        </span>
        <span>السلة</span>
      </button>
    </div>

    <div class="account-group-list">
      <div class="account-row-item">
        <div>
          <strong>الأمان والخصوصية</strong>
          <div class="muted-text">يتم التحقق من هويتك وصلاحياتك قبل إتاحة الأكواد الخاصة بطلباتك المؤكدة فقط</div>
        </div>
      </div>
      <div class="account-row-item">
        <div>
          <strong>الدعم</strong>
          <div class="muted-text">للاستفسار عن طلب أو شحن محفظة يرجى ذكر رقم الطلب أو البريد المسجل</div>
        </div>
      </div>
    </div>
  </div>`;

  document.getElementById("accountOpenCartBtn")?.addEventListener("click", () => {
    renderCartModal();
    openModal("cartModal");
  });

  document.getElementById("logoutBtn")?.addEventListener("click", async () => {
    try {
      await signOut(state.auth);
      showToast("تم تسجيل الخروج.", "info");
    } catch (err) {
      showToast(getFriendlyErrorMessage(err, "تعذر تسجيل الخروج."), "error");
    }
  });
}

function renderAuthModal(mode = "login") {
  const body = document.getElementById("authModalBody");
  if (!body) return;

  const isSignup = mode === "signup";
  body.innerHTML = `
    <form id="authForm">
      <div class="field-group">
        <label for="authEmail" class="field-label">البريد الإلكتروني</label>
        <input type="email" id="authEmail" class="input-field" required autocomplete="email">
      </div>
      <div class="field-group">
        <label for="authPassword" class="field-label">كلمة المرور</label>
        <input type="password" id="authPassword" class="input-field" required minlength="6" autocomplete="${isSignup ? "new-password" : "current-password"}">
      </div>
      <button type="submit" class="btn btn-primary" style="width: 100%; margin-bottom: 12px;" id="authSubmitBtn">
        ${isSignup ? "إنشاء حساب" : "تسجيل الدخول"}
      </button>
      <button type="button" class="btn btn-ghost btn-sm" style="width: 100%;" id="switchAuthModeBtn">
        ${isSignup ? "لدي حساب بالفعل — تسجيل الدخول" : "مستخدم جديد — إنشاء حساب"}
      </button>
    </form>
  `;

  document.getElementById("switchAuthModeBtn")?.addEventListener("click", () => {
    renderAuthModal(isSignup ? "login" : "signup");
  });

  document.getElementById("authForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = document.getElementById("authSubmitBtn");
    const email = document.getElementById("authEmail")?.value?.trim() || "";
    const password = document.getElementById("authPassword")?.value || "";
    if (!email || !password) return;
    if (btn) btn.disabled = true;

    try {
      if (isSignup) {
        await createUserWithEmailAndPassword(state.auth, email, password);
        showToast("تم إنشاء الحساب بنجاح.", "success");
      } else {
        await signInWithEmailAndPassword(state.auth, email, password);
        showToast("تم تسجيل الدخول.", "success");
      }
      closeModal("authModal");
    } catch (err) {
      showToast(getFriendlyErrorMessage(err, "تعذر إتمام المصادقة. تحقق من البريد وكلمة المرور."), "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  });
}

async function loadCatalogData() {
  if (!state.firebaseReady) {
    state.loadingCatalog = false;
    state.catalogError = false;
    renderCategories();
    renderProducts();
    return;
  }

  state.loadingCatalog = true;
  state.catalogError = false;
  renderCategories();
  renderProducts();

  try {
    const [catSnap, prodSnap, paySnap] = await Promise.all([
      getDocs(collection(state.db, "categories")),
      getDocs(collection(state.db, "products")),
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
    state.paymentMethods = paySnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    state.loadingCatalog = false;
    state.catalogError = false;
  } catch (err) {
    console.error("[TOKYO catalog]", err);
    state.loadingCatalog = false;
    state.catalogError = true;
  }

  renderCategories();
  renderProducts();
}

async function loadUserPrivateData() {
  if (!state.firebaseReady || !state.user) {
    state.wallet = { balance: 0 };
    state.walletTx = [];
    state.orders = [];
    syncHeaderBalance();
    renderWalletSection();
    renderOrdersSection();
    renderAccountSection();
    return;
  }

  try {
    const walletRef = doc(state.db, "wallets", state.user.uid);
    const walletSnap = await getDoc(walletRef);
    state.wallet = walletSnap.exists() ? walletSnap.data() : { balance: 0 };

    const ordersQ = query(
      collection(state.db, "orders"),
      where("userId", "==", state.user.uid),
      orderBy("createdAt", "desc")
    );
    const txQ = query(
      collection(state.db, "wallet_transactions"),
      where("userId", "==", state.user.uid),
      orderBy("createdAt", "desc")
    );

    const [ordersSnap, txSnap] = await Promise.all([getDocs(ordersQ), getDocs(txQ)]);
    state.orders = ordersSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    state.walletTx = txSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (err) {
    console.error("[TOKYO private data]", err);
    showToast("تعذر تحديث بيانات المحفظة أو الطلبات حالياً.", "error");
  }

  syncHeaderBalance();
  renderWalletSection();
  renderOrdersSection();
  renderAccountSection();
}

function boot() {
  bindShellEvents();
  updateCartBadge();
  syncHeaderBalance();

  if (!hasFirebaseKeys()) {
    state.firebaseReady = false;
    state.loadingCatalog = false;
    renderCategories();
    renderProducts();
    renderWalletSection();
    renderOrdersSection();
    renderAccountSection();
    return;
  }

  const services = initFirebaseServices();
  state.firebaseReady = services.ready;
  state.auth = services.auth;
  state.db = services.db;
  state.storage = services.storage;

  loadCatalogData();

  onAuthStateChanged(state.auth, (user) => {
    state.user = user || null;
    loadUserPrivateData();
  });
}

boot();
