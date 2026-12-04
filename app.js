import {
  auth,
  db,
  esc,
  fmt,
  parseLyd,
  icon,
  $,
  toast,
  errMsg,
  api,
  uploadReceipt,
  authReady,
  PAY,
  FUL,
  badge,
  fdate,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  signOut,
  collection,
  doc,
  getDoc,
  setDoc,
  getDocs,
  query,
  where,
  limit,
  onSnapshot
} from "./lib.js";

let user = null, unsub = null, settings = null;
const view = () => $("#view");
const skel = (n) => `<div class="grid">${Array(n).fill('<div class="skel"></div>').join("")}</div>`;
const empty = (ic, t, extra = "") => `<div class="empty">${icon(ic)}<p>${t}</p>${extra}</div>`;
const fail = () => empty("alert", "تعذر تحميل البيانات. تأكد من الإنترنت وحاول مرة ثانية.", '<button class="btn" data-reload>إعادة المحاولة</button>');
const sorted = (a, k = "createdAt") => a.sort((x, y) => (y[k]?.seconds || 0) - (x[k]?.seconds || 0));
const need = () => {
  if (user) return false;
  sessionStorage.setItem("next", location.hash);
  location.hash = "#/login";
  return true;
};

async function ensureUserDoc(u, overrideName = "") {
  if (!u || !u.uid) return;
  const userRef = doc(db, "users", u.uid);
  const snap = await getDoc(userRef);
  if (snap.exists()) return;

  await setDoc(userRef, {
    uid: u.uid,
    email: u.email || "",
    name: overrideName || u.displayName || "",
    role: "user",
    createdAt: new Date().toISOString()
  });
}

async function getSettings() {
  if (settings) return settings;
  try {
    const s = await getDoc(doc(db, "settings", "public"));
    settings = s.exists() ? s.data() : {};
  } catch {
    settings = {};
  }
  return settings;
}

function shell() {
  $("#app").innerHTML = `
    <header class="hdr">
      <div class="container">
        <div class="hdr-in">
          <a class="logo" href="#/">TOKYO</a>
          <span class="sp"></span>
          <a class="ibtn" href="#/wallet" aria-label="المحفظة">${icon("wallet")}</a>
          <a class="ibtn" href="#/account" aria-label="حسابي">${icon("user")}</a>
        </div>
        <div class="sbar">
          <form id="sf" role="search">
            ${icon("search")}
            <input class="input" id="q" type="search" placeholder="ابحث عن لعبة أو بطاقة أو خدمة" aria-label="بحث">
          </form>
        </div>
      </div>
    </header>
    <main class="container" id="view"></main>
    <nav class="bnav" aria-label="التنقل السفلي">
      <a href="#/" data-bn="home">${icon("layers")}<span>الرئيسية</span></a>
      <a href="#/orders" data-bn="orders">${icon("package")}<span>طلباتي</span></a>
      <a href="#/wallet" data-bn="wallet">${icon("wallet")}<span>المحفظة</span></a>
      <a href="#/account" data-bn="account">${icon("user")}<span>حسابي</span></a>
    </nav>
  `;
  $("#sf").onsubmit = (e) => {
    e.preventDefault();
    const q = $("#q").value.trim();
    location.hash = q ? "#/s/" + encodeURIComponent(q) : "#/";
  };
  syncBottomNav();
}

function syncBottomNav() {
  const pg = location.hash.split("/")[1] || "";
  const cur = pg === "orders" || pg === "o" ? "orders" : pg === "wallet" ? "wallet" : pg === "account" || pg === "login" || pg === "support" ? "account" : "home";
  document.querySelectorAll(".bnav a").forEach((a) => a.classList.toggle("on", a.dataset.bn === cur));
}

async function loadCatalog() {
  const [c, sc, p] = await Promise.all([
    getDocs(query(collection(db, "categories"), where("published", "==", true), limit(80))),
    getDocs(query(collection(db, "subcategories"), where("published", "==", true), limit(150))).catch(() => ({ docs: [] })),
    getDocs(query(collection(db, "products"), where("published", "==", true), limit(300)))
  ]);
  return {
    cats: c.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.order || 0) - (b.order || 0)),
    subs: sc.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.order || 0) - (b.order || 0)),
    prods: p.docs.map((d) => ({ id: d.id, ...d.data() }))
  };
}

function getSubcategories(cat, subs, prods) {
  const fromDb = subs.filter((s) => (s.categoryId || s.catId) === cat.id);
  if (fromDb.length) {
    return fromDb.map((s) => {
      const count = prods.filter((p) => p.categoryId === cat.id && (p.subcategoryId || p.subId) === s.id).length;
      return { ...s, count };
    });
  }
  const directCount = prods.filter((p) => p.categoryId === cat.id && (p.subcategoryId === "direct" || p.needsInput)).length;
  const codesCount = prods.filter((p) => p.categoryId === cat.id && (p.subcategoryId === "codes" || (!p.subcategoryId && !p.needsInput))).length;
  return [
    {
      id: "direct",
      name: "نشحنها لك",
      subtitle: "شحن مباشر بالمعرّف",
      imageUrl: cat.directImage || cat.imageUrl || "",
      count: directCount
    },
    {
      id: "codes",
      name: `أكواد ${cat.name}`,
      subtitle: "قسائم وأكواد جاهزة",
      imageUrl: cat.codesImage || cat.imageUrl || "",
      count: codesCount
    }
  ];
}

const catCard = (c, countLabel) => `
  <a class="lp-cat" href="#/c/${c.id}">
    <div class="lp-cat-img">
      ${c.imageUrl ? `<img loading="lazy" src="${esc(c.imageUrl)}" alt="${esc(c.name)}">` : icon("layers")}
      <span class="lp-arc" aria-hidden="true"></span>
    </div>
    <div class="lp-cat-meta">
      <div class="lp-cat-title">${esc(c.name)}</div>
      <div class="lp-cat-sub">${esc(countLabel)}</div>
    </div>
  </a>
`;

const subCard = (catId, s) => `
  <a class="lp-cat" href="#/c/${catId}/${encodeURIComponent(s.id)}">
    <div class="lp-cat-img">
      ${s.imageUrl ? `<img loading="lazy" src="${esc(s.imageUrl)}" alt="${esc(s.name)}">` : icon("layers")}
      <span class="lp-arc" aria-hidden="true"></span>
    </div>
    <div class="lp-cat-meta">
      <div class="lp-cat-title">${esc(s.name)}</div>
      <div class="lp-cat-sub">${s.count ? `${s.count} منتجات` : esc(s.subtitle || "قسم فرعي")}</div>
    </div>
  </a>
`;

const prodCard = (p) => `
  <article class="lp-prod">
    <a href="#/p/${p.id}" class="lp-prod-img">
      ${p.imageUrl ? `<img loading="lazy" src="${esc(p.imageUrl)}" alt="${esc(p.name)}">` : icon("image")}
    </a>
    <div class="lp-prod-body">
      <span class="lp-badge">${p.needsInput ? "شحن مباشر" : "كود رقمي"}</span>
      <a href="#/p/${p.id}" class="lp-prod-title">${esc(p.name)}</a>
      <div class="lp-prod-price">${fmt(p.price)}</div>
      ${
        p.available
          ? `<a class="lp-buy-btn" href="#/p/${p.id}">${icon("cart")}<span>شراء</span></a>`
          : `<span class="tag t-bad">غير متوفر</span>`
      }
    </div>
  </article>
`;

async function home() {
  view().innerHTML = skel(6);
  try {
    const { cats, subs, prods } = await loadCatalog();
    if (!cats.length) {
      view().innerHTML = empty("layers", "لا توجد أقسام رئيسية منشورة حالياً.");
      return;
    }
    view().innerHTML = `
      <section class="sec">
        <div class="lp-head">
          <h2>الأقسام الرئيسية</h2>
          <span class="muted">${cats.length} أقسام</span>
        </div>
        <div class="lp-grid-3">
          ${cats.map((c) => {
            const subList = getSubcategories(c, subs, prods);
            const prodCount = prods.filter((p) => p.categoryId === c.id).length;
            const info = subList.length ? `${subList.length} أقسام فرعية` : `${prodCount} منتجات`;
            return catCard(c, info);
          }).join("")}
        </div>
      </section>
    `;
  } catch {
    view().innerHTML = fail();
  }
}

async function categoryView(catId, subId) {
  view().innerHTML = skel(6);
  try {
    const { cats, subs, prods } = await loadCatalog();
    const cat = cats.find((c) => c.id === catId);
    if (!cat) {
      view().innerHTML = empty("layers", "القسم غير موجود.", '<a class="btn" href="#/">الرئيسية</a>');
      return;
    }

    if (!subId) {
      const subList = getSubcategories(cat, subs, prods);
      view().innerHTML = `
        <section class="sec">
          <div class="lp-top-bar">
            <a class="btn btn-ghost btn-sm" href="#/">رجوع للأقسام</a>
            <span class="muted">الأقسام المتاحة</span>
          </div>
          <h2 class="lp-page-title">${esc(cat.name)}</h2>
          <div class="lp-grid-3">
            ${subList.map((s) => subCard(cat.id, s)).join("")}
          </div>
        </section>
      `;
      return;
    }

    const subList = getSubcategories(cat, subs, prods);
    const activeSub = subList.find((s) => s.id === subId);
    const list = prods.filter((p) => {
      if (p.categoryId !== cat.id) return false;
      const pSub = p.subcategoryId || p.subId || "";
      if (subId === "direct") return pSub === "direct" || Boolean(p.needsInput);
      if (subId === "codes") return pSub === "codes" || (!pSub && !p.needsInput);
      return pSub === subId;
    });

    view().innerHTML = `
      <section class="sec">
        <div class="lp-top-bar">
          <a class="btn btn-ghost btn-sm" href="#/c/${esc(cat.id)}">رجوع للأقسام الفرعية</a>
          <span class="muted">${esc(cat.name)}</span>
        </div>
        <h2 class="lp-page-title">${esc(activeSub?.name || "المنتجات المتاحة")}</h2>
        ${
          list.length
            ? `<div class="lp-grid-2">${list.map(prodCard).join("")}</div>`
            : empty("package", "لا توجد منتجات متاحة في هذا القسم الفرعي حالياً.", `<a class="btn btn-ghost" href="#/c/${esc(cat.id)}">العودة للقسم</a>`)
        }
      </section>
    `;
  } catch {
    view().innerHTML = fail();
  }
}

async function searchView(q) {
  view().innerHTML = skel(4);
  try {
    const { prods } = await loadCatalog();
    const k = (q || "").toLowerCase();
    const list = k
      ? prods.filter((p) => `${p.name || ""} ${p.description || ""}`.toLowerCase().includes(k))
      : [];
    view().innerHTML = `
      <section class="sec">
        <div class="lp-top-bar">
          <a class="btn btn-ghost btn-sm" href="#/">الرئيسية</a>
          <span class="muted">نتائج البحث</span>
        </div>
        <h2 class="lp-page-title">بحث عن «${esc(q)}»</h2>
        ${list.length ? `<div class="lp-grid-2">${list.map(prodCard).join("")}</div>` : empty("search", "ما لقينا منتجات مطابقة لبحثك.")}
      </section>
    `;
  } catch {
    view().innerHTML = fail();
  }
}

async function product(id) {
  view().innerHTML = skel(1);
  try {
    const s = await getDoc(doc(db, "products", id));
    if (!s.exists() || !s.data().published) {
      view().innerHTML = empty("package", "المنتج غير موجود.", '<a class="btn" href="#/">الرئيسية</a>');
      return;
    }
    const p = { id, ...s.data() };
    const backHref = p.categoryId
      ? (p.subcategoryId ? `#/c/${encodeURIComponent(p.categoryId)}/${encodeURIComponent(p.subcategoryId)}` : `#/c/${encodeURIComponent(p.categoryId)}`)
      : "#/";

    view().innerHTML = `
      <div class="narrow stack">
        <div class="lp-top-bar">
          <a class="btn btn-ghost btn-sm" href="${backHref}">رجوع</a>
          <span class="lp-badge">${p.needsInput ? "شحن مباشر" : "كود رقمي"}</span>
        </div>
        <div class="pd">
          <div class="pimg">${p.imageUrl ? `<img src="${esc(p.imageUrl)}" alt="${esc(p.name)}">` : icon("image")}</div>
          <div class="stack">
            <h1 style="font-size:var(--fs-xl);margin:0">${esc(p.name)}</h1>
            <div class="tot">${fmt(p.price)}</div>
            ${p.available ? '<span class="tag t-ok">' + icon("check") + "متوفر</span>" : '<span class="tag t-bad">' + icon("alert") + "غير متوفر حالياً</span>"}
            ${p.description ? `<p class="prewrap">${esc(p.description)}</p>` : ""}
            ${p.requirements ? `<div class="card"><strong>المتطلبات</strong><p class="prewrap muted">${esc(p.requirements)}</p></div>` : ""}
            ${p.delivery ? `<div class="card"><strong>التسليم</strong><p class="prewrap muted">${esc(p.delivery)}</p></div>` : ""}
            ${
              p.needsInput
                ? `<div class="field"><label for="reqInput">${esc(p.inputLabel || "المعرّف أو البيانات المطلوبة للشحن")}</label><input class="input" id="reqInput" placeholder="أدخل البيانات بدقة"></div>`
                : ""
            }
            <button class="btn" id="buyNowBtn" ${p.available ? "" : "disabled"}>${icon("cart")}شراء الآن</button>
          </div>
        </div>
      </div>
    `;

    $("#buyNowBtn")?.addEventListener("click", async (e) => {
      if (need()) return;
      const inputEl = $("#reqInput");
      const customerInput = inputEl ? inputEl.value.trim() : "";
      if (p.needsInput && !customerInput) {
        toast("يرجى إدخال البيانات المطلوبة للشحن");
        return;
      }
      sessionStorage.setItem("pending_order", JSON.stringify({
        productId: p.id,
        qty: 1,
        customerInput
      }));
      e.target.disabled = true;
      location.hash = "#/checkout";
    });
  } catch {
    view().innerHTML = fail();
  }
}

async function checkout() {
  if (need()) return;
  let pending = null;
  try {
    pending = JSON.parse(sessionStorage.getItem("pending_order") || "null");
  } catch {}
  if (!pending?.productId) {
    location.hash = "#/";
    return;
  }
  view().innerHTML = skel(1);
  try {
    const [prodSnap, walSnap] = await Promise.all([
      getDoc(doc(db, "products", pending.productId)),
      getDoc(doc(db, "wallets", user.uid))
    ]);
    if (!prodSnap.exists()) {
      location.hash = "#/";
      return;
    }
    const prod = { id: prodSnap.id, ...prodSnap.data() };
    const bal = walSnap.exists() ? walSnap.data().balance : 0;

    view().innerHTML = `
      <div class="narrow stack">
        <div class="lp-top-bar">
          <a class="btn btn-ghost btn-sm" href="#/p/${esc(prod.id)}">رجوع للمنتج</a>
          <span class="muted">إتمام الطلب</span>
        </div>
        <div class="card row">
          <div>
            <strong>${esc(prod.name)}</strong>
            ${pending.customerInput ? `<div class="muted">البيانات: ${esc(pending.customerInput)}</div>` : ""}
          </div>
          <span class="tot">${fmt(prod.price)}</span>
        </div>
        <label class="card row">
          <span><input type="radio" name="m" value="wallet" checked> الدفع من المحفظة</span>
          <span class="muted">الرصيد: ${fmt(bal)}</span>
        </label>
        <label class="card row">
          <span><input type="radio" name="m" value="manual"> تحويل يدوي مع رفع إيصال</span>
        </label>
        <button class="btn" id="go">تأكيد الطلب</button>
      </div>
    `;
    $("#go").onclick = async (e) => {
      e.target.disabled = true;
      try {
        const m = document.querySelector("input[name=m]:checked").value;
        const r = await api("/orders", {
          method: "POST",
          body: {
            method: m,
            items: [{
              productId: prod.id,
              qty: 1,
              ...(pending.customerInput ? { customerInput: pending.customerInput } : {})
            }]
          }
        });
        sessionStorage.removeItem("pending_order");
        toast("تم إنشاء الطلب بنجاح");
        location.hash = "#/o/" + r.id;
      } catch (er) {
        toast(errMsg(er));
        e.target.disabled = false;
      }
    };
  } catch {
    view().innerHTML = fail();
  }
}

function watch(refDoc, cb, err) {
  if (unsub) unsub();
  unsub = onSnapshot(refDoc, cb, err);
}

async function orderPage(id) {
  if (need()) return;
  view().innerHTML = skel(1);
  const st = await getSettings();
  watch(doc(db, "orders", id), (s) => {
    if (!s.exists() || s.data().userId !== user.uid) {
      view().innerHTML = empty("package", "الطلب غير موجود.");
      return;
    }
    const o = s.data(), pay = o.payment || {};
    const needsReceipt = pay.method === "manual" && (pay.status === "unpaid" || pay.status === "rejected");
    view().innerHTML = `
      <div class="narrow stack">
        <div class="lp-top-bar">
          <a class="btn btn-ghost btn-sm" href="#/orders">طلباتي</a>
          ${badge(PAY[pay.status] || PAY.unpaid)}
        </div>
        <div class="row"><h2>طلب ${esc(o.number)}</h2><span class="muted">${fdate(o.createdAt)}</span></div>
        <div class="card stack">
          ${(o.items || []).map((i) => `<div class="row"><span>${esc(i.name)} × ${i.qty}</span><span>${fmt(i.price * i.qty)}</span></div>`).join("")}
          <div class="row"><strong>الإجمالي</strong><span class="tot">${fmt(o.total)}</span></div>
        </div>
        <div class="card row"><span>حالة التنفيذ</span>${badge(FUL[o.fulfillment] || FUL.pending)}</div>
        ${needsReceipt ? `
          <div class="card stack">
            <strong>طريقة الدفع اليدوي</strong>
            ${st.paymentInstructions ? `<p class="prewrap">${esc(st.paymentInstructions)}</p>` : '<p class="muted">تعليمات الدفع غير متاحة حالياً. تواصل مع الدعم.</p>'}
            ${pay.status === "rejected" ? '<p class="muted">تم رفض الإيصال السابق، ارفع إيصالاً صحيحاً.</p>' : ""}
            <div class="field"><label for="rc">إيصال الدفع (صورة)</label><input class="input" id="rc" type="file" accept="image/jpeg,image/png,image/webp"></div>
            <button class="btn" id="up">${icon("upload")}إرسال الإيصال</button>
          </div>` : ""}
        ${pay.status === "paid" && o.fulfillment === "delivered" ? `<button class="btn" id="dl">عرض بيانات التسليم</button><div id="dv"></div>` : ""}
      </div>
    `;
    const up = $("#up");
    if (up) up.onclick = async () => {
      const f = $("#rc").files[0];
      if (!f) {
        toast("اختر صورة الإيصال");
        return;
      }
      up.disabled = true;
      try {
        const path = await uploadReceipt(f);
        await api("/orders/receipt", { method: "POST", body: { orderId: id, path } });
        toast("تم إرسال الإيصال للمراجعة");
      } catch (e) {
        toast(errMsg(e));
        up.disabled = false;
      }
    };
    const dl = $("#dl");
    if (dl) dl.onclick = async () => {
      try {
        const r = await api("/orders/delivery?orderId=" + encodeURIComponent(id));
        $("#dv").innerHTML = `<div class="card prewrap" style="margin-top:var(--sp-3)">${esc(r.text)}</div>`;
      } catch (e) {
        toast(errMsg(e));
      }
    };
  }, () => {
    view().innerHTML = fail();
  });
}

async function orders() {
  if (need()) return;
  view().innerHTML = skel(2);
  try {
    const s = await getDocs(query(collection(db, "orders"), where("userId", "==", user.uid), limit(100)));
    const l = sorted(s.docs.map((d) => ({ id: d.id, ...d.data() })));
    view().innerHTML = `<h2 style="margin-bottom:var(--sp-3)">طلباتي</h2>` + (l.length
      ? `<div class="stack">${l.map((o) => `<a class="card row" href="#/o/${o.id}"><span><strong>${esc(o.number)}</strong><br><span class="muted">${fdate(o.createdAt)}</span></span><span><strong class="lp-gold-text">${fmt(o.total)}</strong><br>${badge(PAY[o.payment?.status] || PAY.unpaid)}</span></a>`).join("")}</div>`
      : empty("package", "ما عندك طلبات بعد.", '<a class="btn" href="#/">تصفح الأقسام</a>'));
  } catch {
    view().innerHTML = fail();
  }
}

async function wallet() {
  if (need()) return;
  view().innerHTML = skel(1);
  const st = await getSettings();
  try {
    const [l, d] = await Promise.all([
      getDocs(query(collection(db, "ledger"), where("userId", "==", user.uid), limit(100))),
      getDocs(query(collection(db, "deposits"), where("userId", "==", user.uid), limit(50)))
    ]);
    const led = sorted(l.docs.map((x) => x.data())), dep = sorted(d.docs.map((x) => x.data()));
    view().innerHTML = `
      <div class="narrow stack">
        <h2>المحفظة</h2>
        <div class="lp-wallet-box">
          <div class="muted">الرصيد المتاح</div>
          <div class="lp-wallet-bal" id="bal">...</div>
          <div class="muted">رصيدك جاهز للشراء المباشر داخل المتجر</div>
        </div>
        <div class="card stack">
          <strong>شحن المحفظة</strong>
          ${st.paymentInstructions ? `<div class="lp-note-box prewrap">${esc(st.paymentInstructions)}</div>` : '<p class="muted">تعليمات التحويل غير متاحة حالياً، تواصل مع الدعم.</p>'}
          <div class="field"><label for="am">المبلغ (د.ل)</label><input class="input" id="am" inputmode="decimal" placeholder="مثال: 25.000"></div>
          <div class="field"><label for="rc">إيصال التحويل (صورة)</label><input class="input" id="rc" type="file" accept="image/jpeg,image/png,image/webp"></div>
          <button class="btn" id="dp">${icon("upload")}إرسال طلب الشحن</button>
        </div>
        ${dep.length ? `<div class="card stack"><strong>طلبات الشحن السابقة</strong>${dep.map((x) => `<div class="row"><span><strong>${fmt(x.amount)}</strong><br><span class="muted">${fdate(x.createdAt)}</span></span>${badge(PAY[x.status] || PAY.pending)}</div>`).join("")}</div>` : ""}
        <div class="card stack">
          <strong>سجل الحركات المالية</strong>
          ${led.length ? led.map((x) => `<div class="row"><span>${x.type === "deposit" ? "شحن رصيد" : "شراء طلب"}<br><span class="muted">${fdate(x.createdAt)}</span></span><strong class="${x.amount > 0 ? "t-ok" : "lp-gold-text"}">${x.amount > 0 ? "+" : ""}${fmt(x.amount)}</strong></div>`).join("") : '<p class="muted">لا توجد حركات مسجلة حالياً.</p>'}
        </div>
      </div>
    `;
    watch(doc(db, "wallets", user.uid), (s) => {
      const b = $("#bal");
      if (b) b.textContent = fmt(s.exists() ? s.data().balance : 0);
    });
    $("#dp").onclick = async (e) => {
      const amt = parseLyd($("#am").value), f = $("#rc").files[0];
      if (!amt || !f) {
        toast("أدخل المبلغ واختر صورة الإيصال");
        return;
      }
      e.target.disabled = true;
      try {
        const path = await uploadReceipt(f);
        await api("/wallet/deposit", { method: "POST", body: { amount: amt, path } });
        toast("تم إرسال طلب الشحن للمراجعة");
        wallet();
      } catch (er) {
        toast(errMsg(er));
        e.target.disabled = false;
      }
    };
  } catch {
    view().innerHTML = fail();
  }
}

function login() {
  if (user) {
    location.hash = "#/account";
    return;
  }
  let signup = false;
  const draw = () => {
    view().innerHTML = `
      <form class="narrow stack" id="lf" novalidate>
        <h2>${signup ? "إنشاء حساب جديد" : "تسجيل الدخول"}</h2>
        ${signup ? '<div class="field"><label for="nm">الاسم</label><input class="input" id="nm" autocomplete="name"></div>' : ""}
        <div class="field"><label for="em">الإيميل</label><input class="input" id="em" type="email" autocomplete="email" dir="ltr"></div>
        <div class="field"><label for="pw">كلمة السر</label><input class="input" id="pw" type="password" autocomplete="${signup ? "new-password" : "current-password"}" dir="ltr"></div>
        <button class="btn" type="submit">${signup ? "إنشاء الحساب" : "دخول"}</button>
        <button class="btn btn-ghost" type="button" id="sw">${signup ? "لدي حساب بالفعل" : "إنشاء حساب جديد"}</button>
      </form>
    `;
    $("#sw").onclick = () => {
      signup = !signup;
      draw();
    };
    $("#lf").onsubmit = async (e) => {
      e.preventDefault();
      const em = $("#em").value.trim(), pw = $("#pw").value;
      if (!em || !pw) {
        toast("أدخل الإيميل وكلمة السر");
        return;
      }
      try {
        if (signup) {
          const c = await createUserWithEmailAndPassword(auth, em, pw);
          const n = $("#nm")?.value.trim() || "";
          if (n) await updateProfile(c.user, { displayName: n });
          await ensureUserDoc(c.user, n);
        } else {
          const c = await signInWithEmailAndPassword(auth, em, pw);
          await ensureUserDoc(c.user);
        }
      } catch (er) {
        toast(errMsg(er));
      }
    };
  };
  draw();
}

async function account() {
  if (need()) return;
  let balText = "...";
  try {
    const w = await getDoc(doc(db, "wallets", user.uid));
    balText = fmt(w.exists() ? w.data().balance : 0);
  } catch {
    balText = "0 د.ل";
  }

  view().innerHTML = `
    <div class="narrow stack">
      <h2>حسابي</h2>
      <div class="lp-acc-card">
        <div class="lp-acc-avatar">${icon("user")}</div>
        <div style="flex:1;min-width:0">
          <strong>${esc(user.displayName || "حساب عميل")}</strong>
          <div class="muted" dir="ltr" style="text-align:start">${esc(user.email || "")}</div>
        </div>
        <div class="lp-acc-bal">
          <span class="muted">الرصيد</span>
          <strong class="lp-gold-text">${esc(balText)}</strong>
        </div>
      </div>
      <nav class="menu card" style="padding:0">
        <a href="#/orders">${icon("package")}طلباتي</a>
        <a href="#/wallet">${icon("wallet")}المحفظة وشحن الرصيد</a>
        <a href="#/support">${icon("help")}الدعم والمساعدة</a>
        <button id="so">${icon("out")}تسجيل الخروج</button>
      </nav>
    </div>
  `;
  $("#so").onclick = () => signOut(auth).then(() => {
    location.hash = "#/";
  });
}

async function support() {
  const s = await getSettings();
  view().innerHTML = `
    <div class="narrow stack">
      <div class="lp-top-bar">
        <a class="btn btn-ghost btn-sm" href="#/account">رجوع لحسابي</a>
        <span class="muted">الدعم الفني</span>
      </div>
      <h2>الدعم والمساعدة</h2>
      ${
        s.supportText
          ? `<div class="card prewrap">${esc(s.supportText)}</div>`
          : `<div class="card stack">
              <strong>تواصل مع فريق الدعم</strong>
              <p class="muted">للاستفسار عن طلب أو شحن محفظة، يرجى تجهيز رقم الطلب أو البريد الإلكتروني المسجل ليتم خدمتك بشكل أسرع.</p>
            </div>`
      }
    </div>
  `;
}

function route() {
  if (unsub) {
    unsub();
    unsub = null;
  }
  const parts = location.hash.split("/");
  const pg = parts[1] || "";
  const arg1 = parts[2] ? decodeURIComponent(parts[2]) : "";
  const arg2 = parts[3] ? decodeURIComponent(parts[3]) : "";

  window.scrollTo(0, 0);
  syncBottomNav();
  ({
    "": () => home(),
    c: () => categoryView(arg1, arg2),
    s: () => searchView(arg1),
    p: () => product(arg1),
    checkout,
    o: () => orderPage(arg1),
    orders,
    wallet,
    login,
    account,
    support
  }[pg || ""] || (() => {
    view().innerHTML = empty("alert", "الصفحة غير موجودة.", '<a class="btn" href="#/">الرئيسية</a>');
  }))();
}

document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-reload]");
  if (t) route();
});

shell();
await authReady;
user = auth.currentUser;
let first = true;

onAuthStateChanged(auth, async (u) => {
  const was = user;
  user = u;
  if (u) {
    try {
      await ensureUserDoc(u);
    } catch {}
  }
  if (u && !was) {
    try {
      await api("/me/init", { method: "POST", body: { name: u.displayName || "" } });
    } catch {}
  }
  if (!first && u && !was) {
    const n = sessionStorage.getItem("next");
    sessionStorage.removeItem("next");
    location.hash = n || "#/account";
    return;
  }
  if (!first) route();
});

if (user) {
  ensureUserDoc(user).catch(() => {});
  api("/me/init", { method: "POST", body: { name: user.displayName || "" } }).catch(() => {});
}
first = false;
window.addEventListener("hashchange", route);
route();
