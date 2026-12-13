import {
  auth, db, $, $$, esc, toast, errMsg, api, money, toCents, fromCents, toMs, fdate,
  compressImage, normalizeMethods, depositFee, ORDER_STATUS, DEPOSIT_STATUS, statusTag
} from "./lib.js";
import {
  onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut,
  GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult,
  sendPasswordResetEmail, updateProfile, updatePassword
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  collection, doc, getDoc, getDocs, setDoc, query, where, limit, serverTimestamp, writeBatch
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

const ICON = {
  search: '<svg class="ic" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  menu: '<svg class="ic" viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h16"/></svg>',
  bell: '<svg class="ic" viewBox="0 0 24 24"><path d="M6 9a6 6 0 0 1 12 0c0 5 2 6.5 2 6.5H4S6 14 6 9"/><path d="M10 19a2 2 0 0 0 4 0"/></svg>',
  back: '<svg class="ic" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>',
  close: '<svg class="ic" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  eye: '<svg class="ic" viewBox="0 0 24 24"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>',
  eyeOff: '<svg class="ic" viewBox="0 0 24 24"><path d="M9.9 4.2A10.7 10.7 0 0 1 12 4c6.4 0 10 8 10 8a17.5 17.5 0 0 1-3.3 4.6"/><path d="M6.6 6.6A17.7 17.7 0 0 0 2 12s3.6 8 10 8a9.9 9.9 0 0 0 4.2-.9"/><path d="m2 2 20 20"/></svg>',
  user: '<svg class="ic" viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M5 20a7 7 0 0 1 14 0"/></svg>',
  wallet: '<svg class="ic" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M16 12h5"/></svg>',
  orders: '<svg class="ic" viewBox="0 0 24 24"><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="1"/></svg>',
  support: '<svg class="ic" viewBox="0 0 24 24"><path d="M3 14v-2a9 9 0 0 1 18 0v2"/><rect x="2" y="13" width="4" height="6" rx="2"/><rect x="18" y="13" width="4" height="6" rx="2"/></svg>',
  logout: '<svg class="ic" viewBox="0 0 24 24"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/></svg>'
};

const TOPUP_PRESETS = [2500, 5000, 10000, 20000, 50000];

const state = {
  user: null,
  me: null,
  categories: [],
  subcategories: [],
  products: [],
  banners: [],
  settings: { paymentMethods: normalizeMethods({}), whatsapp: "", telegram: "", supportText: "" },
  orders: [],
  deposits: [],
  tickets: [],
  search: "",
  orderFilter: "all",
  hideBalance: localStorage.getItem("tokyo_hide_balance") === "1",
  topup: 10000,
  authMode: "login",
  pendingProfile: null
};

const cssUrl = (url) => String(url).replace(/['"()\\\s]/g, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`);
const initial = (name) => String(name || "?").trim().charAt(0).toUpperCase();
const activeMethods = () => state.settings.paymentMethods.filter((m) => m.active);
const balance = () => Math.max(0, Number(state.me?.walletBalance) || 0);

// ---------- البيانات ----------

async function loadCatalog() {
  const all = async (name, max) => {
    try {
      const snap = await getDocs(query(collection(db, name), limit(max)));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    } catch (err) {
      console.warn(name, err.code);
      return [];
    }
  };
  const byOrder = (a, b) => (a.sort ?? a.order ?? 999) - (b.sort ?? b.order ?? 999);
  const visible = (x) => x.published !== false;

  const [cats, subs, prods, banners, settingsSnap] = await Promise.all([
    all("categories", 100),
    all("subcategories", 200),
    all("products", 300),
    all("banners", 30),
    getDoc(doc(db, "settings", "public")).catch(() => null)
  ]);

  state.categories = cats.filter(visible).sort(byOrder);
  state.subcategories = subs.filter(visible).sort(byOrder);
  state.banners = banners.filter(visible).sort(byOrder).map((b) => ({ ...b, img: b.image || b.imageUrl || "" }));
  state.products = prods
    .filter((p) => visible(p) && p.available !== false)
    .sort(byOrder)
    .map((p) => ({
      ...p,
      img: p.image || p.imageUrl || "",
      catId: p.catId || p.categoryId || "",
      subId: p.subId || p.subcategoryId || "",
      needsInput: Boolean(p.needsInput ?? p.requirements),
      inputLabel: p.inputLabel || p.requirements || "ID الحساب"
    }));

  const s = settingsSnap?.exists() ? settingsSnap.data() : {};
  state.settings = {
    paymentMethods: normalizeMethods(s),
    whatsapp: s.whatsapp || s.support?.whatsapp || "",
    telegram: s.telegram || s.support?.telegram || "",
    supportText: s.supportText || ""
  };
}

async function loadAccount(user) {
  const ref = doc(db, "users", user.uid);
  const snap = await getDoc(ref);
  const fallbackName = (user.displayName || (user.email || "").split("@")[0] || "مستخدم").trim();

  if (!snap.exists()) {
    const profile = {
      uid: user.uid,
      short: user.uid.slice(0, 6).toUpperCase(),
      name: state.pendingProfile?.name || fallbackName,
      phone: state.pendingProfile?.phone || "",
      email: user.email || "",
      role: "user",
      walletBalance: 0,
      createdAt: serverTimestamp()
    };
    await setDoc(ref, profile);
    state.me = profile;
  } else {
    const d = snap.data();
    if (state.pendingProfile) {
      await setDoc(ref, { name: state.pendingProfile.name || d.name || "", phone: state.pendingProfile.phone || d.phone || "" }, { merge: true });
      Object.assign(d, state.pendingProfile);
    }
    const legacy = Object.values(d.wallets || {}).reduce((sum, v) => sum + (Number(v) || 0), 0);
    state.me = {
      short: d.short || user.uid.slice(0, 6).toUpperCase(),
      name: d.name || fallbackName,
      phone: d.phone || "",
      email: d.email || user.email || "",
      walletBalance: d.walletBalance ?? d.balance ?? legacy
    };
  }
  state.pendingProfile = null;

  const mine = async (name) => {
    try {
      const snap = await getDocs(query(collection(db, name), where("userId", "==", user.uid), limit(200)));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));
    } catch (err) {
      console.warn(name, err.code);
      return [];
    }
  };
  [state.orders, state.deposits, state.tickets] = await Promise.all([mine("orders"), mine("deposits"), mine("tickets")]);
}

// الإيداع والتذكرة: مرة كل 5 دقايق لكل عميل (القواعد في firestore.rules هي اللي تفرض الحد)
const WAIT_MS = 5 * 60 * 1000;

async function waitLeft(field) {
  const snap = await getDoc(doc(db, "rateLimits", state.user.uid)).catch(() => null);
  const last = toMs(snap?.data()?.[field]);
  return last ? Math.max(0, last + WAIT_MS - Date.now()) : 0;
}

const waitText = (ms) => {
  const m = Math.max(1, Math.ceil(ms / 60000));
  return `استنى ${m === 1 ? "دقيقة" : `${m} دقايق`} قبل ما تبعت طلب جديد`;
};

async function createLimited(name, field, data) {
  const left = await waitLeft(field);
  if (left > 0) throw new Error(waitText(left));
  const ref = doc(collection(db, name));
  const batch = writeBatch(db);
  batch.set(ref, data);
  batch.set(doc(db, "rateLimits", state.user.uid), { [field]: serverTimestamp() }, { merge: true });
  try {
    await batch.commit();
  } catch (err) {
    // ساعة الجهاز ممكن تكون مش مضبوطة، فالقاعدة ترفض قبل ما نحسبها هنا
    if (err.code === "permission-denied" && (await waitLeft(field)) > 0) throw new Error(waitText(await waitLeft(field)));
    throw err;
  }
  return ref;
}

// ---------- الأسعار ----------

function packagesOf(p) {
  const options = Array.isArray(p.options) ? p.options.filter((o) => o && !o.off) : [];
  if (options.length === 1) {
    const label = String(options[0].label || "").trim();
    if (!label || label === "باقة أساسية") return [];
  }
  return options;
}

function directPrice(p) {
  const options = Array.isArray(p.options) ? p.options.filter((o) => o && !o.off) : [];
  return Number(options.length === 1 ? options[0].price : p.price) || 0;
}

function startingPrice(p) {
  const pk = packagesOf(p);
  if (!pk.length) return directPrice(p);
  const prices = pk.map((o) => Number(o.price) || 0).filter((v) => v > 0);
  return prices.length ? Math.min(...prices) : 0;
}

function subcategoriesOf(cat) {
  const fromDb = state.subcategories.filter((s) => (s.catId || s.categoryId) === cat.id);
  if (fromDb.length) return fromDb;

  const products = state.products.filter((p) => p.catId === cat.id);
  const isDirect = (p) => p.subId === "direct" || p.needsInput;
  const subs = [];
  if (!products.length || products.some(isDirect)) {
    subs.push({ id: "direct", name: "نشحنها لك", subtitle: "شحن مباشر بالمعرّف", image: cat.directImage || cat.image || cat.imageUrl || "" });
  }
  if (!products.length || products.some((p) => !isDirect(p))) {
    subs.push({ id: "codes", name: `أكواد ${cat.name}`, subtitle: "أكواد وقسائم", image: cat.codesImage || cat.image || cat.imageUrl || "" });
  }
  return subs;
}

function productsOf(catId, subId) {
  return state.products.filter((p) => {
    if (p.catId !== catId) return false;
    if (subId === "direct") return p.subId === "direct" || p.needsInput;
    if (subId === "codes") return p.subId === "codes" || (!p.needsInput && p.subId !== "direct");
    return p.subId === subId;
  });
}

// ---------- التوجيه ----------

const PRIVATE = new Set(["wallet", "orders", "account"]);

function route() {
  let hash = (location.hash || "#home").slice(1);
  try { hash = decodeURIComponent(hash); } catch { hash = "home"; }
  const [screen = "home", ...rest] = hash.split("/");
  return { screen: screen || "home", params: rest };
}

const go = (hash) => {
  if (location.hash === hash) render();
  else location.hash = hash;
};

function render() {
  clearInterval(render.bannerTimer);
  const { screen, params } = route();
  const dockKey = ["wallet", "orders", "account", "login"].includes(screen) ? (screen === "login" ? "account" : screen) : "home";
  $$("#dock button").forEach((b) => b.classList.toggle("on", b.dataset.nav === dockKey));

  const page = $("#page");
  if (PRIVATE.has(screen) && !state.user) {
    page.className = "page narrow";
    page.innerHTML = viewAuth();
    bindAuth(`#${[screen, ...params].join("/")}`);
    return;
  }

  const views = {
    home: () => viewHome(),
    cat: () => viewCategory(params[0]),
    sub: () => viewProducts(params[0], params[1]),
    wallet: () => viewWallet(),
    orders: () => viewOrders(),
    account: () => (params[0] === "info" ? viewProfile() : params[0] === "support" ? viewSupport() : viewAccount()),
    login: () => (state.user ? viewAccount() : viewAuth())
  };
  page.className = ["wallet", "orders", "account", "login"].includes(screen) ? "page narrow" : "page";
  page.innerHTML = (views[screen] || views.home)();

  if (screen === "home") bindHome();
  if (screen === "login" && !state.user) bindAuth(sessionStorage.getItem("tokyo_next") || "#home");
  if (screen === "wallet") bindWallet();
  if (screen === "account") bindAccount();
}

// ---------- الواجهات ----------

function topbar() {
  const active = state.orders.filter((o) => ["pending", "processing"].includes(o.status)).length;
  return `
    <header class="topbar">
      <button type="button" class="icon-btn" data-go="#orders" aria-label="طلباتي">
        ${ICON.bell}${active ? `<span class="count">${active}</span>` : ""}
      </button>
      <a href="#home" class="brand"><img class="mark sm" src="tokyo-mark.png" alt="">TOKYO</a>
      <button type="button" class="icon-btn" data-action="menu" aria-label="القائمة">${ICON.menu}</button>
    </header>`;
}

function backHeader(title, backTo) {
  return `
    <div class="page-title">
      <button type="button" class="icon-btn" data-go="${backTo}" aria-label="رجوع">${ICON.back}</button>
      <h1 class="center">${esc(title)}</h1>
      <span style="width:40px"></span>
    </div>`;
}

function productCard(p) {
  const price = startingPrice(p);
  return `
    <button type="button" class="tile product" data-product="${esc(p.id)}">
      ${p.img ? `<img class="tile-img" src="${esc(p.img)}" alt="" loading="lazy">` : `<div class="tile-ph">${esc(initial(p.name))}</div>`}
      <div class="tile-body">
        <b>${esc(p.name)}</b>
        <small>${esc(p.delivery || (p.needsInput ? "شحن مباشر" : "كود رقمي"))}</small>
        <span class="price">${price > 0 ? (packagesOf(p).length ? "من " : "") + money(price) : ""}</span>
      </div>
    </button>`;
}

function searchBox() {
  return `<label class="search">${ICON.search}<input id="search" type="search" placeholder="ابحث عن لعبة أو بطاقة" value="${esc(state.search)}" autocomplete="off"></label>`;
}

function viewHome() {
  const q = state.search.trim().toLowerCase();
  if (q) {
    const found = state.products.filter((p) => String(p.name || "").toLowerCase().includes(q));
    return `
      ${topbar()}${searchBox()}
      <div class="section-title"><h2>نتائج «${esc(state.search)}»</h2></div>
      ${found.length ? `<div class="grid-2">${found.map(productCard).join("")}</div>` : `<p class="empty">ما فيش منتجات بهذا الاسم</p>`}`;
  }

  const banners = state.banners.length ? `
    <div class="banners">
      <div class="banner-track" id="bannerTrack">
        ${state.banners.map((b) => `
          <div class="banner ${b.img ? "has-img" : ""}" ${b.img ? `style="background-image:url('${esc(cssUrl(b.img))}')"` : ""}>
            ${b.title ? `<h2>${esc(b.title)}</h2>` : ""}
            ${b.subtitle ? `<p>${esc(b.subtitle)}</p>` : ""}
            ${b.link ? `<button type="button" class="btn sm primary" data-link="${esc(b.link)}">${esc(b.cta || "تصفح")}</button>` : ""}
          </div>`).join("")}
      </div>
      ${state.banners.length > 1 ? `<div class="dots">${state.banners.map((_, i) => `<i class="${i ? "" : "on"}"></i>`).join("")}</div>` : ""}
    </div>` : "";

  return `
    ${topbar()}${searchBox()}${banners}
    <div class="section-title"><h2>الأقسام</h2></div>
    ${state.categories.length ? `<div class="grid-3">${state.categories.map((c) => {
      const img = c.image || c.imageUrl || "";
      return `
        <button type="button" class="tile" data-go="#cat/${encodeURIComponent(c.id)}">
          ${img ? `<img class="tile-img" src="${esc(img)}" alt="" loading="lazy">` : `<div class="tile-ph">${esc(initial(c.name))}</div>`}
          <div class="tile-body"><b>${esc(c.name)}</b></div>
        </button>`;
    }).join("")}</div>` : `<p class="empty">ما فيش أقسام حالياً</p>`}`;
}

function viewCategory(catId) {
  const cat = state.categories.find((c) => c.id === catId);
  if (!cat) return `${backHeader("غير موجود", "#home")}<p class="empty">القسم غير موجود</p>`;
  return `
    ${backHeader(cat.name, "#home")}
    <div class="grid-3">${subcategoriesOf(cat).map((s) => {
      const img = s.image || s.imageUrl || "";
      return `
        <button type="button" class="tile" data-go="#sub/${encodeURIComponent(cat.id)}/${encodeURIComponent(s.id)}">
          ${img ? `<img class="tile-img" src="${esc(img)}" alt="" loading="lazy">` : `<div class="tile-ph">${esc(initial(s.name))}</div>`}
          <div class="tile-body"><b>${esc(s.name)}</b>${s.subtitle ? `<small>${esc(s.subtitle)}</small>` : ""}</div>
        </button>`;
    }).join("")}</div>`;
}

function viewProducts(catId, subId) {
  const cat = state.categories.find((c) => c.id === catId);
  if (!cat) return `${backHeader("غير موجود", "#home")}<p class="empty">القسم غير موجود</p>`;
  const subs = subcategoriesOf(cat);
  const sub = subs.find((s) => s.id === subId);
  const list = productsOf(catId, subId);
  return `
    ${backHeader(sub?.name || cat.name, `#cat/${encodeURIComponent(catId)}`)}
    ${subs.length > 1 ? `<div class="chips">${subs.map((s) => `<button type="button" class="chip ${s.id === subId ? "on" : ""}" data-go="#sub/${encodeURIComponent(catId)}/${encodeURIComponent(s.id)}">${esc(s.name)}</button>`).join("")}</div>` : ""}
    ${list.length ? `<div class="grid-2">${list.map(productCard).join("")}</div>` : `<p class="empty">ما فيش منتجات في هذا القسم حالياً</p>`}`;
}

function viewAuth() {
  const reg = state.authMode === "register";
  return `
    <div class="auth">
      <div class="auth-head">
        <img class="mark" src="tokyo-mark.png" alt="">
        <h1>TOKYO</h1>
        <p class="muted">سجّل دخولك للشراء ومتابعة طلباتك</p>
      </div>
      <div class="card">
        <div class="tabs">
          <button type="button" data-mode="login" class="${reg ? "" : "on"}">دخول</button>
          <button type="button" data-mode="register" class="${reg ? "on" : ""}">حساب جديد</button>
        </div>
        <form id="authForm" novalidate>
          ${reg ? `
            <div class="field"><label for="aName">الاسم</label><input class="input" id="aName" maxlength="60" autocomplete="name" required></div>
            <div class="field"><label for="aPhone">رقم الهاتف</label><input class="input num" id="aPhone" type="tel" placeholder="09XXXXXXXX" maxlength="20" autocomplete="tel" style="text-align:right"></div>` : ""}
          <div class="field"><label for="aEmail">البريد الإلكتروني</label><input class="input" id="aEmail" type="email" dir="ltr" autocomplete="email" required></div>
          <div class="field"><label for="aPass">كلمة المرور</label>
            <div class="pw"><input class="input" id="aPass" type="password" minlength="6" autocomplete="${reg ? "new-password" : "current-password"}" required><button type="button" data-action="toggle-pw">إظهار</button></div>
          </div>
          <p class="error-text" id="aErr"></p>
          <button class="btn primary block" id="aSubmit" type="submit">${reg ? "إنشاء الحساب" : "دخول"}</button>
          ${reg ? "" : `<p style="text-align:center;margin-top:10px"><button type="button" class="link" data-action="reset-pw">نسيت كلمة المرور؟</button></p>`}
        </form>
        <p class="or">أو</p>
        <button type="button" class="btn block google" data-action="google">الدخول بحساب Google</button>
      </div>
    </div>`;
}

function viewWallet() {
  const custom = !TOPUP_PRESETS.includes(state.topup);
  const history = [
    ...state.deposits.map((d) => ({
      t: toMs(d.createdAt),
      title: `شحن المحفظة${d.methodName ? ` (${d.methodName})` : ""}`,
      sub: fdate(d.createdAt),
      amount: Number(d.creditedAmount ?? d.amount) || 0,
      sign: "plus",
      tag: statusTag(DEPOSIT_STATUS, d.status || "pending")
    })),
    ...state.orders.map((o) => ({
      t: toMs(o.createdAt),
      title: o.productName || "طلب",
      sub: fdate(o.createdAt),
      amount: Number(o.price ?? o.total) || 0,
      sign: o.status === "cancelled" ? "muted" : "minus",
      tag: o.status === "cancelled" ? '<span class="tag t-bad">مسترجع</span>' : ""
    }))
  ].sort((a, b) => b.t - a.t);

  return `
    ${topbar()}
    <div class="page-title"><h1>المحفظة</h1></div>
    <div class="balance">
      <div class="balance-head">
        <span>الرصيد</span>
        <button type="button" class="icon-btn" data-action="toggle-balance" aria-label="إظهار أو إخفاء الرصيد">${state.hideBalance ? ICON.eyeOff : ICON.eye}</button>
      </div>
      <div class="balance-value">${state.hideBalance ? "••••" : `<span class="num">${fromCents(balance())}</span><small>د.ل</small>`}</div>
    </div>

    <div class="section-title"><h2>شحن الرصيد</h2></div>
    <div class="amounts">
      ${TOPUP_PRESETS.map((c) => `<button type="button" class="amount ${state.topup === c ? "on" : ""}" data-amount="${c}"><span class="num">${c / 100}</span> د.ل</button>`).join("")}
      <button type="button" class="amount ${custom ? "on" : ""}" data-amount="custom">مبلغ آخر</button>
    </div>
    <div class="field ${custom ? "" : "hidden"}" id="customWrap">
      <input class="input num" id="customAmount" type="number" inputmode="decimal" min="1" step="0.01" placeholder="المبلغ بالدينار" value="${custom && state.topup ? fromCents(state.topup) : ""}" style="text-align:right">
    </div>
    <button type="button" class="btn primary block" data-action="topup">متابعة</button>

    <div class="section-title"><h2>العمليات</h2></div>
    ${history.length ? history.slice(0, 30).map((x) => `
      <div class="list-item">
        <div><b>${esc(x.title)} ${x.tag}</b><small class="num">${esc(x.sub)}</small></div>
        <span class="${x.sign === "plus" ? "plus" : x.sign === "minus" ? "minus" : "muted"} num">${x.sign === "plus" ? "+" : x.sign === "minus" ? "-" : ""}${fromCents(x.amount)}</span>
      </div>`).join("") : `<p class="empty">ما فيش عمليات بعد</p>`}`;
}

function viewOrders() {
  const filters = [["all", "الكل"], ["active", "قيد التنفيذ"], ["done", "مكتمل"], ["cancelled", "ملغي"]];
  const list = state.orders.filter((o) => {
    if (state.orderFilter === "all") return true;
    if (state.orderFilter === "active") return ["pending", "processing"].includes(o.status || "pending");
    return o.status === state.orderFilter;
  });
  return `
    ${topbar()}
    <div class="page-title"><h1>طلباتي</h1></div>
    <div class="chips">${filters.map(([k, label]) => `<button type="button" class="chip ${state.orderFilter === k ? "on" : ""}" data-filter="${k}">${label}</button>`).join("")}</div>
    ${list.length ? list.map((o) => `
      <button type="button" class="list-item" data-order="${esc(o.id)}">
        <div>
          <b>${esc(o.productName || "طلب")}${o.optionLabel ? ` · ${esc(o.optionLabel)}` : ""}</b>
          <small><span class="num">#${esc(o.no || o.id.slice(0, 6))}</span> · <span class="num">${esc(fdate(o.createdAt))}</span> · ${money(o.price ?? o.total)}</small>
        </div>
        ${statusTag(ORDER_STATUS, o.status || "pending")}
      </button>`).join("") : `<p class="empty">ما فيش طلبات</p>`}`;
}

function viewAccount() {
  const m = state.me || {};
  return `
    ${topbar()}
    <div class="profile">
      <div class="avatar">${esc((m.name || "T").trim()[0].toUpperCase())}</div>
      <div><h2>${esc(m.name || "")}</h2><small class="muted" dir="ltr">${esc(m.email || "")}</small></div>
    </div>
    <button type="button" class="menu-item" data-go="#account/info">${ICON.user}<span>بياناتي</span></button>
    <button type="button" class="menu-item" data-go="#wallet">${ICON.wallet}<span>المحفظة</span></button>
    <button type="button" class="menu-item" data-go="#orders">${ICON.orders}<span>طلباتي</span></button>
    <button type="button" class="menu-item" data-go="#account/support">${ICON.support}<span>الدعم</span></button>
    <button type="button" class="menu-item danger" data-action="logout">${ICON.logout}<span>تسجيل الخروج</span></button>`;
}

function viewProfile() {
  const m = state.me || {};
  return `
    ${backHeader("بياناتي", "#account")}
    <form class="card" id="profileForm">
      <div class="field"><label for="pName">الاسم</label><input class="input" id="pName" value="${esc(m.name || "")}" maxlength="60" required></div>
      <div class="field"><label for="pPhone">رقم الهاتف</label><input class="input num" id="pPhone" type="tel" value="${esc(m.phone || "")}" maxlength="20" style="text-align:right"></div>
      <div class="field"><label>البريد الإلكتروني</label><input class="input" value="${esc(m.email || "")}" readonly dir="ltr"></div>
      <div class="field"><label for="pPass">كلمة مرور جديدة</label><input class="input" id="pPass" type="password" minlength="6" autocomplete="new-password" placeholder="اتركها فاضية لو ما تبيش تغيّرها"></div>
      <button class="btn primary block" type="submit">حفظ</button>
    </form>`;
}

function viewSupport() {
  const wa = String(state.settings.whatsapp || "").replace(/\D/g, "");
  const tg = String(state.settings.telegram || "").replace(/^@/, "").replace(/[^\w]/g, "");
  return `
    ${backHeader("الدعم", "#account")}
    ${state.settings.supportText ? `<p class="card" style="white-space:pre-line">${esc(state.settings.supportText)}</p>` : ""}
    ${wa || tg ? `<div class="card" style="display:flex;gap:8px;flex-wrap:wrap">
      ${wa ? `<a class="btn" href="https://wa.me/${wa}" target="_blank" rel="noopener">واتساب</a>` : ""}
      ${tg ? `<a class="btn" href="https://t.me/${tg}" target="_blank" rel="noopener">تيليجرام</a>` : ""}
    </div>` : ""}
    <form class="card" id="ticketForm">
      <div class="field"><label for="tKind">الموضوع</label>
        <select class="input" id="tKind">
          <option>استفسار عام</option>
          <option>مشكلة في طلب</option>
          <option>مشكلة في شحن الرصيد</option>
          <option>اقتراح</option>
        </select>
      </div>
      <div class="field"><label for="tBody">الرسالة</label><textarea class="input" id="tBody" maxlength="1500" required></textarea></div>
      <button class="btn primary block" type="submit">إرسال</button>
    </form>
    ${state.tickets.map((t) => `
      <div class="card">
        <div style="display:flex;justify-content:space-between;gap:8px"><b>${esc(t.subject || t.type || "تذكرة")}</b>
          <span class="tag ${t.status === "closed" ? "t-done" : "t-pend"}">${t.status === "closed" ? "مغلقة" : "مفتوحة"}</span></div>
        <p class="muted" style="margin-top:4px;font-size:14px">${esc(t.message || "")}</p>
        ${t.reply ? `<p class="delivery"><b>الرد:</b> ${esc(t.reply)}</p>` : ""}
      </div>`).join("")}`;
}

// ---------- ربط الأحداث ----------

function bindHome() {
  const input = $("#search");
  input?.addEventListener("input", () => {
    state.search = input.value;
    const pos = input.selectionStart;
    render();
    const next = $("#search");
    next.focus();
    next.setSelectionRange(pos, pos);
  });

  const track = $("#bannerTrack");
  if (track && track.children.length > 1) {
    let i = 0;
    render.bannerTimer = setInterval(() => {
      i = (i + 1) % track.children.length;
      track.style.transform = `translateX(${i * 100}%)`;
      $$(".dots i").forEach((d, k) => d.classList.toggle("on", k === i));
    }, 5000);
  }
}

function bindAuth(next) {
  const form = $("#authForm");
  const err = $("#aErr");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    err.textContent = "";
    const email = $("#aEmail").value.trim();
    const pass = $("#aPass").value;
    const reg = state.authMode === "register";
    if (reg && $("#aName").value.trim().length < 2) return (err.textContent = "اكتب اسمك");
    if (!email || pass.length < 6) return (err.textContent = "اكتب الإيميل وكلمة مرور من 6 أحرف أو أكثر");

    const btn = $("#aSubmit");
    btn.disabled = true;
    try {
      if (reg) {
        state.pendingProfile = { name: $("#aName").value.trim(), phone: $("#aPhone").value.trim() };
        const cred = await createUserWithEmailAndPassword(auth, email, pass);
        await updateProfile(cred.user, { displayName: state.pendingProfile.name });
      } else {
        await signInWithEmailAndPassword(auth, email, pass);
      }
    } catch (e2) {
      state.pendingProfile = null;
      err.textContent = errMsg(e2);
      btn.disabled = false;
    }
  });
  sessionStorage.setItem("tokyo_next", next);
}

function bindWallet() {
  $("#customAmount")?.addEventListener("input", (e) => { state.topup = toCents(e.target.value); });
}

function bindAccount() {
  $("#profileForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = e.submitter;
    const name = $("#pName").value.trim();
    const phone = $("#pPhone").value.trim();
    const pass = $("#pPass").value;
    if (name.length < 2) return toast("اكتب الاسم", "error");
    if (pass && pass.length < 6) return toast("كلمة المرور 6 أحرف على الأقل", "error");
    btn.disabled = true;
    try {
      await setDoc(doc(db, "users", state.user.uid), { name, phone }, { merge: true });
      if (pass) await updatePassword(state.user, pass);
      Object.assign(state.me, { name, phone });
      toast("تم الحفظ", "success");
      go("#account");
    } catch (err) {
      toast(errMsg(err), "error");
      btn.disabled = false;
    }
  });

  $("#ticketForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = e.submitter;
    const message = $("#tBody").value.trim();
    const subject = $("#tKind").value;
    if (message.length < 3) return toast("اكتب رسالتك", "error");
    btn.disabled = true;
    try {
      const ref = await createLimited("tickets", "ticketAt", {
        userId: state.user.uid,
        userName: state.me?.name || "",
        userEmail: state.me?.email || state.user.email || "",
        subject,
        message,
        status: "open",
        createdAt: serverTimestamp()
      });
      api("/tickets/notify", { id: ref.id }).catch(() => {});
      toast("تم إرسال رسالتك، بنرد عليك قريب", "success");
      await loadAccount(state.user);
      render();
    } catch (err) {
      toast(errMsg(err), "error");
      btn.disabled = false;
    }
  });
}

// ---------- النوافذ ----------

function openSheet(title, body) {
  const sheet = $("#sheet");
  sheet.innerHTML = `
    <div class="sheet-head"><h3>${esc(title)}</h3><button type="button" class="icon-btn" data-action="close" aria-label="إغلاق">${ICON.close}</button></div>
    ${body}`;
  sheet.classList.add("on");
  $("#backdrop").classList.add("on");
  sheet.scrollTop = 0;
}

function closeSheet() {
  $("#sheet").classList.remove("on");
  $("#backdrop").classList.remove("on");
}

function openMenu() {
  openSheet("القائمة", `
    <button type="button" class="menu-item" data-go="#home">الرئيسية</button>
    <button type="button" class="menu-item" data-go="#wallet">المحفظة</button>
    <button type="button" class="menu-item" data-go="#orders">طلباتي</button>
    <button type="button" class="menu-item" data-go="#account/support">الدعم</button>`);
}

function openProduct(id) {
  const p = state.products.find((x) => x.id === id);
  if (!p) return;
  const packages = packagesOf(p);
  let chosen = packages.length ? -1 : null;
  const priceNow = () => (chosen === null ? directPrice(p) : chosen >= 0 ? Number(packages[chosen].price) || 0 : 0);

  openSheet(p.name, `
    ${p.img ? `<img src="${esc(p.img)}" alt="" style="width:96px;border-radius:8px;margin-bottom:10px">` : ""}
    ${p.description ? `<p class="muted" style="font-size:14px;margin-bottom:10px;white-space:pre-line">${esc(p.description)}</p>` : ""}
    ${packages.length ? `<div class="packages">${packages.map((o, i) => `
      <button type="button" class="package" data-package="${i}"><b>${esc(o.label || "باقة")}</b><small>${money(o.price)}</small></button>`).join("")}</div>` : ""}
    ${p.needsInput ? `<div class="field"><label for="orderInput">${esc(p.inputLabel)}</label><input class="input" id="orderInput" maxlength="120" dir="auto"></div>` : ""}
    <div class="line"><span>السعر</span><b id="orderPrice">${priceNow() > 0 ? money(priceNow()) : "اختر باقة"}</b></div>
    ${state.user ? `<div class="line"><span>رصيدك</span><b>${money(balance())}</b></div>` : ""}
    <button type="button" class="btn primary block" id="buyBtn" style="margin-top:14px">${state.user ? "شراء" : "سجّل دخولك للشراء"}</button>`);

  $$("#sheet [data-package]").forEach((b) => b.addEventListener("click", () => {
    chosen = Number(b.dataset.package);
    $$("#sheet [data-package]").forEach((x) => x.classList.toggle("on", x === b));
    $("#orderPrice").innerHTML = money(priceNow());
  }));

  $("#buyBtn").addEventListener("click", async (e) => {
    if (!state.user) {
      closeSheet();
      sessionStorage.setItem("tokyo_next", location.hash || "#home");
      return go("#login");
    }
    if (chosen === -1) return toast("اختر باقة", "error");
    const input = $("#orderInput")?.value.trim() || "";
    if (p.needsInput && !input) return toast(`اكتب ${p.inputLabel}`, "error");
    const price = priceNow();
    if (!(price > 0)) return toast("السعر غير متوفر حالياً", "error");
    if (balance() < price) {
      closeSheet();
      toast("رصيدك ما يكفيش، اشحن المحفظة أولاً", "error");
      return go("#wallet");
    }

    e.target.disabled = true;
    try {
      const res = await api("/orders", { productId: p.id, optionIndex: chosen === null ? undefined : chosen, input });
      state.me.walletBalance = res.balance;
      closeSheet();
      toast("تم تسجيل طلبك", "success");
      await loadAccount(state.user);
      go("#orders");
    } catch (err) {
      toast(errMsg(err), "error");
      e.target.disabled = false;
    }
  });
}

function openTopup() {
  const amount = state.topup;
  if (!(amount >= 100)) return toast("اكتب مبلغ صحيح (1 د.ل أو أكثر)", "error");
  const methods = activeMethods();
  if (!methods.length) return toast("ما فيش طرق دفع متاحة حالياً", "error");

  openSheet("طريقة الدفع", `
    <p class="muted" style="margin-bottom:10px">المبلغ: <b>${money(amount)}</b></p>
    ${methods.map((m) => `
      <button type="button" class="method" data-method="${esc(m.id)}">
        <span style="display:flex;align-items:center;gap:10px">${m.image ? `<img src="${esc(m.image)}" alt="">` : ""}<b>${esc(m.name)}</b></span>
        <small class="muted">${m.feePercent > 0 ? `عمولة ${m.feePercent}%` : "بدون عمولة"}</small>
      </button>`).join("")}`);
}

function openDepositForm(methodId) {
  const m = activeMethods().find((x) => x.id === methodId);
  if (!m) return;
  let receipt = "";

  openSheet(`الدفع عبر ${m.name}`, `
    ${m.account || m.note ? `<div class="card">
      ${m.account ? `<small class="muted">حوّل على</small><div><b class="num" style="font-size:17px">${esc(m.account)}</b></div>` : ""}
      ${m.note ? `<p class="muted" style="font-size:13px;margin-top:6px;white-space:pre-line">${esc(m.note)}</p>` : ""}
    </div>` : ""}
    <form id="depositForm">
      <div class="field"><label for="dAmount">المبلغ المحوّل (د.ل)</label><input class="input num" id="dAmount" type="number" inputmode="decimal" step="0.01" min="1" value="${fromCents(state.topup)}" style="text-align:right" required></div>
      <div class="line"><span>العمولة (${m.feePercent}%)</span><b id="dFee"></b></div>
      <div class="line"><span>يضاف لمحفظتك</span><b id="dNet"></b></div>
      <div class="field" style="margin-top:12px"><label for="dRef">${esc(m.inputLabel)}</label><input class="input" id="dRef" maxlength="120" dir="auto" required></div>
      ${m.requiresReceipt ? `<div class="field"><label for="dShot">صورة الإيصال</label><input class="input" id="dShot" type="file" accept="image/*" required><div id="dPreview"></div></div>` : ""}
      <button class="btn primary block" type="submit">إرسال الطلب</button>
    </form>`);

  const amountInput = $("#dAmount");
  const update = () => {
    const amount = toCents(amountInput.value);
    const fee = depositFee(amount, m.feePercent);
    $("#dFee").innerHTML = money(fee);
    $("#dNet").innerHTML = money(Math.max(0, amount - fee));
  };
  amountInput.addEventListener("input", update);
  update();

  $("#dShot")?.addEventListener("change", async (e) => {
    try {
      receipt = await compressImage(e.target.files[0]);
      $("#dPreview").innerHTML = `<img class="receipt-preview" src="${receipt}" alt="">`;
    } catch (err) {
      receipt = "";
      toast(err.message, "error");
    }
  });

  $("#depositForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const amount = toCents(amountInput.value);
    const reference = $("#dRef").value.trim();
    if (!(amount >= 100)) return toast("اكتب مبلغ صحيح", "error");
    if (!reference) return toast(`اكتب ${m.inputLabel}`, "error");
    if (m.requiresReceipt && !receipt) return toast("أرفق صورة الإيصال", "error");

    const fee = depositFee(amount, m.feePercent);
    const btn = e.submitter;
    btn.disabled = true;
    try {
      const ref = await createLimited("deposits", "depositAt", {
        userId: state.user.uid,
        userName: state.me?.name || "",
        methodId: m.id,
        methodName: m.name,
        amount,
        feePercent: m.feePercent,
        feeAmount: fee,
        creditedAmount: amount - fee,
        reference,
        shot: receipt,
        status: "pending",
        createdAt: serverTimestamp()
      });
      api("/deposits/notify", { id: ref.id }).catch(() => {});
      closeSheet();
      toast("وصل طلبك، الرصيد يتضاف بعد المراجعة", "success");
      await loadAccount(state.user);
      render();
    } catch (err) {
      toast(errMsg(err), "error");
      btn.disabled = false;
    }
  });
}

function openOrder(id) {
  const o = state.orders.find((x) => x.id === id);
  if (!o) return;
  const delivery = o.delivery || o.deliveryText || "";
  openSheet(o.productName || "تفاصيل الطلب", `
    <div class="line"><span>رقم الطلب</span><b class="num">#${esc(o.no || o.id.slice(0, 6))}</b></div>
    <div class="line"><span>الحالة</span>${statusTag(ORDER_STATUS, o.status || "pending")}</div>
    ${o.optionLabel ? `<div class="line"><span>الباقة</span><b>${esc(o.optionLabel)}</b></div>` : ""}
    ${o.input ? `<div class="line"><span>البيانات</span><b dir="auto">${esc(o.input)}</b></div>` : ""}
    <div class="line"><span>المبلغ</span><b>${money(o.price ?? o.total)}</b></div>
    <div class="line"><span>التاريخ</span><b class="num">${esc(fdate(o.createdAt))}</b></div>
    ${delivery ? `<div class="delivery" dir="auto">${esc(delivery)}</div>` : ""}`);
}

// ---------- أحداث عامة ----------

document.addEventListener("click", async (e) => {
  const t = e.target.closest("[data-go],[data-nav],[data-product],[data-order],[data-filter],[data-amount],[data-method],[data-mode],[data-link],[data-action]");
  if (!t) return;
  const d = t.dataset;

  if (d.go) { closeSheet(); return go(d.go); }
  if (d.nav) return go(`#${d.nav}`);
  if (d.product) return openProduct(d.product);
  if (d.order) return openOrder(d.order);
  if (d.method) return openDepositForm(d.method);
  if (d.filter) { state.orderFilter = d.filter; return render(); }
  if (d.mode) { state.authMode = d.mode; return render(); }

  if (d.amount) {
    const custom = d.amount === "custom";
    state.topup = custom ? toCents($("#customAmount").value) : Number(d.amount);
    $$("[data-amount]").forEach((b) => b.classList.toggle("on", b === t));
    $("#customWrap").classList.toggle("hidden", !custom);
    if (custom) $("#customAmount").focus();
    return;
  }

  if (d.link) {
    const link = d.link;
    if (link.startsWith("#")) return go(link);
    if (/^https:\/\//.test(link)) return window.open(link, "_blank", "noopener");
    if (state.categories.some((c) => c.id === link)) return go(`#cat/${encodeURIComponent(link)}`);
    if (state.products.some((p) => p.id === link)) return openProduct(link);
    return;
  }

  switch (d.action) {
    case "close": return closeSheet();
    case "menu": return openMenu();
    case "topup": return openTopup();
    case "toggle-balance":
      state.hideBalance = !state.hideBalance;
      localStorage.setItem("tokyo_hide_balance", state.hideBalance ? "1" : "0");
      return render();
    case "toggle-pw": {
      const input = t.previousElementSibling;
      input.type = input.type === "password" ? "text" : "password";
      t.textContent = input.type === "password" ? "إظهار" : "إخفاء";
      return;
    }
    case "reset-pw": {
      const email = $("#aEmail").value.trim();
      if (!email) return ($("#aErr").textContent = "اكتب بريدك الإلكتروني أولاً");
      try {
        await sendPasswordResetEmail(auth, email);
        toast("بعتنالك رابط تغيير كلمة المرور على الإيميل", "success");
      } catch (err) {
        $("#aErr").textContent = errMsg(err);
      }
      return;
    }
    case "google": {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      try {
        await signInWithPopup(auth, provider);
      } catch (err) {
        if (["auth/popup-blocked", "auth/operation-not-supported-in-this-environment"].includes(err.code)) return signInWithRedirect(auth, provider);
        const el = $("#aErr");
        if (el) el.textContent = errMsg(err);
      }
      return;
    }
    case "logout":
      await signOut(auth);
      return go("#home");
  }
});

$("#backdrop").addEventListener("click", closeSheet);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSheet(); });
window.addEventListener("hashchange", () => { render(); window.scrollTo(0, 0); });

// ---------- التشغيل ----------

getRedirectResult(auth).catch((err) => toast(errMsg(err), "error"));

let started = false;
const catalogReady = loadCatalog();

onAuthStateChanged(auth, async (user) => {
  state.user = user;
  if (user) {
    try {
      await loadAccount(user);
    } catch (err) {
      console.error(err);
      toast(errMsg(err), "error");
    }
    const next = sessionStorage.getItem("tokyo_next");
    sessionStorage.removeItem("tokyo_next");
    if (started && next && next !== location.hash) location.hash = next;
  } else {
    state.me = null;
    state.orders = state.deposits = state.tickets = [];
  }

  await catalogReady;
  if (!started) {
    started = true;
    $("#splash").remove();
  }
  render();
});
