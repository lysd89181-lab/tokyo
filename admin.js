import {auth,db,storage,esc,fmt,parseLyd,icon,$,toast,errMsg,api,authReady,PAY,FUL,badge,fdate,
 signInWithEmailAndPassword,signOut,onAuthStateChanged,collection,doc,getDoc,getDocs,query,limit,ref,uploadBytes,getDownloadURL} from "./lib.js";

const TABS=[["orders","الطلبات","package"],["deposits","الإيداعات","wallet"],["products","المنتجات","tag"],["categories","الأقسام","layers"],["settings","الإعدادات","gear"]];
let tab="orders",cats=[];
const sorted=a=>a.sort((x,y)=>(y.createdAt?.seconds||0)-(x.createdAt?.seconds||0));
const list=async c=>(await getDocs(query(collection(db,c),limit(200)))).docs.map(d=>({id:d.id,...d.data()}));
const confirmBox=m=>window.confirm(m);

function loginView(msg=""){
  $("#app").innerHTML=`<form class="narrow stack container" id="lf" style="padding-top:20vh"><h2>إدارة TOKYO</h2>${msg?`<p class="muted">${esc(msg)}</p>`:""}
  <div class="field"><label for="em">الإيميل</label><input class="input" id="em" type="email" dir="ltr" autocomplete="email"></div>
  <div class="field"><label for="pw">كلمة السر</label><input class="input" id="pw" type="password" dir="ltr" autocomplete="current-password"></div><button class="btn">دخول</button></form>`;
  $("#lf").onsubmit=async e=>{e.preventDefault();try{await signInWithEmailAndPassword(auth,$("#em").value.trim(),$("#pw").value)}catch(er){toast(errMsg(er))}};
}
function shell(){
  $("#app").innerHTML=`<div class="adm"><aside class="side" id="sd"><div class="logo" style="padding:var(--sp-3)">TOKYO</div>${TABS.map(t=>`<a href="#${t[0]}" data-t="${t[0]}">${icon(t[2])}${t[1]}</a>`).join("")}<span class="sp"></span><a href="#" id="so">${icon("out")}خروج</a></aside>
  <div><div class="top"><button class="ibtn mbtn" id="mb" aria-label="القائمة">${icon("menu")}</button><h1 id="tt"></h1></div><div class="adm-main" id="pg"></div></div></div>`;
  $("#mb").onclick=()=>$("#sd").classList.toggle("open");
  $("#so").onclick=e=>{e.preventDefault();signOut(auth)};
}
function nav(){tab=(location.hash.slice(1)||"orders");if(!TABS.find(t=>t[0]===tab))tab="orders";
  document.querySelectorAll("[data-t]").forEach(a=>a.classList.toggle("on",a.dataset.t===tab));$("#sd").classList.remove("open");
  $("#tt").textContent=TABS.find(t=>t[0]===tab)[1];$("#pg").innerHTML='<div class="skel"></div>';
  ({orders,deposits,products,categories,settings}[tab])().catch(()=>$("#pg").innerHTML='<div class="empty">تعذر تحميل البيانات</div>');}
function modal(html){const m=document.createElement("div");m.className="modal";m.innerHTML=`<div role="dialog" aria-modal="true">${html}</div>`;
  m.onclick=e=>{if(e.target===m)m.remove()};document.body.append(m);return m}
async function receiptImg(path){if(!path)return'<p class="muted">لا يوجد إيصال</p>';try{return`<a href="${await getDownloadURL(ref(storage,path))}" target="_blank" rel="noopener"><img class="rimg" src="${await getDownloadURL(ref(storage,path))}" alt="إيصال"></a>`}catch{return'<p class="muted">تعذر تحميل الإيصال</p>'}}
const act=async(fn,m)=>{try{await fn();m?.remove();toast("تم");nav()}catch(e){toast(errMsg(e))}};

async function orders(){
  const l=sorted(await list("orders"));
  $("#pg").innerHTML=l.length?`<div class="tw"><table class="tbl"><tr><th>الرقم</th><th>الإجمالي</th><th>الدفع</th><th>التنفيذ</th><th>التاريخ</th></tr>${l.map(o=>`<tr data-open="${o.id}"><td>${esc(o.number)}</td><td>${fmt(o.total)}</td><td>${badge(PAY[o.payment?.status]||PAY.unpaid)}</td><td>${badge(FUL[o.fulfillment]||FUL.pending)}</td><td>${fdate(o.createdAt)}</td></tr>`).join("")}</table></div>`:'<div class="empty">لا توجد طلبات</div>';
  document.querySelectorAll("[data-open]").forEach(r=>r.onclick=async()=>{
    const o=l.find(x=>x.id===r.dataset.open),p=o.payment||{};
    const m=modal(`<div class="stack"><div class="row"><h2>${esc(o.number)}</h2><button class="ibtn" data-x aria-label="إغلاق">${icon("x")}</button></div>
    ${(o.items||[]).map(i=>`<div class="row"><span>${esc(i.name)} × ${i.qty}</span><span>${fmt(i.price*i.qty)}</span></div>`).join("")}<div class="row"><strong>الإجمالي</strong><strong>${fmt(o.total)}</strong></div>
    <div class="row"><span>الدفع: ${p.method==="wallet"?"محفظة":"يدوي"}</span>${badge(PAY[p.status]||PAY.unpaid)}</div>${p.method==="manual"?await receiptImg(p.receiptPath):""}
    ${p.status==="pending_review"?`<div class="row"><button class="btn" data-a="1">قبول الدفع</button><button class="btn btn-danger" data-a="0">رفض</button></div>`:""}
    ${p.status==="paid"&&o.fulfillment==="pending"?`<div class="field"><label for="dv">بيانات التسليم (كود/رسالة للعميل)</label><textarea class="input" id="dv"></textarea></div><button class="btn" id="fl">تأكيد التسليم</button>`:""}</div>`);
    m.querySelector("[data-x]").onclick=()=>m.remove();
    m.querySelectorAll("[data-a]").forEach(b=>b.onclick=()=>{const ap=b.dataset.a==="1";if(confirmBox(ap?"تأكيد قبول الدفع؟":"تأكيد رفض الإيصال؟"))act(()=>api("/admin/review",{method:"POST",body:{kind:"order",id:o.id,approve:ap}}),m)});
    const fl=m.querySelector("#fl");if(fl)fl.onclick=()=>{const t=m.querySelector("#dv").value.trim();if(!t){toast("اكتب بيانات التسليم");return}if(confirmBox("تأكيد التسليم؟ لا يمكن التراجع."))act(()=>api("/admin/fulfill",{method:"POST",body:{orderId:o.id,delivery:t}}),m)};
  });
}
async function deposits(){
  const l=sorted(await list("deposits"));
  $("#pg").innerHTML=l.length?`<div class="tw"><table class="tbl"><tr><th>المبلغ</th><th>الحالة</th><th>التاريخ</th></tr>${l.map(d=>`<tr data-open="${d.id}"><td>${fmt(d.amount)}</td><td>${badge(PAY[d.status]||PAY.pending)}</td><td>${fdate(d.createdAt)}</td></tr>`).join("")}</table></div>`:'<div class="empty">لا توجد طلبات إيداع</div>';
  document.querySelectorAll("[data-open]").forEach(r=>r.onclick=async()=>{
    const d=l.find(x=>x.id===r.dataset.open);
    const m=modal(`<div class="stack"><div class="row"><h2>${fmt(d.amount)}</h2><button class="ibtn" data-x aria-label="إغلاق">${icon("x")}</button></div>${await receiptImg(d.receiptPath)}
    ${d.status==="pending"?`<div class="row"><button class="btn" data-a="1">قبول وإضافة للرصيد</button><button class="btn btn-danger" data-a="0">رفض</button></div>`:badge(PAY[d.status])}</div>`);
    m.querySelector("[data-x]").onclick=()=>m.remove();
    m.querySelectorAll("[data-a]").forEach(b=>b.onclick=()=>{const ap=b.dataset.a==="1";if(confirmBox(ap?"سيتم إضافة المبلغ للمحفظة. متأكد؟":"تأكيد الرفض؟"))act(()=>api("/admin/review",{method:"POST",body:{kind:"deposit",id:d.id,approve:ap}}),m)});
  });
}
async function products(){
  const [l,c]=await Promise.all([list("products"),list("categories")]);cats=c;
  $("#pg").innerHTML=`<button class="btn" id="nw">${icon("plus")}منتج جديد</button><div class="tw" style="margin-top:var(--sp-3)"><table class="tbl"><tr><th>الاسم</th><th>السعر</th><th>النشر</th><th>التوفر</th></tr>${l.map(p=>`<tr data-open="${p.id}"><td>${esc(p.name)}</td><td>${fmt(p.price)}</td><td>${p.published?"منشور":"مخفي"}</td><td>${p.available?"متوفر":"غير متوفر"}</td></tr>`).join("")}</table></div>`;
  const form=p=>{p=p||{published:false,available:true};
    const m=modal(`<form class="stack" id="pf"><div class="row"><h2>${p.id?"تعديل منتج":"منتج جديد"}</h2><button type="button" class="ibtn" data-x aria-label="إغلاق">${icon("x")}</button></div>
    <div class="field"><label>الاسم</label><input class="input" name="name" value="${esc(p.name)}" required></div>
    <div class="field"><label>السعر (د.ل)</label><input class="input" name="price" inputmode="decimal" value="${p.price!=null?p.price/1000:""}" required></div>
    <div class="field"><label>القسم</label><select class="input" name="categoryId"><option value="">بدون</option>${cats.map(x=>`<option value="${x.id}" ${x.id===p.categoryId?"selected":""}>${esc(x.name)}</option>`).join("")}</select></div>
    <div class="field"><label>الوصف</label><textarea class="input" name="description">${esc(p.description)}</textarea></div>
    <div class="field"><label>المتطلبات</label><textarea class="input" name="requirements">${esc(p.requirements)}</textarea></div>
    <div class="field"><label>معلومات التسليم</label><textarea class="input" name="delivery">${esc(p.delivery)}</textarea></div>
    <div class="field"><label>الصورة</label><input type="file" id="im" accept="image/jpeg,image/png,image/webp"><input type="hidden" name="imageUrl" value="${esc(p.imageUrl)}">${p.imageUrl?`<img class="rimg" style="max-height:120px" src="${esc(p.imageUrl)}" alt="">`:""}</div>
    <label><input type="checkbox" name="published" ${p.published?"checked":""}> منشور</label><label><input type="checkbox" name="available" ${p.available?"checked":""}> متوفر</label><button class="btn">حفظ</button></form>`);
    m.querySelector("[data-x]").onclick=()=>m.remove();
    m.querySelector("#pf").onsubmit=async e=>{e.preventDefault();const f=e.target,pr=parseLyd(f.price.value);
      if(f.price.value.trim()==="0"){}else if(!pr){toast("السعر غير صحيح");return}
      try{let img=f.imageUrl.value;const file=m.querySelector("#im").files[0];
        if(file){const ext={"image/jpeg":"jpg","image/png":"png","image/webp":"webp"}[file.type];if(!ext||file.size>3*1024*1024){toast("صورة غير صالحة (حد أقصى 3MB)");return}
          const r=ref(storage,`products/${Date.now()}-${Math.random().toString(36).slice(2,7)}.${ext}`);await uploadBytes(r,file);img=await getDownloadURL(r)}
        await api("/admin/products",{method:"POST",body:{id:p.id,name:f.name.value,price:pr||0,categoryId:f.categoryId.value,description:f.description.value,requirements:f.requirements.value,delivery:f.delivery.value,imageUrl:img,published:f.published.checked,available:f.available.checked}});
        m.remove();toast("تم الحفظ");nav()}catch(er){toast(errMsg(er))}};};
  $("#nw").onclick=()=>form();
  document.querySelectorAll("[data-open]").forEach(r=>r.onclick=()=>form(l.find(x=>x.id===r.dataset.open)));
}
async function categories(){
  const l=(await list("categories")).sort((a,b)=>(a.order||0)-(b.order||0));
  $("#pg").innerHTML=`<button class="btn" id="nw">${icon("plus")}قسم جديد</button><div class="tw" style="margin-top:var(--sp-3)"><table class="tbl"><tr><th>الاسم</th><th>الترتيب</th><th>النشر</th></tr>${l.map(c=>`<tr data-open="${c.id}"><td>${esc(c.name)}</td><td>${c.order||0}</td><td>${c.published?"منشور":"مخفي"}</td></tr>`).join("")}</table></div>`;
  const form=c=>{c=c||{published:true,order:0};
    const m=modal(`<form class="stack" id="cf"><div class="row"><h2>${c.id?"تعديل قسم":"قسم جديد"}</h2><button type="button" class="ibtn" data-x aria-label="إغلاق">${icon("x")}</button></div>
    <div class="field"><label>الاسم</label><input class="input" name="name" value="${esc(c.name)}" required></div><div class="field"><label>الترتيب</label><input class="input" name="order" type="number" min="0" value="${c.order||0}"></div>
    <label><input type="checkbox" name="published" ${c.published?"checked":""}> منشور</label><button class="btn">حفظ</button></form>`);
    m.querySelector("[data-x]").onclick=()=>m.remove();
    m.querySelector("#cf").onsubmit=async e=>{e.preventDefault();const f=e.target;act(()=>api("/admin/categories",{method:"POST",body:{id:c.id,name:f.name.value,order:parseInt(f.order.value||"0",10),published:f.published.checked}}),m)}};
  $("#nw").onclick=()=>form();
  document.querySelectorAll("[data-open]").forEach(r=>r.onclick=()=>form(l.find(x=>x.id===r.dataset.open)));
}
async function settings(){
  const s=await getDoc(doc(db,"settings","public")),d=s.exists()?s.data():{};
  $("#pg").innerHTML=`<form class="narrow stack" id="sf" style="margin:0"><div class="field"><label>تعليمات الدفع (تظهر للعميل)</label><textarea class="input" name="p" style="min-height:140px">${esc(d.paymentInstructions)}</textarea></div>
  <div class="field"><label>معلومات الدعم</label><textarea class="input" name="s">${esc(d.supportText)}</textarea></div><button class="btn">حفظ</button></form>`;
  $("#sf").onsubmit=e=>{e.preventDefault();act(()=>api("/admin/settings",{method:"POST",body:{paymentInstructions:e.target.p.value,supportText:e.target.s.value}}))};
}
await authReady;
let ready=false;
async function gate(u){
  if(!u){ready=false;loginView();return}
  const t=await u.getIdTokenResult(true);
  if(!t.claims.admin){ready=false;loginView("هذا الحساب ليس أدمن");await signOut(auth);return}
  if(!ready){ready=true;shell();nav()}
}
onAuthStateChanged(auth,gate);
window.addEventListener("hashchange",()=>ready&&nav());
