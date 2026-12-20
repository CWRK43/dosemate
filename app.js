"use strict";
/* DoseMate — reminder tool only. Not medical advice. Follow prescriber instructions. */

/* ---------- Pure logic (also tested in Node) ---------- */
function pad2(n){return String(n).padStart(2,"0");}
function dateKey(d){return d.getFullYear()+"-"+pad2(d.getMonth()+1)+"-"+pad2(d.getDate());}
function parseDateKey(key){const p=String(key).split("-").map(Number);return new Date(p[0],p[1]-1,p[2]);}
function addDays(key,days){const d=parseDateKey(key);d.setDate(d.getDate()+days);return dateKey(d);}
function isValidTime(t){return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(t||""));}
function doseKey(date,medId,time){return date+"|"+medId+"|"+time;}

function scheduleForDate(meds,date,log){
  log=log||{};
  const out=[];
  (meds||[]).forEach(function(med){
    if(med.createdAt&&date<med.createdAt)return; // not scheduled before it was added
    const dayTimes=(med.times||[]).filter(isValidTime).filter(function(t){
      return !(med.createdAt&&date===med.createdAt&&isValidTime(med.createdTime)&&t<med.createdTime);
    }); // a dose earlier today than when the med was added was never due
    dayTimes.forEach(function(time){
      const key=doseKey(date,med.id,time);
      const entry=log[key]||null;
      out.push({key:key,date:date,time:time,medId:med.id,person:med.person||"",name:med.name||"",dose:med.dose||"",notes:med.notes||"",
        status:entry?entry.status:"pending",at:entry?entry.at:null});
    });
  });
  out.sort(function(a,b){return a.time<b.time?-1:a.time>b.time?1:(a.name<b.name?-1:a.name>b.name?1:0);});
  return out;
}

/* Adherence over the last `days` days ending on endDate (inclusive).
   Only doses already due count: past days fully, today only times <= nowTime ("HH:MM").
   If nowTime is omitted, all of endDate counts (useful for completed periods). */
function adherence(meds,log,endDate,days,nowTime){
  log=log||{};let scheduled=0,taken=0,skipped=0;
  for(let i=days-1;i>=0;i--){
    const date=addDays(endDate,-i);
    scheduleForDate(meds,date,log).forEach(function(d){
      if(date===endDate&&nowTime&&d.time>nowTime)return;
      scheduled++;
      if(d.status==="taken")taken++;
      else if(d.status==="skipped")skipped++;
    });
  }
  const missed=scheduled-taken-skipped;
  return {days:days,scheduled:scheduled,taken:taken,skipped:skipped,missed:missed,
    percent:scheduled===0?null:Math.round((taken/scheduled)*100)};
}

function missedDoses(meds,log,endDate,days,nowTime){
  const out=[];
  for(let i=days-1;i>=0;i--){
    const date=addDays(endDate,-i);
    scheduleForDate(meds,date,log).forEach(function(d){
      if(date===endDate&&nowTime&&d.time>nowTime)return;
      if(d.status!=="taken")out.push(d);
    });
  }
  return out;
}

/* Estimated whole days the current stock lasts at the scheduled rate. */
function stockDaysEstimate(med){
  if(!med)return null;
  const perDay=(med.times||[]).filter(isValidTime).length;
  const stock=Number(med.stock);
  if(!perDay||!isFinite(stock))return null;
  if(stock<=0)return 0;
  return Math.floor(stock/perDay);
}
function isLowStock(med){
  if(!med||med.stock===null||med.stock===undefined||med.stock==="")return false;
  const t=Number(med.lowThreshold);
  return isFinite(Number(med.stock))&&isFinite(t)&&Number(med.stock)<=t;
}
function nextDose(meds,log,now){
  // Earliest pending dose today first: an overdue dose is never hidden behind a
  // later one (the patient must not be invited to take the next dose early
  // while an earlier one is still unrecorded). Else the first dose in the
  // next 7 days (covers a medication whose start date is in the future).
  const today=dateKey(now),nowTime=pad2(now.getHours())+":"+pad2(now.getMinutes());
  const todays=scheduleForDate(meds,today,log).filter(function(d){return d.status==="pending";});
  if(todays.length)return Object.assign({},todays[0],{when:todays[0].time<nowTime?"overdue":"today"});
  for(let i=1;i<=7;i++){
    const date=addDays(today,i);
    const doses=scheduleForDate(meds,date,log).filter(function(d){return d.status==="pending";});
    if(doses.length)return Object.assign({},doses[0],{when:i===1?"tomorrow":"future"});
  }
  return null;
}

function isValidDateKey(key){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(String(key||"")))return false;
  const d=parseDateKey(key);return dateKey(d)===key;
}
function cleanText(v,max){return (typeof v==="string"||typeof v==="number")?String(v).trim().slice(0,max):"";}
function cleanCount(v){const n=Math.floor(Number(v));return isFinite(n)?Math.min(999999,Math.max(0,n)):0;}

/* Validate/normalize untrusted state (imported backup or stored data).
   Drops malformed medications/log entries, coerces types, caps lengths,
   makes ids unique and safe for dose keys (no "|"), so a crafted backup
   cannot break stock accounting or smuggle markup past esc(). */
function sanitizeState(data,today){
  if(!data||!Array.isArray(data.meds))return null;
  today=isValidDateKey(today)?today:dateKey(new Date());
  const meds=[],idMap={},usedIds=new Set();
  data.meds.forEach(function(raw,i){
    if(!raw||typeof raw!=="object")return;
    const name=cleanText(raw.name,120),dose=cleanText(raw.dose,80);
    const times=Array.from(new Set((Array.isArray(raw.times)?raw.times:[]).filter(isValidTime))).sort().slice(0,24);
    if(!name||!dose||!times.length)return;
    let id=cleanText(raw.id,64);
    if(!/^[A-Za-z0-9_-]+$/.test(id))id="m-imported-"+i;
    const originalId=typeof raw.id==="string"?raw.id:null;
    if(usedIds.has(id)){let n=2;while(usedIds.has(id+"-"+n))n++;id=id+"-"+n;}
    usedIds.add(id);
    if(originalId!==null&&!(originalId in idMap))idMap[originalId]=id;
    const createdAt=isValidDateKey(raw.createdAt)?raw.createdAt:today;
    meds.push({id:id,person:cleanText(raw.person,80),name:name,dose:dose,times:times,
      stock:cleanCount(raw.stock),lowThreshold:cleanCount(raw.lowThreshold),
      notes:cleanText(raw.notes,500),createdAt:createdAt,
      createdTime:isValidTime(raw.createdTime)?raw.createdTime:"00:00"});
  });
  const log={};
  if(data.log&&typeof data.log==="object"&&!Array.isArray(data.log)){
    Object.keys(data.log).forEach(function(key){
      const parts=key.split("|");if(parts.length!==3)return;
      const entry=data.log[key];
      if(!entry||typeof entry!=="object")return;
      if(!isValidDateKey(parts[0])||!isValidTime(parts[2]))return;
      if(entry.status!=="taken"&&entry.status!=="skipped")return;
      const medId=idMap[parts[1]];
      if(!medId)return; // log for a deleted/unknown medication is dropped
      const clean={status:entry.status,at:typeof entry.at==="string"?entry.at.slice(0,40):null};
      if(entry.stockApplied===-1||entry.stockApplied===0)clean.stockApplied=entry.stockApplied;
      log[doseKey(parts[0],medId,parts[2])]=clean;
    });
  }
  return {meds:meds,log:log};
}

/* Exact stock accounting: returns the delta to apply and the applied amount
   to remember on the log entry, so Undo restores precisely what was taken
   (marking taken at stock 0 must not invent a unit on Undo). */
function stockTransition(prev,nextStatus,currentStock){
  const prevApplied=prev?(typeof prev.stockApplied==="number"?prev.stockApplied:(prev.status==="taken"?-1:0)):0;
  if(nextStatus==="taken"){
    if(prev&&prev.status==="taken")return {delta:0,applied:prevApplied};
    const applied=Number(currentStock)>0?-1:0;
    return {delta:applied-prevApplied,applied:applied};
  }
  return {delta:0-prevApplied,applied:0}; // skipped or undo: reverse exactly
}
function purgeLogForMed(log,medId){
  const out={};
  Object.keys(log||{}).forEach(function(k){if(k.split("|")[1]!==medId)out[k]=log[k];});
  return out;
}

const Pure={pad2:pad2,dateKey:dateKey,addDays:addDays,isValidTime:isValidTime,doseKey:doseKey,
  scheduleForDate:scheduleForDate,adherence:adherence,missedDoses:missedDoses,
  stockDaysEstimate:stockDaysEstimate,isLowStock:isLowStock,nextDose:nextDose,
  isValidDateKey:isValidDateKey,sanitizeState:sanitizeState,stockTransition:stockTransition,purgeLogForMed:purgeLogForMed};
if(typeof module!=="undefined"&&module.exports){module.exports=Pure;}

/* ---------- Browser app ---------- */
if(typeof document!=="undefined"){
const LS_KEY="dosemate.v1";
let state=load();
let editingId=null;
let deferredInstall=null;
const notified=new Set();

function load(){
  try{const raw=localStorage.getItem(LS_KEY);if(raw){const s=JSON.parse(raw);
    const clean=sanitizeState(s,dateKey(new Date()));
    if(clean)return {meds:clean.meds,log:clean.log,mode:s.mode==="patient"?"patient":"caregiver",dir:s.dir==="rtl"?"rtl":"ltr"};}}catch(e){}
  return {meds:[],log:{},mode:"caregiver",dir:"ltr"};
}
function save(){try{localStorage.setItem(LS_KEY,JSON.stringify(state));}catch(e){announce("Could not save on this device (storage full or blocked).");}}
function $(id){return document.getElementById(id);}
function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];});}
let toastTimer=null;
function announce(msg){
  const el=$("live");if(el)el.textContent=msg;
  const toast=$("toast"); // visible too: a screen-reader-only message hides errors from sighted users
  if(toast){toast.textContent=msg;toast.hidden=false;
    clearTimeout(toastTimer);toastTimer=setTimeout(function(){toast.hidden=true;},6000);}
}
function uid(){return "m"+Date.now().toString(36)+Math.random().toString(36).slice(2,8);}
function nowTimeStr(){const n=new Date();return pad2(n.getHours())+":"+pad2(n.getMinutes());}
function fmtTime(t){return t;} // 24h clock, unambiguous for medication times
function fmtStamp(iso){if(!iso)return "";const d=new Date(iso);return isNaN(d)?"":pad2(d.getHours())+":"+pad2(d.getMinutes());}

function render(){
  document.documentElement.dir=state.dir;
  document.body.classList.toggle("patient",state.mode==="patient");
  $("caregiverView").hidden=state.mode!=="caregiver";
  $("patientView").hidden=state.mode!=="patient";
  renderReport(); // keep the printable report fresh even in patient mode
  if(state.mode==="patient")renderPatient();else{renderToday();renderMeds();}
}

function adherenceText(a){
  if(a.percent===null)return "No doses scheduled yet";
  return a.percent+"% taken ("+a.taken+" of "+a.scheduled+" due doses; "+a.skipped+" skipped, "+a.missed+" not recorded)";
}
function renderToday(){
  const today=dateKey(new Date());
  $("todayDate").textContent=new Date().toLocaleDateString(undefined,{weekday:"long",year:"numeric",month:"long",day:"numeric"});
  const doses=scheduleForDate(state.meds,today,state.log);
  const list=$("todayList");
  if(!state.meds.length){list.innerHTML='<p class="empty">No medications yet. Add one below, or load the clearly labeled demo data to explore.</p>';}
  else if(!doses.length){list.innerHTML='<p class="empty">No doses scheduled for today.</p>';}
  else list.innerHTML=doses.map(function(d){
    const overdue=d.status==="pending"&&d.time<nowTimeStr();
    return '<article class="dose '+(d.status)+(overdue?" overdue":"")+'">'+
      '<div class="dose-main"><span class="dose-time">'+esc(fmtTime(d.time))+'</span>'+
      '<span class="dose-name" dir="auto">'+esc(d.name)+'</span>'+
      '<span class="dose-detail" dir="auto">'+esc(d.dose)+(d.person?' · for <span dir="auto">'+esc(d.person)+'</span>':"")+'</span>'+
      (d.notes?'<span class="dose-notes" dir="auto">'+esc(d.notes)+'</span>':"")+
      (d.status!=="pending"?'<span class="dose-status">'+(d.status==="taken"?"Taken":"Skipped")+(d.at?" at "+esc(fmtStamp(d.at)):"")+'</span>':
        (overdue?'<span class="dose-status warn">Due — not recorded yet</span>':""))+
      '</div><div class="dose-actions">'+
      (d.status==="pending"
        ? '<button type="button" class="btn taken" data-act="taken" data-key="'+esc(d.key)+'">Taken</button>'+
          '<button type="button" class="btn skip" data-act="skipped" data-key="'+esc(d.key)+'">Skip</button>'
        : '<button type="button" class="btn ghost" data-act="undo" data-key="'+esc(d.key)+'">Undo</button>')+
      '</div></article>';
  }).join("");
  const a7=adherence(state.meds,state.log,today,7,nowTimeStr());
  const a30=adherence(state.meds,state.log,today,30,nowTimeStr());
  $("adh7").textContent="Last 7 days: "+adherenceText(a7);
  $("adh30").textContent="Last 30 days: "+adherenceText(a30);
  const low=state.meds.filter(isLowStock);
  $("lowStockBanner").hidden=!low.length;
  if(low.length)$("lowStockBanner").textContent="Low stock: "+low.map(function(m){return m.name+" ("+m.stock+" left)";}).join(", ")+". Consider refilling in time.";
}

function renderMeds(){
  const wrap=$("medList");
  if(!state.meds.length){wrap.innerHTML='<p class="empty">Nothing added yet.</p>';return;}
  wrap.innerHTML=state.meds.map(function(m){
    const days=stockDaysEstimate(m),low=isLowStock(m);
    return '<article class="med'+(low?" low":"")+'"><div class="med-main">'+
      '<h3 dir="auto">'+esc(m.name)+'</h3>'+
      '<p dir="auto">'+esc(m.dose)+(m.person?' · for <span dir="auto">'+esc(m.person)+'</span>':"")+'</p>'+
      '<p>Times: '+esc((m.times||[]).join(", ")||"—")+'</p>'+
      '<p>Stock: <strong>'+esc(m.stock)+'</strong>'+(days!==null?" · about "+days+" day"+(days===1?"":"s")+" left at this schedule":"")+
      (low?' · <span class="warn">low stock</span>':"")+'</p>'+
      (m.notes?'<p dir="auto">'+esc(m.notes)+'</p>':"")+'</div>'+
      '<div class="med-actions">'+
      '<label class="refill">Refill +<input type="number" min="1" step="1" value="30" inputmode="numeric" data-refill-for="'+esc(m.id)+'" aria-label="Refill amount for '+esc(m.name)+'"></label>'+
      '<button type="button" class="btn ghost" data-act="refill" data-id="'+esc(m.id)+'">Add stock</button>'+
      '<button type="button" class="btn ghost" data-act="edit" data-id="'+esc(m.id)+'">Edit</button>'+
      '<button type="button" class="btn danger" data-act="delete" data-id="'+esc(m.id)+'">Delete</button>'+
      '</div></article>';
  }).join("");
}

let lastPatientHTML=null;
function renderPatient(){
  const next=nextDose(state.meds,state.log,new Date());
  const box=$("patientNext"),btn=$("patientTaken");
  if(!next){
    const html='<p class="patient-none">No medication scheduled.</p><p class="patient-sub">Ask your caregiver to add your schedule.</p>';
    if(html!==lastPatientHTML){box.innerHTML=html;lastPatientHTML=html;}
    btn.hidden=true;delete btn.dataset.key;return;
  }
  const due=next.when==="overdue"||(next.when==="today"&&next.time<=nowTimeStr());
  const label=next.when==="overdue"?"Due now":next.when==="today"?(due?"Today":"Next dose today")
    :next.when==="tomorrow"?"Tomorrow":"Starts "+next.date;
  let html='<p class="patient-when">'+label+' \u00b7 '+esc(fmtTime(next.time))+'</p>'+
    '<p class="patient-name" dir="auto">'+esc(next.name)+'</p>'+
    '<p class="patient-dose" dir="auto">'+esc(next.dose)+'</p>'+
    (next.person?'<p class="patient-sub" dir="auto">For '+esc(next.person)+'</p>':"")+
    (next.notes?'<p class="patient-sub" dir="auto">'+esc(next.notes)+'</p>':"");
  if(next.when==="tomorrow"||next.when==="future") // all of today's doses recorded
    html='<p class="patient-none">All done for today.</p>'+html;
  // Only touch the DOM when something changed, so the 30s refresh does not
  // make screen readers re-announce the same dose or steal focus.
  if(html!==lastPatientHTML){box.innerHTML=html;lastPatientHTML=html;}
  // Never offer "I took it" before the dose is due: marking a future dose
  // taken early invites a double dose later.
  btn.hidden=!due;
  if(due){btn.dataset.key=next.key;btn.textContent="I took it";}
  else delete btn.dataset.key;
}

function renderReport(){
  const today=dateKey(new Date());
  const a7=adherence(state.meds,state.log,today,7,nowTimeStr());
  const a30=adherence(state.meds,state.log,today,30,nowTimeStr());
  const missed=missedDoses(state.meds,state.log,today,30,nowTimeStr());
  $("reportBody").innerHTML=
    '<p>Generated '+esc(new Date().toLocaleString())+' · DoseMate reminder log (recorded by the user/caregiver; not a medical record).</p>'+
    '<h3>Medications &amp; schedule</h3>'+
    (state.meds.length?'<ul>'+state.meds.map(function(m){
      return '<li><span dir="auto"><strong>'+esc(m.name)+'</strong> — '+esc(m.dose)+'</span>'+
      (m.person?' · for <span dir="auto">'+esc(m.person)+'</span>':"")+
      ' · times: '+esc((m.times||[]).join(", "))+' · stock: '+esc(m.stock)+
      (m.notes?' · <span dir="auto">'+esc(m.notes)+'</span>':"")+'</li>';}).join("")+'</ul>'
      :'<p>No medications recorded.</p>')+
    '<h3>Adherence (doses marked taken)</h3><p>Last 7 days: '+esc(adherenceText(a7))+'<br>Last 30 days: '+esc(adherenceText(a30))+'</p>'+
    '<h3>Skipped / not recorded, last 30 days ('+missed.length+')</h3>'+
    (missed.length?'<ul>'+missed.slice(-60).map(function(d){
      return '<li>'+esc(d.date)+' '+esc(d.time)+' — <span dir="auto">'+esc(d.name)+' '+esc(d.dose)+'</span> ('+esc(d.status==="skipped"?"skipped":"not recorded")+')</li>';}).join("")+'</ul>'
      +(missed.length>60?'<p>Showing the most recent 60.</p>':""):'<p>None.</p>')+
    '<p class="disclaimer">Reminder tool only — not medical advice. Always follow your prescriber\u2019s instructions.</p>';
}

/* ----- Actions ----- */
function markDose(key,status){
  const parts=key.split("|");const medId=parts[1];
  const med=state.meds.find(function(m){return m.id===medId;});
  const prev=state.log[key];
  const t=stockTransition(prev,status,med?med.stock:0);
  if(t.delta)adjustStock(medId,t.delta);
  if(status==="undo"){delete state.log[key];announce("Undone.");}
  else{
    state.log[key]={status:status,at:new Date().toISOString(),stockApplied:t.applied};
    announce(status==="taken"?"Marked as taken.":"Marked as skipped.");
  }
  save();render();
  // render() rebuilds the lists; put keyboard focus back on the same dose
  // (or the patient exit button) instead of dropping it to <body>.
  if(state.mode==="patient"){
    if(!$("patientTaken").hidden)$("patientTaken").focus();else $("exitPatient").focus();
  }else{
    const again=document.querySelector('[data-key="'+CSS.escape(key)+'"]');
    if(again)again.focus();
  }
}
function adjustStock(medId,delta){
  const med=state.meds.find(function(m){return m.id===medId;});
  if(med&&isFinite(Number(med.stock)))med.stock=Math.max(0,Number(med.stock)+delta);
}

document.addEventListener("click",function(e){
  const btn=e.target.closest("[data-act]");if(!btn)return;
  const act=btn.dataset.act;
  if(act==="taken"||act==="skipped"||act==="undo")markDose(btn.dataset.key,act);
  else if(act==="delete"){
    const med=state.meds.find(function(m){return m.id===btn.dataset.id;});
    if(med&&confirm('Delete "'+med.name+'"? Its schedule and its taken/skipped log on this device will be removed, and it will no longer appear in adherence or the doctor report.')){
      state.meds=state.meds.filter(function(m){return m.id!==med.id;});
      state.log=purgeLogForMed(state.log,med.id);
      if(editingId===med.id)resetForm();
      save();render();announce("Deleted.");}
  }else if(act==="edit"){
    const med=state.meds.find(function(m){return m.id===btn.dataset.id;});if(!med)return;
    editingId=med.id;
    $("fPerson").value=med.person||"";$("fName").value=med.name||"";$("fDose").value=med.dose||"";
    $("fTimes").value=(med.times||[]).join(", ");$("fStock").value=med.stock;$("fLow").value=med.lowThreshold;
    $("fNotes").value=med.notes||"";$("formTitle").textContent="Edit medication";$("cancelEdit").hidden=false;
    $("medForm").scrollIntoView({behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"});$("fName").focus();
  }else if(act==="refill"){
    const input=document.querySelector('[data-refill-for="'+CSS.escape(btn.dataset.id)+'"]');
    const n=Math.floor(Number(input&&input.value));
    const med=state.meds.find(function(m){return m.id===btn.dataset.id;});
    if(med&&n>0){med.stock=Math.min(999999,Number(med.stock||0)+n);save();render();announce("Stock updated for "+med.name+".");}
    else announce("Enter a refill amount above zero.");
  }
});

function resetForm(){
  editingId=null;$("medForm").reset();$("fStock").value="30";$("fLow").value="7";
  $("formTitle").textContent="Add medication";$("cancelEdit").hidden=true;
}
$("medForm").addEventListener("submit",function(e){
  e.preventDefault();
  const times=$("fTimes").value.split(/[,\s]+/).map(function(s){return s.trim();}).filter(Boolean);
  const bad=times.filter(function(t){return !isValidTime(t);});
  if(!times.length||bad.length){announce("Enter times as 24-hour HH:MM, separated by commas — for example 08:00, 20:00.");$("fTimes").focus();return;}
  const med={id:editingId||uid(),person:$("fPerson").value.trim(),name:$("fName").value.trim(),
    dose:$("fDose").value.trim(),times:Array.from(new Set(times)).sort(),
    stock:cleanCount($("fStock").value),lowThreshold:cleanCount($("fLow").value),
    notes:$("fNotes").value.trim().slice(0,500),
    createdAt:(editingId&&(state.meds.find(function(m){return m.id===editingId;})||{}).createdAt)||dateKey(new Date()),
    createdTime:(editingId&&(state.meds.find(function(m){return m.id===editingId;})||{}).createdTime)||nowTimeStr()};
  if(!med.name||!med.dose){announce("Medication name and dose text are required.");return;}
  const i=editingId?state.meds.findIndex(function(m){return m.id===editingId;}):-1;
  if(i>=0)state.meds[i]=med;else state.meds.push(med); // never silently drop a save
  resetForm();
  save();render();announce("Saved "+med.name+".");
});
$("cancelEdit").addEventListener("click",resetForm);

$("toPatient").addEventListener("click",function(){state.mode="patient";save();render();$("exitPatient").focus();});
$("exitPatient").addEventListener("click",function(){state.mode="caregiver";save();render();$("toPatient").focus();});
$("patientTaken").addEventListener("click",function(){if(this.dataset.key)markDose(this.dataset.key,"taken");});
$("dirToggle").addEventListener("click",function(){
  state.dir=state.dir==="rtl"?"ltr":"rtl";save();render();
  announce(state.dir==="rtl"?"Right-to-left layout on.":"Left-to-right layout on.");
});
$("printReport").addEventListener("click",function(){renderReport();window.print();});

$("demoData").addEventListener("click",function(){
  if(state.meds.length&&!confirm("Add demo medications alongside your existing list?"))return;
  state.meds.push(
    {id:uid(),person:"Mum (demo)",name:"Demo Vitamin D",dose:"1 tablet",times:["08:00"],stock:24,lowThreshold:7,notes:"Demo entry — not a real prescription.",createdAt:dateKey(new Date()),createdTime:"00:00"},
    {id:uid(),person:"Dad (demo)",name:"Demo Blood-Pressure Tablet",dose:"1 tablet",times:["08:00","20:00"],stock:9,lowThreshold:10,notes:"Demo entry — shows a low-stock warning.",createdAt:dateKey(new Date()),createdTime:"00:00"});
  save();render();announce("Demo data added. Delete it any time.");
});
$("clearAll").addEventListener("click",function(){
  if(!confirm("Delete ALL medications and the taken/skipped log from this device? This cannot be undone."))return;
  state={meds:[],log:{},mode:"caregiver",dir:state.dir};
  notified.clear();resetForm();save();render();announce("All data cleared.");
});

$("exportBtn").addEventListener("click",function(){
  const blob=new Blob([JSON.stringify({app:"DoseMate",version:1,exportedAt:new Date().toISOString(),meds:state.meds,log:state.log},null,2)],{type:"application/json"});
  const a=document.createElement("a");a.href=URL.createObjectURL(blob);
  a.download="dosemate-backup-"+dateKey(new Date())+".json";a.click();
  setTimeout(function(){URL.revokeObjectURL(a.href);},1000);
});
$("importFile").addEventListener("change",function(){
  const file=this.files[0];if(!file)return;
  file.text().then(function(text){
    const data=JSON.parse(text);
    const clean=sanitizeState(data,dateKey(new Date()));
    if(!clean||(data.meds.length&&!clean.meds.length))throw new Error("bad file");
    if(!confirm("Replace current data with this backup ("+clean.meds.length+" medications)?"))return;
    state.meds=clean.meds;state.log=clean.log;notified.clear();resetForm();
    save();render();announce("Backup imported.");
  }).catch(function(){announce("That file is not a valid DoseMate backup.");});
  this.value="";
});

/* Notifications: best-effort while the app is open. PWA background
   notifications vary a lot by platform/browser — said plainly in the UI. */
$("notifyBtn").addEventListener("click",function(){
  if(!("Notification" in window)){announce("This browser does not support notifications.");return;}
  Notification.requestPermission().then(function(p){
    announce(p==="granted"?"Notifications allowed. DoseMate will remind you while it is open.":"Notifications not allowed ("+p+").");
    updateNotifyStatus();
  });
});
function updateNotifyStatus(){
  $("notifyStatus").textContent=("Notification" in window)
    ?"Notification permission: "+Notification.permission+". Reminders fire while DoseMate is open; background PWA notifications vary by platform and are not guaranteed — do not rely on them alone."
    :"Notifications are not supported in this browser.";
}
function checkDue(){
  if(!("Notification" in window)||Notification.permission!=="granted")return;
  const now=new Date(),today=dateKey(now);
  const nowMin=now.getHours()*60+now.getMinutes();
  scheduleForDate(state.meds,today,state.log).forEach(function(d){
    const dueMin=Number(d.time.slice(0,2))*60+Number(d.time.slice(3,5));
    // Fire at the due minute, or up to 30 minutes late if the tab was asleep
    // or throttled; older overdue doses stay visible in the app instead of
    // spamming notifications on open.
    if(d.status==="pending"&&nowMin>=dueMin&&nowMin-dueMin<=30&&!notified.has(d.key)){
      notified.add(d.key);
      const title="DoseMate reminder";
      const opts={body:d.time+" \u2014 "+d.name+" "+d.dose+(d.person?" for "+d.person:""),tag:d.key,icon:"icon-192.png"};
      if("serviceWorker" in navigator){
        navigator.serviceWorker.ready.then(function(reg){return reg.showNotification(title,opts);})
          .catch(function(){try{new Notification(title,opts);}catch(e){}});
      }else{try{new Notification(title,opts);}catch(e){}}
    }
  });
}
let lastRenderDate=dateKey(new Date());
setInterval(function(){
  checkDue();
  if(state.mode==="patient")renderPatient();
  else if(dateKey(new Date())!==lastRenderDate){lastRenderDate=dateKey(new Date());render();}
},30000);
window.addEventListener("beforeprint",renderReport);

/* Install prompt */
window.addEventListener("beforeinstallprompt",function(e){
  e.preventDefault();deferredInstall=e;$("installBtn").hidden=false;
});
$("installBtn").addEventListener("click",function(){
  if(!deferredInstall)return;
  deferredInstall.prompt();
  deferredInstall.userChoice.then(function(){deferredInstall=null;$("installBtn").hidden=true;});
});
window.addEventListener("appinstalled",function(){$("installBtn").hidden=true;announce("DoseMate installed.");});

if("serviceWorker" in navigator&&location.protocol.indexOf("http")===0){
  window.addEventListener("load",function(){navigator.serviceWorker.register("sw.js").catch(function(){});});
}
updateNotifyStatus();
render();
}
