// لو حد حط اللوحة داخل iframe في موقع ثاني، ما نعرضوش شي
if (window.top !== window.self) {
  document.documentElement.textContent = "";
  throw new Error("framed");
}

import {
  app, auth, db, $, $$, esc, toast, errMsg, api, money, moneyText, toCents, fromCents, toMs, fdate,
  compressImage, normalizeMethods, depositFee, ORDER_STATUS, DEPOSIT_STATUS, statusTag
} from "./lib.js";
import { VAPID_KEY } from "./config.js";
import { onAuthStateChanged, signInWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  collection, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc, query, where, limit,
  onSnapshot, runTransaction, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { getMessaging, getToken, isSupported } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging.js";

const TABS = [
  ["deposits", "الإيداعات"],
  ["orders", "الطلبات"],
  ["products", "المنتجات"],
  ["categories", "الأقسام"],
  ["banners", "البنرات"],
  ["payments", "طرق الدفع"],
  ["tickets", "التذاكر"],
  ["users", "المستخدمين"],
  ["settings", "الإعدادات"]
];

const data = {
  categories: [], products: [], banners: [], orders: [], deposits: [], tickets: [], users: [],
  methods: [], settings: {}
};
const tabFromHash = () => TABS.find(([k]) => k === location.hash.slice(1))?.[0];
const ui = { tab: tabFromHash() || "deposits", depositFilter: "pending", orderFilter: "pending", ticketFilter: "open", productQuery: "", productCat: "", userQuery: "" };

const show = (id) => ["login", "denied", "panel"].forEach((s) => $(`#${s}`).classList.toggle("hidden", s !== id));
const catName = (id) => data.categories.find((c) => c.id === id)?.name || "بدون قسم";
const productCat = (p) => p.categoryId || p.catId || "";
const image = (x) => x.imageUrl || x.image || "";

// ---------- تحميل البيانات ----------

async function loadAll() {
  const all = async (name, max) => {
    try {
      const snap = await getDocs(query(collection(db, name), limit(max)));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    } catch (err) {
      console.warn(name, err.code);
      return [];
    }
  };
  const newest = (a, b) => toMs(b.createdAt) - toMs(a.createdAt);
  const byOrder = (a, b) => (a.order ?? 0) - (b.order ?? 0);

  const [categories, products, banners, orders, deposits, tickets, users, settings] = await Promise.all([
    all("categories", 200), all("products", 500), all("banners", 50), all("orders", 300),
    all("deposits", 300), all("tickets", 200), all("users", 500),
    getDoc(doc(db, "settings", "public"))
  ]);
  Object.assign(data, {
    categories: categories.sort(byOrder),
    products,
    banners: banners.sort(byOrder),
    orders: orders.sort(newest),
    deposits: deposits.sort(newest),
    tickets: tickets.sort(newest),
    users
  });
  data.settings = settings.exists() ? settings.data() : {};
  data.methods = normalizeMethods(data.settings);
}

const userName = (uid) => {
  const u = data.users.find((x) => (x.uid || x.id) === uid);
  return u ? u.name || u.email || uid : uid;
};

// ---------- الواجهات ----------

const chips = (items, current, attr) =>
  `<div class="chips">${items.map(([k, label]) => `<button type="button" class="chip ${current === k ? "on" : ""}" data-${attr}="${k}">${label}</button>`).join("")}</div>`;
// الإيصال يجي من العميل: نقبل بس صورة base64 سليمة، أي حاجة ثانية تنرمى
const safeImage = (v) => (/^data:image\/(png|jpe?g|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(String(v || "")) ? String(v) : "");
const empty = (text) => `<p class="empty">${text}</p>`;

const VIEWS = {
  deposits() {
    const list = data.deposits.filter((d) => ui.depositFilter === "all" || (d.status || "pending") === ui.depositFilter);
    return chips([["pending", "قيد المراجعة"], ["approved", "معتمد"], ["rejected", "مرفوض"], ["all", "الكل"]], ui.depositFilter, "deposit-filter") +
      (list.length ? `<div class="cards">${list.map((d) => {
        const status = d.status || "pending";
        const receipt = safeImage(d.shot);
        const method = data.methods.find((m) => m.id === d.methodId);
        return `
          <div class="item">
            <div class="item-head">
              <div class="info">
                <h3>${esc(method?.name || d.methodName || "إيداع")} · ${money(d.amount)}${method ? "" : ' <span class="tag t-bad">طريقة دفع غير معروفة</span>'}</h3>
                <p>${esc(d.userName || userName(d.userId))} · <span class="num">${fdate(d.createdAt)}</span></p>
              </div>
              ${statusTag(DEPOSIT_STATUS, status)}
            </div>
            <div class="details">
              <div class="line"><span>المبلغ المحوّل</span><b>${money(d.amount)}</b></div>
              ${d.feeAmount ? `<div class="line"><span>العمولة ${Number(d.feePercent) || 0}%</span><b>${money(d.feeAmount)}</b></div>` : ""}
              <div class="line"><span>يضاف للمحفظة</span><b>${money(creditFor(d))}</b></div>
              ${d.reference ? `<div class="line"><span>المرجع</span><b class="num">${esc(d.reference)}</b></div>` : ""}
            </div>
            ${receipt ? `<img class="receipt" src="${esc(receipt)}" alt="إيصال" data-action="zoom">` : ""}
            ${status === "pending" ? `<div class="item-actions">
              <button class="btn sm primary" data-action="deposit-approve" data-id="${esc(d.id)}">اعتماد</button>
              <button class="btn sm danger" data-action="deposit-reject" data-id="${esc(d.id)}">رفض</button>
            </div>` : ""}
          </div>`;
      }).join("")}</div>` : empty("ما فيش إيداعات"));
  },

  orders() {
    const list = data.orders.filter((o) => ui.orderFilter === "all" || (o.status || "pending") === ui.orderFilter);
    return chips([["pending", "قيد التنفيذ"], ["done", "مكتمل"], ["cancelled", "ملغي"], ["all", "الكل"]], ui.orderFilter, "order-filter") +
      (list.length ? `<div class="cards">${list.map((o) => {
        const status = o.status || "pending";
        const open = status === "pending" || status === "processing";
        return `
          <div class="item">
            <div class="item-head">
              <div class="info">
                <h3>${esc(o.productName || "طلب")}${o.optionLabel ? ` · ${esc(o.optionLabel)}` : ""}</h3>
                <p><span class="num">#${esc(o.no || o.id.slice(0, 6))}</span> · ${esc(userName(o.userId))} · <span class="num">${fdate(o.createdAt)}</span></p>
              </div>
              ${statusTag(ORDER_STATUS, status)}
            </div>
            <div class="details">
              <div class="line"><span>المبلغ</span><b>${money(o.price ?? o.total)}</b></div>
              ${o.input ? `<div class="line"><span>بيانات العميل</span><b dir="auto">${esc(o.input)}</b></div>` : ""}
              ${o.delivery ? `<div class="line"><span>التسليم</span><b dir="auto" style="white-space:pre-line">${esc(o.delivery)}</b></div>` : ""}
            </div>
            ${open ? `<div class="item-actions">
              <button class="btn sm primary" data-action="order-deliver" data-id="${esc(o.id)}">تسليم</button>
              <button class="btn sm danger" data-action="order-cancel" data-id="${esc(o.id)}">إلغاء واسترجاع المبلغ</button>
            </div>` : ""}
          </div>`;
      }).join("")}</div>` : empty("ما فيش طلبات"));
  },

  products() {
    const q = ui.productQuery.trim().toLowerCase();
    const list = data.products.filter((p) => (!ui.productCat || productCat(p) === ui.productCat) && (!q || String(p.name || "").toLowerCase().includes(q)));
    return `
      <div class="toolbar">
        <div style="display:flex;gap:6px;flex:1">
          <input class="input" id="productQuery" placeholder="بحث" value="${esc(ui.productQuery)}">
          <select class="input" id="productCat" style="max-width:180px">
            <option value="">كل الأقسام</option>
            ${data.categories.map((c) => `<option value="${esc(c.id)}" ${ui.productCat === c.id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}
          </select>
        </div>
        <button class="btn primary" data-action="product-edit">منتج جديد</button>
      </div>
      ${data.settings.pricesFixed || !data.products.length ? "" : `
        <div class="item" style="margin-bottom:12px;border-color:var(--warn)">
          <b>أسعار المنتجات القديمة تحتاج تصحيح</b>
          <p class="muted" style="font-size:13.5px">اللوحة القديمة كانت تحفظ السعر مضروب في 10 (منتج بـ 12 د.ل يطلع للعميل 120 د.ل). راجع القائمة وصحّحها بضغطة وحدة.</p>
          <div class="item-actions"><button class="btn sm primary" data-action="prices-review">مراجعة وتصحيح الأسعار</button></div>
        </div>`}
      ${list.length ? `<div class="cards">${list.map((p) => `
        <div class="item">
          <div class="item-head">
            ${image(p) ? `<img class="thumb" src="${esc(image(p))}" alt="">` : `<span class="thumb"></span>`}
            <div class="info">
              <h3>${esc(p.name)}</h3>
              <p>${esc(catName(productCat(p)))} · ${money(p.price)}${Array.isArray(p.options) && p.options.length ? ` · ${p.options.length} باقات` : ""}</p>
            </div>
            ${p.published === false ? '<span class="tag t-bad">مخفي</span>' : p.available === false ? '<span class="tag t-pend">غير متوفر</span>' : ""}
          </div>
          <div class="item-actions">
            <button class="btn sm" data-action="product-edit" data-id="${esc(p.id)}">تعديل</button>
            <button class="btn sm" data-action="product-toggle" data-id="${esc(p.id)}">${p.available === false ? "توفير" : "إيقاف مؤقت"}</button>
            <button class="btn sm danger" data-action="product-delete" data-id="${esc(p.id)}">حذف</button>
          </div>
        </div>`).join("")}</div>` : empty("ما فيش منتجات")}`;
  },

  categories() {
    return `
      <div class="toolbar"><b>الأقسام</b><button class="btn primary" data-action="category-edit">قسم جديد</button></div>
      ${data.categories.length ? `<div class="cards">${data.categories.map((c) => `
        <div class="item">
          <div class="item-head">
            ${image(c) ? `<img class="thumb" src="${esc(image(c))}" alt="">` : `<span class="thumb"></span>`}
            <div class="info">
              <h3>${esc(c.name)}</h3>
              <p>الترتيب ${esc(c.order ?? 0)} · ${data.products.filter((p) => productCat(p) === c.id).length} منتج</p>
            </div>
            ${c.published === false ? '<span class="tag t-bad">مخفي</span>' : ""}
          </div>
          <div class="item-actions">
            <button class="btn sm" data-action="category-edit" data-id="${esc(c.id)}">تعديل</button>
            <button class="btn sm danger" data-action="category-delete" data-id="${esc(c.id)}">حذف</button>
          </div>
        </div>`).join("")}</div>` : empty("ما فيش أقسام")}`;
  },

  banners() {
    return `
      <div class="toolbar"><b>البنرات</b><button class="btn primary" data-action="banner-edit">بنر جديد</button></div>
      ${data.banners.length ? `<div class="cards">${data.banners.map((b) => `
        <div class="item">
          ${image(b) ? `<img class="banner-thumb" src="${esc(image(b))}" alt="">` : ""}
          <div class="item-head">
            <div class="info">
              <h3>${esc(b.title || "بدون عنوان")}</h3>
              <p>${esc(b.subtitle || "")}${b.link ? ` · ${esc(b.link)}` : ""}</p>
            </div>
            ${b.published === false ? '<span class="tag t-bad">مخفي</span>' : ""}
          </div>
          <div class="item-actions">
            <button class="btn sm" data-action="banner-edit" data-id="${esc(b.id)}">تعديل</button>
            <button class="btn sm" data-action="banner-toggle" data-id="${esc(b.id)}">${b.published === false ? "إظهار" : "إخفاء"}</button>
            <button class="btn sm danger" data-action="banner-delete" data-id="${esc(b.id)}">حذف</button>
          </div>
        </div>`).join("")}</div>` : empty("ما فيش بنرات")}`;
  },

  payments() {
    return `
      <div class="toolbar"><b>طرق شحن المحفظة</b><button class="btn primary" data-action="method-edit">طريقة جديدة</button></div>
      <div class="cards">${data.methods.map((m, i) => `
        <div class="item">
          <div class="item-head">
            ${m.image ? `<img class="thumb" src="${esc(m.image)}" alt="">` : `<span class="thumb"></span>`}
            <div class="info">
              <h3>${esc(m.name)}</h3>
              <p class="num">${esc(m.account || "بدون رقم")}</p>
              <p>عمولة ${m.feePercent}% · ${m.requiresReceipt ? "يتطلب إيصال" : "بدون إيصال"}</p>
            </div>
            ${m.active ? "" : '<span class="tag t-bad">مقفولة</span>'}
          </div>
          <div class="item-actions">
            <button class="btn sm" data-action="method-edit" data-index="${i}">تعديل</button>
            <button class="btn sm" data-action="method-toggle" data-index="${i}">${m.active ? "إقفال" : "تفعيل"}</button>
            <button class="btn sm danger" data-action="method-delete" data-index="${i}">حذف</button>
          </div>
        </div>`).join("")}</div>`;
  },

  tickets() {
    const list = data.tickets.filter((t) => ui.ticketFilter === "all" || (t.status || "open") === ui.ticketFilter);
    return chips([["open", "مفتوحة"], ["closed", "مغلقة"], ["all", "الكل"]], ui.ticketFilter, "ticket-filter") +
      (list.length ? `<div class="cards">${list.map((t) => `
        <div class="item">
          <div class="item-head">
            <div class="info">
              <h3>${esc(t.subject || t.type || "تذكرة")}</h3>
              <p>${esc(t.userName || t.userEmail || userName(t.userId))} · <span class="num">${fdate(t.createdAt)}</span></p>
            </div>
            <span class="tag ${t.status === "closed" ? "t-done" : "t-pend"}">${t.status === "closed" ? "مغلقة" : "مفتوحة"}</span>
          </div>
          <p class="details" style="padding:8px 10px;white-space:pre-line">${esc(t.message || "")}</p>
          ${t.reply ? `<p class="muted" style="font-size:13.5px"><b>الرد:</b> ${esc(t.reply)}</p>` : ""}
          <div class="item-actions">
            <button class="btn sm primary" data-action="ticket-reply" data-id="${esc(t.id)}">${t.reply ? "تعديل الرد" : "رد"}</button>
            ${t.status !== "closed" ? `<button class="btn sm" data-action="ticket-close" data-id="${esc(t.id)}">إغلاق</button>` : ""}
          </div>
        </div>`).join("")}</div>` : empty("ما فيش تذاكر"));
  },

  users() {
    const q = ui.userQuery.trim().toLowerCase();
    const list = data.users.filter((u) => !q || [u.name, u.email, u.phone, u.id].some((x) => String(x || "").toLowerCase().includes(q)));
    return `
      <div class="toolbar"><input class="input" id="userQuery" placeholder="بحث بالاسم أو الإيميل أو الرقم" value="${esc(ui.userQuery)}"><span class="muted">${list.length} مستخدم</span></div>
      ${list.length ? `<div class="cards">${list.map((u) => `
        <div class="item">
          <div class="item-head">
            <div class="info">
              <h3>${esc(u.name || "بدون اسم")}</h3>
              <p dir="ltr" style="text-align:right">${esc(u.email || "")}${u.phone ? ` · ${esc(u.phone)}` : ""}</p>
              <p>الرصيد: <b>${money(u.walletBalance ?? u.balance ?? 0)}</b></p>
            </div>
            ${u.role === "admin" ? '<span class="tag t-proc">admin</span>' : ""}
          </div>
          <div class="item-actions">
            <button class="btn sm" data-action="user-balance" data-id="${esc(u.id)}">تعديل الرصيد</button>
            ${u.id !== auth.currentUser?.uid ? `<button class="btn sm" data-action="user-role" data-id="${esc(u.id)}">${u.role === "admin" ? "إزالة صلاحية الإدارة" : "جعله admin"}</button>` : ""}
          </div>
        </div>`).join("")}</div>` : empty("ما فيش مستخدمين")}`;
  },

  settings() {
    const s = data.settings;
    return `
      <form class="item" id="settingsForm" style="max-width:620px">
        <div class="row-2">
          <div class="field"><label for="sWa">واتساب الدعم</label><input class="input num" id="sWa" value="${esc(s.whatsapp || "")}" placeholder="2189XXXXXXXX"></div>
          <div class="field"><label for="sTg">تيليجرام الدعم</label><input class="input" id="sTg" dir="ltr" value="${esc(s.telegram || "")}" placeholder="@username"></div>
        </div>
        <div class="field"><label for="sText">نص صفحة الدعم</label><textarea class="input" id="sText">${esc(s.supportText || "")}</textarea></div>
        <button class="btn primary block" type="submit">حفظ</button>
      </form>`;
  }
};

// صافي الإيداع يتحسب من عمولة طريقة الدفع الحالية، مش من الرقم اللي بعته العميل
function creditFor(dep) {
  const method = data.methods.find((m) => m.id === dep.methodId);
  const amount = Number(dep.amount) || 0;
  // طريقة دفع مش موجودة في الإعدادات: نحسب أعلى عمولة احتياطاً
  const fee = method ? method.feePercent : Math.max(0, ...data.methods.map((m) => m.feePercent));
  const fromMethod = amount - depositFee(amount, fee);
  return Math.max(0, Math.min(fromMethod, Number(dep.creditedAmount ?? amount) || 0));
}

function draw() {
  const pending = {
    deposits: data.deposits.filter((d) => (d.status || "pending") === "pending").length,
    orders: data.orders.filter((o) => ["pending", "processing"].includes(o.status || "pending")).length,
    tickets: data.tickets.filter((t) => (t.status || "open") === "open").length
  };
  $("#stats").innerHTML = `
    <div class="stat"><span>إيداعات تنتظر المراجعة</span><b class="num">${pending.deposits}</b></div>
    <div class="stat"><span>طلبات قيد التنفيذ</span><b class="num">${pending.orders}</b></div>
    <div class="stat"><span>تذاكر مفتوحة</span><b class="num">${pending.tickets}</b></div>
    <div class="stat"><span>المستخدمين</span><b class="num">${data.users.length}</b></div>`;
  $("#tabs").innerHTML = TABS.map(([k, label]) =>
    `<button type="button" class="${ui.tab === k ? "on" : ""}" data-tab="${k}">${label}${pending[k] ? `<span class="badge">${pending[k]}</span>` : ""}</button>`).join("");
  $("#main").innerHTML = VIEWS[ui.tab]();
}

async function reload() {
  await loadAll();
  draw();
}

// ---------- نوافذ التعديل ----------

function openModal(title, body) {
  $("#modal").innerHTML = `
    <div class="sheet-head"><h3>${esc(title)}</h3><button type="button" class="btn sm" data-action="close">إغلاق</button></div>
    ${body}`;
  $("#modal").classList.add("on");
  $("#backdrop").classList.add("on");
  $("#modal").scrollTop = 0;
}

function closeModal() {
  $("#modal").classList.remove("on");
  $("#backdrop").classList.remove("on");
}

// حقل صورة: رفع من الجهاز (يتصغّر ويتخزن داخل المستند) أو رابط
const imageField = (value) => `
  <div class="field">
    <label>الصورة</label>
    <input class="input" type="file" accept="image/*" data-image-file>
    <input class="input" style="margin-top:6px" dir="ltr" placeholder="أو رابط https://..." value="${value.startsWith("data:") ? "" : esc(value)}" data-image-url>
    <div data-image-preview>${value ? `<img class="preview" src="${esc(value)}" alt="">` : ""}</div>
  </div>`;

function bindImageField(initial, size) {
  let value = initial;
  const preview = $("[data-image-preview]");
  $("[data-image-file]").addEventListener("change", async (e) => {
    try {
      value = await compressImage(e.target.files[0], { ...size, background: "#0a0f1c" });
      $("[data-image-url]").value = "";
      preview.innerHTML = `<img class="preview" src="${value}" alt="">`;
    } catch (err) {
      toast(err.message, "error");
    }
  });
  $("[data-image-url]").addEventListener("input", (e) => {
    const url = e.target.value.trim();
    if (!url) return;
    value = url;
    preview.innerHTML = `<img class="preview" src="${esc(url)}" alt="">`;
  });
  return () => value;
}

function onSave(handler) {
  $("#modalForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = e.submitter;
    btn.disabled = true;
    try {
      await handler();
      closeModal();
      await reload();
      toast("تم الحفظ", "success");
    } catch (err) {
      toast(errMsg(err), "error");
      btn.disabled = false;
    }
  });
}

function editProduct(id) {
  const p = data.products.find((x) => x.id === id) || { published: true, available: true, subId: "direct", categoryId: data.categories[0]?.id || "" };
  const options = Array.isArray(p.options) ? p.options : [];
  openModal(id ? "تعديل منتج" : "منتج جديد", `
    <form id="modalForm">
      <div class="field"><label for="fName">الاسم</label><input class="input" id="fName" value="${esc(p.name || "")}" required></div>
      <div class="row-2">
        <div class="field"><label for="fPrice">السعر (د.ل)</label><input class="input num" id="fPrice" inputmode="decimal" value="${p.price ? fromCents(p.price) : ""}" placeholder="${options.length ? "حسب الباقة" : ""}"></div>
        <div class="field"><label for="fCat">القسم</label>
          <select class="input" id="fCat"><option value="">بدون قسم</option>
            ${data.categories.map((c) => `<option value="${esc(c.id)}" ${productCat(p) === c.id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}
          </select>
        </div>
      </div>
      <div class="field"><label for="fSub">نوع التسليم</label>
        <select class="input" id="fSub">
          <option value="direct" ${(p.subId || "direct") === "direct" ? "selected" : ""}>شحن مباشر بالمعرّف</option>
          <option value="codes" ${p.subId === "codes" ? "selected" : ""}>أكواد</option>
        </select>
      </div>
      <div class="field"><label for="fOptions">الباقات (سطر لكل باقة: الاسم = السعر)</label>
        <textarea class="input" id="fOptions" dir="auto" placeholder="60 شدة = 5&#10;325 شدة = 24">${esc(options.filter(Boolean).map((o) => `${o.label || ""} = ${fromCents(o.price)}${o.off ? " (موقفة)" : ""}`).join("\n"))}</textarea>
      </div>
      ${imageField(image(p))}
      <div class="field"><label for="fDesc">الوصف</label><textarea class="input" id="fDesc">${esc(p.description || "")}</textarea></div>
      <div class="row-2">
        <div class="field"><label for="fReq">البيانات المطلوبة من العميل</label><input class="input" id="fReq" value="${esc(p.requirements || p.inputLabel || "")}" placeholder="مثال: ID اللاعب"></div>
        <div class="field"><label for="fDel">مدة التسليم</label><input class="input" id="fDel" value="${esc(p.delivery || "")}" placeholder="فوري"></div>
      </div>
      <label class="check"><input type="checkbox" id="fPub" ${p.published !== false ? "checked" : ""}> ظاهر في المتجر</label>
      <label class="check"><input type="checkbox" id="fAvl" ${p.available !== false ? "checked" : ""}> متوفر للشراء</label>
      <button class="btn primary block" type="submit">حفظ</button>
    </form>`);
  const getImage = bindImageField(image(p), { maxW: 520, maxH: 680 });

  onSave(async () => {
    const name = $("#fName").value.trim();
    const price = toCents($("#fPrice").value);
    const parsed = $("#fOptions").value.split("\n").map((l) => l.trim()).filter(Boolean).map((line) => {
      const [label, value = ""] = line.split("=");
      const off = /\(موقفة\)/.test(value);
      return { label: label.trim(), price: toCents(value.replace("(موقفة)", "")), off };
    });
    if (!name) throw new Error("اكتب اسم المنتج");
    if (parsed.some((o) => !o.label || !(o.price > 0))) throw new Error("كل باقة لازم يكون فيها اسم وسعر: الاسم = السعر");
    if (!parsed.length && !(price > 0)) throw new Error("اكتب السعر أو أضف باقات");

    const cat = $("#fCat").value || null;
    const req = $("#fReq").value.trim();
    const fields = {
      name,
      price: price || 0,
      options: parsed,
      categoryId: cat,
      catId: cat,
      subId: $("#fSub").value,
      imageUrl: getImage(),
      description: $("#fDesc").value.trim(),
      requirements: req,
      inputLabel: req,
      needsInput: Boolean(req),
      delivery: $("#fDel").value.trim(),
      published: $("#fPub").checked,
      available: $("#fAvl").checked
    };
    if (id) await updateDoc(doc(db, "products", id), fields);
    else await addDoc(collection(db, "products"), { ...fields, createdAt: serverTimestamp() });
  });
}

function editCategory(id) {
  const c = data.categories.find((x) => x.id === id) || { order: data.categories.length + 1, published: true };
  openModal(id ? "تعديل قسم" : "قسم جديد", `
    <form id="modalForm">
      <div class="field"><label for="fName">الاسم</label><input class="input" id="fName" value="${esc(c.name || "")}" required></div>
      ${imageField(image(c))}
      <div class="field"><label for="fOrder">الترتيب</label><input class="input num" id="fOrder" type="number" value="${esc(c.order ?? 0)}"></div>
      <label class="check"><input type="checkbox" id="fPub" ${c.published !== false ? "checked" : ""}> ظاهر في المتجر</label>
      <button class="btn primary block" type="submit">حفظ</button>
    </form>`);
  const getImage = bindImageField(image(c), { maxW: 520, maxH: 680 });
  onSave(async () => {
    const name = $("#fName").value.trim();
    if (!name) throw new Error("اكتب اسم القسم");
    const fields = { name, imageUrl: getImage(), order: Number($("#fOrder").value) || 0, published: $("#fPub").checked };
    if (id) await updateDoc(doc(db, "categories", id), fields);
    else await addDoc(collection(db, "categories"), { ...fields, createdAt: serverTimestamp() });
  });
}

function editBanner(id) {
  const b = data.banners.find((x) => x.id === id) || { order: data.banners.length + 1, published: true };
  openModal(id ? "تعديل بنر" : "بنر جديد", `
    <form id="modalForm">
      <div class="field"><label for="fTitle">العنوان</label><input class="input" id="fTitle" value="${esc(b.title || "")}"></div>
      <div class="field"><label for="fSubtitle">نص فرعي</label><input class="input" id="fSubtitle" value="${esc(b.subtitle || "")}"></div>
      ${imageField(image(b))}
      <div class="row-2">
        <div class="field"><label for="fLink">الرابط</label><input class="input" id="fLink" dir="ltr" value="${esc(b.link || "")}" placeholder="#cat/ID أو https://"></div>
        <div class="field"><label for="fCta">نص الزر</label><input class="input" id="fCta" value="${esc(b.cta || "")}" placeholder="تصفح"></div>
      </div>
      <div class="field"><label for="fOrder">الترتيب</label><input class="input num" id="fOrder" type="number" value="${esc(b.order ?? 0)}"></div>
      <label class="check"><input type="checkbox" id="fPub" ${b.published !== false ? "checked" : ""}> ظاهر في المتجر</label>
      <button class="btn primary block" type="submit">حفظ</button>
    </form>`);
  const getImage = bindImageField(image(b), { maxW: 1000, maxH: 420 });
  onSave(async () => {
    const fields = {
      title: $("#fTitle").value.trim(),
      subtitle: $("#fSubtitle").value.trim(),
      imageUrl: getImage(),
      link: $("#fLink").value.trim(),
      cta: $("#fCta").value.trim(),
      order: Number($("#fOrder").value) || 0,
      published: $("#fPub").checked
    };
    if (!fields.title && !fields.imageUrl) throw new Error("اكتب عنوان أو أضف صورة");
    if (id) await updateDoc(doc(db, "banners", id), fields);
    else await addDoc(collection(db, "banners"), { ...fields, createdAt: serverTimestamp() });
  });
}

const saveMethods = () => setDoc(doc(db, "settings", "public"), { paymentMethods: data.methods }, { merge: true });

function editMethod(index) {
  const m = data.methods[index] || { id: `pm_${Date.now().toString(36)}`, feePercent: 0, requiresReceipt: true, active: true, inputLabel: "الرقم المحوّل منه" };
  openModal(data.methods[index] ? "تعديل طريقة دفع" : "طريقة دفع جديدة", `
    <form id="modalForm">
      <div class="field"><label for="fName">الاسم</label><input class="input" id="fName" value="${esc(m.name || "")}" placeholder="ليبيانا" required></div>
      <div class="row-2">
        <div class="field"><label for="fAcc">الرقم أو الحساب</label><input class="input num" id="fAcc" value="${esc(m.account || "")}"></div>
        <div class="field"><label for="fFee">العمولة %</label><input class="input num" id="fFee" type="number" step="0.1" min="0" max="90" value="${esc(m.feePercent)}"></div>
      </div>
      ${imageField(m.image || "")}
      <div class="field"><label for="fLabel">اسم الحقل اللي يعبيه العميل</label><input class="input" id="fLabel" value="${esc(m.inputLabel || "")}"></div>
      <div class="field"><label for="fNote">تعليمات التحويل</label><textarea class="input" id="fNote">${esc(m.note || "")}</textarea></div>
      <label class="check"><input type="checkbox" id="fRec" ${m.requiresReceipt ? "checked" : ""}> يتطلب صورة إيصال</label>
      <label class="check"><input type="checkbox" id="fAct" ${m.active ? "checked" : ""}> مفعّلة</label>
      <button class="btn primary block" type="submit">حفظ</button>
    </form>`);
  const getImage = bindImageField(m.image || "", { maxW: 240, maxH: 240 });
  onSave(async () => {
    const name = $("#fName").value.trim();
    if (!name) throw new Error("اكتب اسم الطريقة");
    const item = {
      id: m.id,
      name,
      account: $("#fAcc").value.trim(),
      feePercent: Math.max(0, Math.min(90, Number($("#fFee").value) || 0)),
      image: getImage(),
      inputLabel: $("#fLabel").value.trim() || "مرجع التحويل",
      note: $("#fNote").value.trim(),
      requiresReceipt: $("#fRec").checked,
      active: $("#fAct").checked
    };
    if (data.methods[index]) data.methods[index] = item;
    else data.methods.push(item);
    await saveMethods();
  });
}

function deliverOrder(id) {
  const o = data.orders.find((x) => x.id === id);
  openModal("تسليم الطلب", `
    <form id="modalForm">
      <p class="muted" style="margin-bottom:10px">${esc(o?.productName || "")}${o?.input ? ` · <span dir="auto">${esc(o.input)}</span>` : ""}</p>
      <div class="field"><label for="fDelivery">الكود أو ملاحظة التسليم (يظهر للعميل)</label><textarea class="input" id="fDelivery" dir="auto">${esc(o?.delivery || "")}</textarea></div>
      <button class="btn primary block" type="submit">تسليم وإكمال الطلب</button>
    </form>`);
  onSave(async () => {
    const delivery = $("#fDelivery").value.trim();
    await runTransaction(db, async (tx) => {
      const ref = doc(db, "orders", id);
      const snap = await tx.get(ref);
      if (!["pending", "processing", undefined].includes(snap.data()?.status)) throw new Error("الطلب مش قيد التنفيذ");
      tx.update(ref, { status: "done", delivery, deliveredAt: serverTimestamp() });
    });
  });
}

function replyTicket(id) {
  const t = data.tickets.find((x) => x.id === id) || {};
  openModal("الرد على التذكرة", `
    <form id="modalForm">
      <p class="details" style="padding:8px 10px;margin-bottom:10px;white-space:pre-line">${esc(t.message || "")}</p>
      <div class="field"><label for="fReply">الرد</label><textarea class="input" id="fReply">${esc(t.reply || "")}</textarea></div>
      <label class="check"><input type="checkbox" id="fClose" checked> إغلاق التذكرة</label>
      <button class="btn primary block" type="submit">إرسال</button>
    </form>`);
  onSave(() => updateDoc(doc(db, "tickets", id), { reply: $("#fReply").value.trim(), status: $("#fClose").checked ? "closed" : "open" }));
}

function editBalance(uid) {
  const u = data.users.find((x) => x.id === uid) || {};
  const current = Number(u.walletBalance ?? u.balance ?? 0);
  openModal(`رصيد ${u.name || u.email || ""}`, `
    <form id="modalForm">
      <p class="muted" style="margin-bottom:10px">الرصيد الحالي: ${money(current)}</p>
      <div class="field"><label for="fDelta">إضافة أو خصم (د.ل) — للخصم اكتب رقم بالسالب</label><input class="input num" id="fDelta" type="number" step="0.01" style="text-align:right" required></div>
      <div class="field"><label for="fNote">السبب</label><input class="input" id="fNote" placeholder="مثال: تعويض طلب"></div>
      <button class="btn primary block" type="submit">حفظ</button>
    </form>`);
  onSave(async () => {
    const raw = Number(String($("#fDelta").value).replace(",", "."));
    const delta = Math.round(raw * 100);
    if (!Number.isFinite(raw) || !delta) throw new Error("اكتب مبلغ");
    await runTransaction(db, async (tx) => {
      const ref = doc(db, "users", uid);
      const snap = await tx.get(ref);
      const d = snap.data() || {};
      const balance = Number(d.walletBalance ?? d.balance ?? 0);
      if (balance + delta < 0) throw new Error("الرصيد ما يكفيش للخصم");
      tx.update(ref, { walletBalance: balance + delta });
      tx.set(doc(collection(db, "users", uid, "balanceLog")), {
        delta, before: balance, after: balance + delta, note: $("#fNote").value.trim(), by: auth.currentUser.uid, at: serverTimestamp()
      });
    });
  });
}

// المنتجات اللي انحفظت من اللوحة القديمة: السعر مضروب في 10
function reviewPrices() {
  const fix = (v) => Math.round((Number(v) || 0) / 10);
  const rows = data.products.filter((p) => p.price > 0 || (Array.isArray(p.options) && p.options.length));
  openModal("تصحيح الأسعار القديمة", `
    <form id="modalForm">
      <p class="muted" style="font-size:13.5px;margin-bottom:10px">علّم المنتجات اللي سعرها غلط. المنتجات اللي سعرها صحيح شيل منها العلامة.</p>
      ${rows.map((p) => {
        const opts = (p.options || []).filter(Boolean);
        return `
          <label class="check" style="align-items:flex-start;padding:8px 0;border-bottom:1px solid var(--border)">
            <input type="checkbox" data-fix="${esc(p.id)}" checked>
            <span><b>${esc(p.name)}</b><br>
              ${p.price > 0 ? `<span class="muted">${money(p.price)} ← </span><b>${money(fix(p.price))}</b><br>` : ""}
              ${opts.map((o) => `<span class="muted">${esc(o.label)}: ${money(o.price)} ← </span><b>${money(fix(o.price))}</b>`).join("<br>")}
            </span>
          </label>`;
      }).join("")}
      <button class="btn primary block" type="submit" style="margin-top:12px">تصحيح المنتجات المعلّمة</button>
      <button class="btn block" type="button" data-action="prices-ok" style="margin-top:8px">كل الأسعار صحيحة، خفي التنبيه</button>
    </form>`);
  onSave(async () => {
    const ids = $$("[data-fix]").filter((c) => c.checked).map((c) => c.dataset.fix);
    for (const id of ids) {
      const p = data.products.find((x) => x.id === id);
      const fields = { price: fix(p.price) };
      if (Array.isArray(p.options)) fields.options = p.options.filter(Boolean).map((o) => ({ ...o, price: fix(o.price) }));
      await updateDoc(doc(db, "products", id), fields);
    }
    await setDoc(doc(db, "settings", "public"), { pricesFixed: true }, { merge: true });
  });
}

// ---------- العمليات المالية (كلها في معاملة وحدة) ----------

async function approveDeposit(id) {
  const local = data.deposits.find((d) => d.id === id);
  if (!local) return;
  const credit = creditFor(local);
  if (!confirm(`اعتماد الإيداع وإضافة ${moneyText(credit)} لمحفظة ${userName(local.userId)}؟`)) return;

  await runTransaction(db, async (tx) => {
    const depRef = doc(db, "deposits", id);
    const dep = await tx.get(depRef);
    if ((dep.data()?.status || "pending") !== "pending") throw new Error("الإيداع اتعالج من قبل");
    const userRef = doc(db, "users", dep.data().userId);
    const user = await tx.get(userRef);
    if (!user.exists()) throw new Error("حساب العميل غير موجود");
    const u = user.data();
    const balance = Number(u.walletBalance ?? u.balance ?? 0);
    tx.update(depRef, { status: "approved", creditedAmount: credit, reviewedBy: auth.currentUser.uid, reviewedAt: serverTimestamp() });
    tx.update(userRef, { walletBalance: balance + credit });
  });
  toast("تم اعتماد الإيداع", "success");
}

async function rejectDeposit(id) {
  const reason = prompt("سبب الرفض (اختياري):");
  if (reason === null) return;
  await runTransaction(db, async (tx) => {
    const ref = doc(db, "deposits", id);
    const dep = await tx.get(ref);
    if ((dep.data()?.status || "pending") !== "pending") throw new Error("الإيداع اتعالج من قبل");
    tx.update(ref, { status: "rejected", rejectReason: reason.trim(), reviewedBy: auth.currentUser.uid, reviewedAt: serverTimestamp() });
  });
  toast("تم رفض الإيداع", "success");
}

async function cancelOrder(id) {
  const local = data.orders.find((o) => o.id === id);
  if (!local || !confirm(`إلغاء الطلب وإرجاع ${moneyText(local.price ?? local.total)} لمحفظة العميل؟`)) return;
  await runTransaction(db, async (tx) => {
    const orderRef = doc(db, "orders", id);
    const order = await tx.get(orderRef);
    const o = order.data();
    if (!["pending", "processing", undefined].includes(o?.status)) throw new Error("الطلب مش قيد التنفيذ");
    const refund = o.payment?.method === "wallet" ? Number(o.price ?? o.total) || 0 : 0;
    if (refund) {
      const userRef = doc(db, "users", o.userId);
      const user = await tx.get(userRef);
      const u = user.data() || {};
      tx.update(userRef, { walletBalance: Number(u.walletBalance ?? u.balance ?? 0) + refund });
    }
    tx.update(orderRef, { status: "cancelled", refunded: refund, cancelledAt: serverTimestamp() });
  });
  toast("تم إلغاء الطلب وإرجاع المبلغ", "success");
}

// ---------- الإشعارات ----------

async function enablePush(interactive) {
  if (!(await isSupported()) || !("Notification" in window)) {
    if (interactive) toast("المتصفح ما يدعمش الإشعارات", "error");
    return;
  }
  if (Notification.permission === "default" && !interactive) return;
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    if (interactive) toast("الإشعارات مقفولة من إعدادات المتصفح", "error");
    return;
  }
  const registration = await navigator.serviceWorker.register("firebase-messaging-sw.js");
  const token = await getToken(getMessaging(app), { serviceWorkerRegistration: registration, ...(VAPID_KEY ? { vapidKey: VAPID_KEY } : {}) });
  await api("/push/token", { token });
  $("#pushBtn").textContent = "الإشعارات مفعّلة";
  if (interactive) toast("تم تفعيل الإشعارات على هذا الجهاز", "success");
}

function beep() {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 880;
    gain.gain.value = 0.1;
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.25);
  } catch {}
}

// تنبيه بصوت ورسالة لما يوصل إيداع أو طلب أو تذكرة واللوحة مفتوحة
const WATCH = [
  ["deposits", "pending", (d) => `إيداع جديد: ${moneyText(d.amount)} عبر ${d.methodName || ""}`],
  ["orders", "pending", (o) => `طلب جديد: ${o.productName || ""} · ${moneyText(o.price ?? o.total)}`],
  ["tickets", "open", (t) => `تذكرة دعم جديدة: ${t.subject || ""}`]
];

let stopWatchers = [];
function stopWatcher() {
  stopWatchers.forEach((stop) => stop());
  stopWatchers = [];
}

function watchNew() {
  stopWatcher();
  stopWatchers = WATCH.map(([name, status, message]) => {
    let first = true;
    return onSnapshot(query(collection(db, name), where("status", "==", status)), (snap) => {
      const added = snap.docChanges().filter((c) => c.type === "added");
      if (first) { first = false; return; }
      if (!added.length) return;
      beep();
      toast(message(added[0].doc.data()), "success");
      reload();
    }, (err) => console.warn(name, "watcher", err.code));
  });
}

// ---------- الأحداث ----------

async function run(btn, fn) {
  if (btn) btn.disabled = true;
  try {
    await fn();
  } catch (err) {
    console.error(err);
    toast(errMsg(err), "error");
  } finally {
    if (btn) btn.disabled = false;
  }
}

const ACTIONS = {
  close: () => closeModal(),
  logout: async () => { stopWatcher(); await signOut(auth); },
  refresh: () => reload(),
  push: () => enablePush(true),
  "push-test": async () => {
    const res = await api("/push/test", {});
    toast(res.sent ? `وصل الإشعار لـ ${res.sent} جهاز` : "ما فيش أجهزة مفعّل عليها الإشعارات", res.sent ? "success" : "error");
  },
  zoom: (_, t) => openModal("الإيصال", `<img src="${esc(safeImage(t.src))}" alt="" style="width:100%;border-radius:8px">`),

  "deposit-approve": async (id) => { await approveDeposit(id); await reload(); },
  "deposit-reject": async (id) => { await rejectDeposit(id); await reload(); },
  "order-deliver": (id) => deliverOrder(id),
  "order-cancel": async (id) => { await cancelOrder(id); await reload(); },

  "product-edit": (id) => editProduct(id),
  "prices-review": () => reviewPrices(),
  "prices-ok": async () => {
    await setDoc(doc(db, "settings", "public"), { pricesFixed: true }, { merge: true });
    closeModal();
    await reload();
  },
  "product-toggle": async (id) => {
    const p = data.products.find((x) => x.id === id);
    await updateDoc(doc(db, "products", id), { available: p.available === false });
    await reload();
  },
  "product-delete": async (id) => {
    if (!confirm("حذف المنتج نهائياً؟")) return;
    await deleteDoc(doc(db, "products", id));
    await reload();
  },

  "category-edit": (id) => editCategory(id),
  "category-delete": async (id) => {
    const count = data.products.filter((p) => productCat(p) === id).length;
    if (!confirm(count ? `القسم فيه ${count} منتج، المنتجات ما تنحذفش لكن تختفي من القسم. تحذف؟` : "حذف القسم؟")) return;
    await deleteDoc(doc(db, "categories", id));
    await reload();
  },

  "banner-edit": (id) => editBanner(id),
  "banner-toggle": async (id) => {
    const b = data.banners.find((x) => x.id === id);
    await updateDoc(doc(db, "banners", id), { published: b.published === false });
    await reload();
  },
  "banner-delete": async (id) => {
    if (!confirm("حذف البنر؟")) return;
    await deleteDoc(doc(db, "banners", id));
    await reload();
  },

  "method-edit": (_, t) => editMethod(t.dataset.index === undefined ? -1 : Number(t.dataset.index)),
  "method-toggle": async (_, t) => {
    const m = data.methods[Number(t.dataset.index)];
    m.active = !m.active;
    await saveMethods();
    draw();
  },
  "method-delete": async (_, t) => {
    if (!confirm("حذف طريقة الدفع؟")) return;
    data.methods.splice(Number(t.dataset.index), 1);
    await saveMethods();
    draw();
  },

  "ticket-reply": (id) => replyTicket(id),
  "ticket-close": async (id) => { await updateDoc(doc(db, "tickets", id), { status: "closed" }); await reload(); },

  "user-balance": (id) => editBalance(id),
  "user-role": async (id) => {
    const u = data.users.find((x) => x.id === id);
    const role = u.role === "admin" ? "user" : "admin";
    if (!confirm(role === "admin" ? `إعطاء ${u.name || u.email} صلاحية الإدارة الكاملة؟` : `إزالة صلاحية الإدارة من ${u.name || u.email}؟`)) return;
    await updateDoc(doc(db, "users", id), { role });
    await reload();
  }
};

document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-action],[data-tab],[data-deposit-filter],[data-order-filter],[data-ticket-filter]");
  if (!t) return;
  const d = t.dataset;
  if (d.tab) { history.replaceState(null, "", `#${d.tab}`); ui.tab = d.tab; return draw(); }
  if (d.depositFilter) { ui.depositFilter = d.depositFilter; return draw(); }
  if (d.orderFilter) { ui.orderFilter = d.orderFilter; return draw(); }
  if (d.ticketFilter) { ui.ticketFilter = d.ticketFilter; return draw(); }
  const action = ACTIONS[d.action];
  if (action) run(t, () => action(d.id, t));
});

document.addEventListener("input", (e) => {
  const keep = (key) => {
    ui[key] = e.target.value;
    const pos = e.target.selectionStart;
    draw();
    const el = $(`#${e.target.id}`);
    el.focus();
    el.setSelectionRange(pos, pos);
  };
  if (e.target.id === "productQuery") keep("productQuery");
  if (e.target.id === "userQuery") keep("userQuery");
});

document.addEventListener("change", (e) => {
  if (e.target.id === "productCat") { ui.productCat = e.target.value; draw(); }
});

document.addEventListener("submit", (e) => {
  if (e.target.id !== "settingsForm") return;
  e.preventDefault();
  run(e.submitter, async () => {
    await setDoc(doc(db, "settings", "public"), {
      whatsapp: $("#sWa").value.trim(),
      telegram: $("#sTg").value.trim(),
      supportText: $("#sText").value.trim()
    }, { merge: true });
    await reload();
    toast("تم الحفظ", "success");
  });
});

$("#backdrop").addEventListener("click", closeModal);
window.addEventListener("hashchange", () => {
  const tab = tabFromHash();
  if (tab && tab !== ui.tab && !$("#panel").classList.contains("hidden")) { ui.tab = tab; draw(); }
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });

$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("#lErr").textContent = "";
  e.submitter.disabled = true;
  try {
    await signInWithEmailAndPassword(auth, $("#lEmail").value.trim(), $("#lPass").value);
  } catch (err) {
    $("#lErr").textContent = errMsg(err);
  } finally {
    e.submitter.disabled = false;
  }
});

onAuthStateChanged(auth, async (user) => {
  stopWatcher();
  if (!user) return show("login");

  const profile = await getDoc(doc(db, "users", user.uid)).catch(() => null);
  if (profile?.data()?.role !== "admin") {
    $("#deniedReason").textContent = `الحساب ${user.email || ""} مش حساب إدارة.`;
    return show("denied");
  }

  $("#who").textContent = user.email || "";
  show("panel");
  await reload();
  watchNew();
  enablePush(false).catch((err) => console.warn("push", err));
});
