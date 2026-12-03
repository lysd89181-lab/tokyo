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
  cart,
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
          <a class="ibtn" href="#/cart" aria-label="السلة">${icon("cart")}<span class="badge" id="cc" hidden></span></a>
          <a class="ibtn" href="#/account" aria-label="حسابي">${icon("user")}</a>
        </div>
        <div class="sbar">
          <form id="sf" role="search">
            ${icon("search")}
            <input class="input" id="q" type="search" placeholder="ابحث عن منتج" aria-label="بحث">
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
  cc();
  syncBottomNav();
}

function cc() {
  const n = cart.count(), b = $("#cc");
  if (b) {
    b.hidden = !n;
    b.textContent = n;
  }
}

function syncBottomNav() {
  const pg = location.hash.split("/")[1] || "";
  const cur = pg === "orders" || pg === "o" ? "orders" : pg === "wallet" ? "wallet" : pg === "account" || pg === "login" ? "account" : "home";
  document.querySelectorAll(".bnav a").forEach((a) => a.classList.toggle("on", a.dataset.bn === cur));
}

const pcard = (p) => `
  <article class="pcard">
    <a href="#/p/${p.id}">
      <div class="pimg">${p.imageUrl ? `<img loading="lazy" src="${esc(p.imageUrl)}" alt="">` : icon("image")}</div>
    </a>
    <div class="pbody">
      <a href="#/p/${p.id}"><h3>${esc(p.name)}</h3></a>
      <div class="prow">
        <span class="price">${fmt(p.price)}</span>
        ${p.available ? `<button class="btn btn-sm" data-add="${p.id}" aria-label="أضف ${esc(p.name)} للسلة">${icon("plus")}</button>` : '<span class="tag">غير متوفر</span>'}
      </div>
    </div>
  </article>
`;

async function loadCatalog() {
  const [c, p] = await Promise.all([
    getDocs(query(collection(db, "categories"), where("published", "==", true), limit(50))),
    getDocs(query(collection(db, "products"), where("published", "==", true), limit(200)))
  ]);
  return {
    cats: c.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.order || 0) - (b.order || 0)),
    prods: p.docs.map((d) => ({ id: d.id, ...d.data() }))
  };
}

async function home(catId, q) {
  view().innerHTML = skel(6);
  try {
    const { cats, prods } = await loadCatalog();
    let list = prods;
    if (catId) list = list.filter((p) => p.categoryId === catId);
    if (q) {
      const k = q.toLowerCase();
      list = list.filter((p) => (p.name + " " + (p.description || "")).toLowerCase().includes(k));
    }
    const chips = cats.length
      ? `<div class="sec"><div class="chips"><a class="chip ${!catId ? "on" : ""}" href="#/">الكل</a>${cats.map((c) => `<a class="chip ${c.id === catId ? "on" : ""}" href="#/c/${c.id}">${esc(c.name)}</a>`).join("")}</div></div>`
      : "";
    const hero = !catId && !q
      ? `<section class="hero"><h1>شحن الألعاب والبطاقات الرقمية</h1><p>اشتر بالدينار الليبي واستلم طلبك بسهولة.</p></section>`
      : "";
    const title = q ? `نتائج البحث عن «${esc(q)}»` : catId ? esc(cats.find((c) => c.id === catId)?.name || "المنتجات") : "المنتجات";
    view().innerHTML = hero + chips + `<section class="sec"><h2>${title}</h2>${list.length ? `<div class="grid">${list.map(pcard).join("")}</div>` : empty("package", q ? "ما لقينا منتجات مطابقة لبحثك." : "لا توجد منتجات منشورة حالياً.")}</section>`;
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
    view().innerHTML = `
      <div class="pd">
        <div class="pimg">${p.imageUrl ? `<img src="${esc(p.imageUrl)}" alt="${esc(p.name)}">` : icon("image")}</div>
        <div class="stack">
          <h1 style="font-size:var(--fs-xl)">${esc(p.name)}</h1>
          <div class="tot">${fmt(p.price)}</div>
          ${p.available ? '<span class="tag t-ok">' + icon("check") + "متوفر</span>" : '<span class="tag t-bad">' + icon("alert") + "غير متوفر حالياً</span>"}
          ${p.description ? `<p class="prewrap">${esc(p.description)}</p>` : ""}
          ${p.requirements ? `<div class="card"><strong>المتطلبات</strong><p class="prewrap muted">${esc(p.requirements)}</p></div>` : ""}
          ${p.delivery ? `<div class="card"><strong>التسليم</strong><p class="prewrap muted">${esc(p.delivery)}</p></div>` : ""}
          <button class="btn" data-add="${p.id}" ${p.available ? "" : "disabled"}>${icon("cart")}أضف للسلة</button>
        </div>
      </div>
    `;
  } catch {
    view().innerHTML = fail();
  }
}

async function cartPage() {
  const c = cart.get(), ids = Object.keys(c);
  if (!ids.length) {
    view().innerHTML = empty("cart", "السلة فاضية.", '<a class="btn" href="#/">تصفح المنتجات</a>');
    return;
  }
  view().innerHTML = skel(2);
  try {
    const ps = await Promise.all(ids.map(async (id) => {
      const s = await getDoc(doc(db, "products", id));
      return s.exists() && s.data().published ? { id, ...s.data() } : { id, gone: true };
    }));
    let total = 0, bad = false;
    const rows = ps.map((p) => {
      if (p.gone) {
        cart.setQty(p.id, 0);
        return "";
      }
      const q = c[p.id], ok = p.available;
      if (ok) total += p.price * q;
      else bad = true;
      return `
        <div class="card cl">
          <div class="pimg">${p.imageUrl ? `<img src="${esc(p.imageUrl)}" alt="">` : icon("image")}</div>
          <div>
            <div>${esc(p.name)}</div>
            <div class="muted">${fmt(p.price)}</div>
            ${ok ? "" : '<span class="tag t-bad">غير متوفر، احذفه للمتابعة</span>'}
          </div>
          <div class="qty">
            <button data-q="${p.id}" data-d="-1" aria-label="تقليل">${icon("minus")}</button>
            <span>${q}</span>
            <button data-q="${p.id}" data-d="1" aria-label="زيادة">${icon("plus")}</button>
          </div>
          <button class="ibtn" data-rm="${p.id}" aria-label="حذف">${icon("trash")}</button>
        </div>
      `;
    }).join("");
    if (!rows) {
      view().innerHTML = empty("cart", "السلة فاضية.", '<a class="btn" href="#/">تصفح المنتجات</a>');
      return;
    }
    view().innerHTML = `
      <h2 style="margin-bottom:var(--sp-3)">السلة</h2>
      <div class="stack">
        ${rows}
        <div class="card row"><span>الإجمالي</span><span class="tot">${fmt(total)}</span></div>
        <a class="btn" href="#/checkout" ${bad ? 'aria-disabled="true" style="pointer-events:none;opacity:.5"' : ""}>متابعة الدفع</a>
      </div>
    `;
  } catch {
    view().innerHTML = fail();
  }
}

async function checkout() {
  if (need()) return;
  const c = cart.get();
  if (!Object.keys(c).length) {
    location.hash = "#/cart";
    return;
  }
  view().innerHTML = skel(1);
  try {
    const w = await getDoc(doc(db, "wallets", user.uid)), bal = w.exists() ? w.data().balance : 0;
    view().innerHTML = `
      <div class="narrow stack">
        <h2>إتمام الطلب</h2>
        <p class="muted">سيتم احتساب السعر النهائي من الخادم عند إنشاء الطلب.</p>
        <label class="card row"><span><input type="radio" name="m" value="wallet" checked> الدفع من المحفظة</span><span class="muted">الرصيد: ${fmt(bal)}</span></label>
        <label class="card row"><span><input type="radio" name="m" value="manual"> تحويل يدوي مع رفع إيصال</span></label>
        <button class="btn" id="go">تأكيد الطلب</button>
      </div>
    `;
    $("#go").onclick = async (e) => {
      e.target.disabled = true;
      try {
        const m = document.querySelector("input[name=m]:checked").value;
        const r = await api("/orders", {
          method: "POST",
          body: { method: m, items: Object.entries(c).map(([productId, qty]) => ({ productId, qty })) }
        });
        cart.clear();
        cc();
        toast("تم إنشاء الطلب");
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
        <div class="row"><h2>طلب ${esc(o.number)}</h2>${badge(PAY[pay.status] || PAY.unpaid)}</div>
        <div class="muted">${fdate(o.createdAt)}</div>
        <div class="card stack">
          ${(o.items || []).map((i) => `<div class="row"><span>${esc(i.name)} × ${i.qty}</span><span>${fmt(i.price * i.qty)}</span></div>`).join("")}
          <div class="row"><strong>الإجمالي</strong><span class="tot">${fmt(o.total)}</span></div>
        </div>
        <div class="row"><span>حالة التنفيذ</span>${badge(FUL[o.fulfillment] || FUL.pending)}</div>
        ${needsReceipt ? `
          <div class="card stack">
            <strong>طريقة الدفع</strong>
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
      ? `<div class="stack">${l.map((o) => `<a class="card row" href="#/o/${o.id}"><span>${esc(o.number)}<br><span class="muted">${fdate(o.createdAt)}</span></span><span>${fmt(o.total)}</span>${badge(PAY[o.payment?.status] || PAY.unpaid)}</a>`).join("")}</div>`
      : empty("package", "ما عندك طلبات بعد.", '<a class="btn" href="#/">تصفح المنتجات</a>'));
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
        <div class="card"><div class="muted">الرصيد الحالي</div><div class="tot" id="bal">...</div></div>
        <div class="card stack">
          <strong>طلب إيداع</strong>
          ${st.paymentInstructions ? `<p class="prewrap muted">${esc(st.paymentInstructions)}</p>` : '<p class="muted">تعليمات الدفع غير متاحة حالياً.</p>'}
          <div class="field"><label for="am">المبلغ (د.ل)</label><input class="input" id="am" inputmode="decimal" placeholder="0.000"></div>
          <div class="field"><label for="rc">إيصال التحويل (صورة)</label><input class="input" id="rc" type="file" accept="image/jpeg,image/png,image/webp"></div>
          <button class="btn" id="dp">${icon("upload")}إرسال الطلب</button>
        </div>
        ${dep.length ? `<div class="card stack"><strong>طلبات الإيداع</strong>${dep.map((x) => `<div class="row"><span>${fmt(x.amount)}<br><span class="muted">${fdate(x.createdAt)}</span></span>${badge(PAY[x.status] || PAY.pending)}</div>`).join("")}</div>` : ""}
        <div class="card stack">
          <strong>سجل الحركات</strong>
          ${led.length ? led.map((x) => `<div class="row"><span>${x.type === "deposit" ? "إيداع" : "دفع طلب"}<br><span class="muted">${fdate(x.createdAt)}</span></span><span>${x.amount > 0 ? "+" : ""}${fmt(x.amount)}</span></div>`).join("") : '<p class="muted">لا توجد حركات.</p>'}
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
        toast("تم إرسال طلب الإيداع");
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
        <h2>${signup ? "إنشاء حساب" : "تسجيل الدخول"}</h2>
        ${signup ? '<div class="field"><label for="nm">الاسم</label><input class="input" id="nm" autocomplete="name"></div>' : ""}
        <div class="field"><label for="em">الإيميل</label><input class="input" id="em" type="email" autocomplete="email" dir="ltr"></div>
        <div class="field"><label for="pw">كلمة السر</label><input class="input" id="pw" type="password" autocomplete="${signup ? "new-password" : "current-password"}" dir="ltr"></div>
        <button class="btn" type="submit">${signup ? "إنشاء الحساب" : "دخول"}</button>
        <button class="btn btn-ghost" type="button" id="sw">${signup ? "عندي حساب" : "حساب جديد"}</button>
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
  view().innerHTML = `
    <div class="narrow stack">
      <h2>حسابي</h2>
      <div class="card">
        <div>${esc(user.displayName || "")}</div>
        <div class="muted" dir="ltr" style="text-align:start">${esc(user.email)}</div>
      </div>
      <nav class="menu card" style="padding:0">
        <a href="#/orders">${icon("package")}طلباتي</a>
        <a href="#/wallet">${icon("wallet")}المحفظة</a>
        <a href="#/support">${icon("help")}الدعم</a>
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
  view().innerHTML = `<div class="narrow stack"><h2>الدعم</h2>${s.supportText ? `<div class="card prewrap">${esc(s.supportText)}</div>` : empty("help", "معلومات الدعم غير متاحة حالياً.")}</div>`;
}

function route() {
  if (unsub) {
    unsub();
    unsub = null;
  }
  const [, pg, arg] = location.hash.split("/"), a = arg ? decodeURIComponent(arg) : "";
  window.scrollTo(0, 0);
  syncBottomNav();
  ({
    "": () => home(),
    c: () => home(a),
    s: () => home(null, a),
    p: () => product(a),
    cart: cartPage,
    checkout,
    o: () => orderPage(a),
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
  const t = e.target.closest("[data-add],[data-q],[data-rm],[data-reload]");
  if (!t) return;
  if (t.dataset.add) {
    cart.add(t.dataset.add);
    cc();
    toast("تمت الإضافة للسلة");
  } else if (t.dataset.q) {
    cart.setQty(t.dataset.q, (cart.get()[t.dataset.q] || 0) + Number(t.dataset.d));
    cc();
    cartPage();
  } else if (t.dataset.rm) {
    cart.setQty(t.dataset.rm, 0);
    cc();
    cartPage();
  } else {
    route();
  }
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
