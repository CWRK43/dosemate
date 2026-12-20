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

/* ---------- Internationalization (English / Persian) ----------
   UI strings only. User data (people, medications, log) is never translated
   or rewritten when the language changes. Persian strings intentionally
   contain no Latin text except the product name "DoseMate" (and {placeholders}). */
const STRINGS={
en:{
  metaTitle:"DoseMate — Family Medication Schedule",
  metaDescription:"DoseMate — a private, offline family medication schedule with caregiver mode, a large-type patient mode, stock counting and a printable doctor report. Reminder tool only, not medical advice.",
  brandTagline:"Family medication schedule",
  installApp:"Install app",
  patientMode:"Patient mode",
  caregiverMode:"Caregiver mode",
  language:"Language",
  languageSet:"Language set to English.",
  disclaimerStrong:"Reminder tool only — not medical advice.",
  disclaimerBody:"DoseMate does not check interactions or doses. Always follow your prescriber’s instructions, and ask a doctor or pharmacist if anything is unclear. In an emergency, contact local emergency services.",
  today:"Today",
  adherenceAria:"Adherence summary",
  adherenceNote:"Counts doses already due that were marked taken. It reflects what was recorded here, not proof a dose was swallowed.",
  medsStock:"Medications & stock",
  addMedication:"Add medication",
  editMedication:"Edit medication",
  fPerson:"Person (family member)",
  fPersonPh:"e.g. Mum",
  fName:"Medication name *",
  fNamePh:"e.g. Vitamin D",
  fDose:"Dose text *",
  fDosePh:"e.g. 1 tablet",
  fTimes:"Times per day (24-hour HH:MM, comma-separated) *",
  fTimesPh:"08:00, 20:00",
  fTimesHint:"Every day at these times. A dose earlier today than when you add this medication will not count as missed.",
  fStock:"Stock count (units; 1 used per dose taken)",
  fLow:"Low-stock warning at",
  fNotes:"Notes",
  fNotesPh:"e.g. with food — as instructed by the prescriber",
  saveMedication:"Save medication",
  cancelEdit:"Cancel edit",
  doctorReport:"Doctor report",
  reportIntro:"A printable summary to take to an appointment: medications, schedule, adherence and skipped / not-recorded doses.",
  printReport:"Print / save as PDF",
  dataH:"Reminders, backup & data",
  allowNotifications:"Allow notifications",
  exportBackup:"Export JSON backup",
  importBackup:"Import JSON backup",
  demoDataBtn:"Add demo data (labeled)",
  clearAllBtn:"Clear all data",
  dataNote:"Everything is stored only in this browser (localStorage) — no account, no server, no tracking. Export a backup before changing phones or clearing browser data. To install: use the Install button when it appears, or your browser menu → “Add to Home screen” / “Install app”.",
  footerNote:"DoseMate is a reminder and record-keeping tool only. It gives no medical advice and does not check drug interactions, doses or suitability. Always follow your prescriber’s instructions.",
  patientAria:"Patient mode",
  patientTaken:"I took it",
  patientDisclaimer1:"Reminder only — not medical advice.",
  patientDisclaimer2:"Follow your prescriber’s instructions.",
  saveError:"Could not save on this device (storage full or blocked).",
  noMedsYet:"No medications yet. Add one below, or load the clearly labeled demo data to explore.",
  noDosesToday:"No doses scheduled for today.",
  forPerson:"for {person}",
  taken:"Taken",
  skipped:"Skipped",
  takenAt:"Taken at {time}",
  skippedAt:"Skipped at {time}",
  dueNotRecorded:"Due — not recorded yet",
  skip:"Skip",
  undo:"Undo",
  last7:"Last 7 days: {text}",
  last30:"Last 30 days: {text}",
  adherenceNone:"No doses scheduled yet",
  adherenceText:"{percent} taken ({taken} of {scheduled} due doses; {skipped} skipped, {missed} not recorded)",
  lowStockBanner:"Low stock: {list}. Consider refilling in time.",
  lowStockItem:"{name} ({count} left)",
  nothingAdded:"Nothing added yet.",
  timesLabel:"Times: {times}",
  stockLabel:"Stock: {count}",
  daysLeftOne:" · about {n} day left at this schedule",
  daysLeftMany:" · about {n} days left at this schedule",
  lowStockWord:"low stock",
  refillLabel:"Refill +",
  refillAmountFor:"Refill amount for {name}",
  addStock:"Add stock",
  edit:"Edit",
  delete:"Delete",
  patientNone:"No medication scheduled.",
  patientAskCaregiver:"Ask your caregiver to add your schedule.",
  dueNow:"Due now",
  todayWord:"Today",
  nextDoseToday:"Next dose today",
  tomorrow:"Tomorrow",
  startsOn:"Starts {date}",
  allDoneToday:"All done for today.",
  patientFor:"For {person}",
  reportGenerated:"Generated {when} · DoseMate reminder log (recorded by the user/caregiver; not a medical record).",
  reportMeds:"Medications & schedule",
  reportNoMeds:"No medications recorded.",
  reportAdherence:"Adherence (doses marked taken)",
  reportMissed:"Skipped / not recorded, last 30 days ({count})",
  reportShowing60:"Showing the most recent 60.",
  reportNone:"None.",
  reportDisclaimer:"Reminder tool only — not medical advice. Always follow your prescriber’s instructions.",
  reportTimes:"times: {times}",
  reportStock:"stock: {count}",
  statusSkippedWord:"skipped",
  statusNotRecordedWord:"not recorded",
  undone:"Undone.",
  markedTaken:"Marked as taken.",
  markedSkipped:"Marked as skipped.",
  deleteConfirm:"Delete “{name}”? Its schedule and its taken/skipped log on this device will be removed, and it will no longer appear in adherence or the doctor report.",
  deleted:"Deleted.",
  refillUpdated:"Stock updated for {name}.",
  refillEnterAmount:"Enter a refill amount above zero.",
  timesError:"Enter times as 24-hour HH:MM, separated by commas — for example 08:00, 20:00.",
  nameDoseRequired:"Medication name and dose text are required.",
  savedMed:"Saved {name}.",
  demoConfirm:"Add demo medications alongside your existing list?",
  demoPersonMum:"Mum (demo)",
  demoNameVitD:"Demo Vitamin D",
  demoDose:"1 tablet",
  demoNotesVitD:"Demo entry — not a real prescription.",
  demoPersonDad:"Dad (demo)",
  demoNameBP:"Demo Blood-Pressure Tablet",
  demoNotesBP:"Demo entry — shows a low-stock warning.",
  demoAdded:"Demo data added. Delete it any time.",
  clearConfirm:"Delete ALL medications and the taken/skipped log from this device? This cannot be undone.",
  clearedAll:"All data cleared.",
  importConfirm:"Replace current data with this backup ({count} medications)?",
  importDone:"Backup imported.",
  importInvalid:"That file is not a valid DoseMate backup.",
  notifyUnsupported:"This browser does not support notifications.",
  notifyAllowed:"Notifications allowed. DoseMate will remind you while it is open.",
  notifyNotAllowed:"Notifications not allowed ({permission}).",
  notifyStatus:"Notification permission: {permission}. Reminders fire while DoseMate is open; background notifications vary by platform and are not guaranteed — do not rely on them alone.",
  notifyStatusUnsupported:"Notifications are not supported in this browser.",
  permGranted:"granted",
  permDenied:"denied",
  permDefault:"not asked yet",
  notifyTitle:"DoseMate reminder",
  notifyBody:"{time} — {name} {dose}",
  installed:"DoseMate installed."
},
fa:{
  metaTitle:"DoseMate — زمان‌بندی داروی خانواده",
  metaDescription:"DoseMate — زمان‌بندی خصوصی و آفلاین داروی خانواده با حالت مراقب، حالت بیمار با خط درشت، شمارش موجودی و گزارش قابل چاپ برای پزشک. فقط ابزار یادآوری است، نه توصیهٔ پزشکی.",
  brandTagline:"زمان‌بندی داروی خانواده",
  installApp:"نصب برنامه",
  patientMode:"حالت بیمار",
  caregiverMode:"حالت مراقب",
  language:"زبان",
  languageSet:"زبان روی فارسی تنظیم شد.",
  disclaimerStrong:"فقط ابزار یادآوری است، نه توصیهٔ پزشکی.",
  disclaimerBody:"DoseMate تداخل دارویی یا مقدار مصرف را بررسی نمی‌کند. همیشه دستور تجویزکننده را دنبال کنید و اگر چیزی روشن نیست از پزشک یا داروساز بپرسید. در وضعیت اضطراری با خدمات اضطراری محلی تماس بگیرید.",
  today:"امروز",
  adherenceAria:"خلاصهٔ پایبندی به مصرف",
  adherenceNote:"دوزهای سررسیده‌ای را می‌شمارد که خورده‌شده ثبت شده‌اند. این فقط نشان می‌دهد اینجا چه چیزی ثبت شده است، نه اینکه ثابت کند دوز واقعاً خورده شده است.",
  medsStock:"داروها و موجودی",
  addMedication:"افزودن دارو",
  editMedication:"ویرایش دارو",
  fPerson:"شخص (عضو خانواده)",
  fPersonPh:"مثلاً مامان",
  fName:"نام دارو *",
  fNamePh:"مثلاً ویتامین دی",
  fDose:"متن مقدار مصرف *",
  fDosePh:"مثلاً ۱ قرص",
  fTimes:"ساعت‌های مصرف در روز (قالب ۲۴ساعته، جداشده با ویرگول) *",
  fTimesPh:"۰۸:۰۰، ۲۰:۰۰",
  fTimesHint:"هر روز در همین ساعت‌ها. دوزی که امروز پیش از افزودن این دارو سررسیده باشد، ازدست‌رفته حساب نمی‌شود.",
  fStock:"موجودی (تعداد واحد؛ هر دوز خورده‌شده یک واحد کم می‌کند)",
  fLow:"هشدار موجودی کم در تعداد",
  fNotes:"یادداشت",
  fNotesPh:"مثلاً همراه غذا، طبق دستور تجویزکننده",
  saveMedication:"ذخیرهٔ دارو",
  cancelEdit:"لغو ویرایش",
  doctorReport:"گزارش پزشک",
  reportIntro:"خلاصه‌ای قابل چاپ برای بردن به نوبت پزشک: داروها، زمان‌بندی، پایبندی به مصرف و دوزهای ردشده یا ثبت‌نشده.",
  printReport:"چاپ / ذخیره به‌صورت پی‌دی‌اف",
  dataH:"یادآوری، نسخهٔ پشتیبان و داده‌ها",
  allowNotifications:"اجازهٔ اعلان‌ها",
  exportBackup:"برون‌بری نسخهٔ پشتیبان",
  importBackup:"درون‌بری نسخهٔ پشتیبان",
  demoDataBtn:"افزودن دادهٔ نمایشی (برچسب‌دار)",
  clearAllBtn:"پاک‌کردن همهٔ داده‌ها",
  dataNote:"همه‌چیز فقط در همین مرورگر ذخیره می‌شود؛ بدون حساب کاربری، بدون سرور و بدون ردیابی. پیش از تعویض گوشی یا پاک‌کردن داده‌های مرورگر، نسخهٔ پشتیبان بگیرید. برای نصب، وقتی دکمهٔ نصب ظاهر شد از آن استفاده کنید یا از منوی مرورگر گزینهٔ افزودن به صفحهٔ اصلی یا نصب برنامه را بزنید.",
  footerNote:"DoseMate فقط ابزار یادآوری و ثبت است. هیچ توصیهٔ پزشکی نمی‌دهد و تداخل دارویی، مقدار مصرف یا مناسب‌بودن دارو را بررسی نمی‌کند. همیشه دستور تجویزکننده را دنبال کنید.",
  patientAria:"حالت بیمار",
  patientTaken:"خوردم",
  patientDisclaimer1:"فقط یادآوری است، نه توصیهٔ پزشکی.",
  patientDisclaimer2:"دستور تجویزکننده را دنبال کنید.",
  saveError:"ذخیره روی این دستگاه ممکن نشد (حافظه پر است یا دسترسی بسته شده است).",
  noMedsYet:"هنوز دارویی ثبت نشده است. در ادامه یک دارو بیفزایید یا دادهٔ نمایشیِ برچسب‌دار را برای آشنایی بارگذاری کنید.",
  noDosesToday:"برای امروز دوزی زمان‌بندی نشده است.",
  forPerson:"برای {person}",
  taken:"خورده شد",
  skipped:"رد شد",
  takenAt:"ساعت {time} خورده شد",
  skippedAt:"ساعت {time} رد شد",
  dueNotRecorded:"سررسیده است و هنوز ثبت نشده",
  skip:"رد کردن",
  undo:"بازگرداندن",
  last7:"۷ روز گذشته: {text}",
  last30:"۳۰ روز گذشته: {text}",
  adherenceNone:"هنوز دوزی زمان‌بندی نشده است",
  adherenceText:"{percent} خورده‌شده ({taken} از {scheduled} دوز سررسیده؛ {skipped} ردشده، {missed} ثبت‌نشده)",
  lowStockBanner:"موجودی کم است: {list}. به‌موقع برای تأمین دوباره اقدام کنید.",
  lowStockItem:"{name} ({count} عدد باقی مانده)",
  nothingAdded:"هنوز چیزی افزوده نشده است.",
  timesLabel:"ساعت‌ها: {times}",
  stockLabel:"موجودی: {count}",
  daysLeftOne:" · با این زمان‌بندی حدود {n} روز دیگر موجودی هست",
  daysLeftMany:" · با این زمان‌بندی حدود {n} روز دیگر موجودی هست",
  lowStockWord:"موجودی کم",
  refillLabel:"تجدید موجودی +",
  refillAmountFor:"مقدار تجدید موجودی برای {name}",
  addStock:"افزودن به موجودی",
  edit:"ویرایش",
  delete:"حذف",
  patientNone:"دارویی زمان‌بندی نشده است.",
  patientAskCaregiver:"از مراقبتان بخواهید زمان‌بندی‌تان را بیفزاید.",
  dueNow:"همین حالا نوبت آن است",
  todayWord:"امروز",
  nextDoseToday:"دوز بعدی امروز",
  tomorrow:"فردا",
  startsOn:"شروع از {date}",
  allDoneToday:"برای امروز همه انجام شد.",
  patientFor:"برای {person}",
  reportGenerated:"تولیدشده در {when} · دفتر ثبت یادآوری DoseMate (ثبت‌شده توسط کاربر یا مراقب؛ پروندهٔ پزشکی نیست).",
  reportMeds:"داروها و زمان‌بندی",
  reportNoMeds:"دارویی ثبت نشده است.",
  reportAdherence:"پایبندی به مصرف (دوزهای خورده‌شدهٔ ثبت‌شده)",
  reportMissed:"ردشده یا ثبت‌نشده در ۳۰ روز گذشته ({count})",
  reportShowing60:"۶۰ مورد اخیر نمایش داده می‌شود.",
  reportNone:"هیچ‌کدام.",
  reportDisclaimer:"فقط ابزار یادآوری است، نه توصیهٔ پزشکی. همیشه دستور تجویزکننده را دنبال کنید.",
  reportTimes:"ساعت‌ها: {times}",
  reportStock:"موجودی: {count}",
  statusSkippedWord:"ردشده",
  statusNotRecordedWord:"ثبت‌نشده",
  undone:"بازگردانده شد.",
  markedTaken:"خورده‌شده ثبت شد.",
  markedSkipped:"ردشده ثبت شد.",
  deleteConfirm:"«{name}» حذف شود؟ زمان‌بندی و دفتر ثبت خورده‌شده و ردشدهٔ آن روی این دستگاه پاک می‌شود و دیگر در پایبندی به مصرف و گزارش پزشک نمی‌آید.",
  deleted:"حذف شد.",
  refillUpdated:"موجودی {name} به‌روز شد.",
  refillEnterAmount:"مقدار تجدید موجودی را بزرگ‌تر از صفر وارد کنید.",
  timesError:"ساعت‌ها را در قالب ۲۴ساعته و جداشده با ویرگول وارد کنید؛ مثلاً ۰۸:۰۰، ۲۰:۰۰.",
  nameDoseRequired:"نام دارو و متن مقدار مصرف لازم است.",
  savedMed:"{name} ذخیره شد.",
  demoConfirm:"داروهای نمایشی در کنار فهرست فعلی شما افزوده شوند؟",
  demoPersonMum:"مامان (نمایشی)",
  demoNameVitD:"ویتامین دی نمایشی",
  demoDose:"۱ قرص",
  demoNotesVitD:"مورد نمایشی است، نسخهٔ واقعی نیست.",
  demoPersonDad:"بابا (نمایشی)",
  demoNameBP:"قرص فشار خون نمایشی",
  demoNotesBP:"مورد نمایشی است و هشدار موجودی کم را نشان می‌دهد.",
  demoAdded:"دادهٔ نمایشی افزوده شد. هر وقت خواستید حذفش کنید.",
  clearConfirm:"همهٔ داروها و دفتر ثبت خورده‌شده و ردشده از این دستگاه پاک شود؟ این کار برگشت‌پذیر نیست.",
  clearedAll:"همهٔ داده‌ها پاک شد.",
  importConfirm:"دادهٔ فعلی با این نسخهٔ پشتیبان جایگزین شود ({count} دارو)؟",
  importDone:"نسخهٔ پشتیبان درون‌بری شد.",
  importInvalid:"این پرونده نسخهٔ پشتیبان معتبر DoseMate نیست.",
  notifyUnsupported:"این مرورگر از اعلان پشتیبانی نمی‌کند.",
  notifyAllowed:"اعلان‌ها اجازه داده شد. تا وقتی DoseMate باز است یادآوری می‌کند.",
  notifyNotAllowed:"اعلان‌ها اجازه داده نشد ({permission}).",
  notifyStatus:"اجازهٔ اعلان: {permission}. یادآوری‌ها وقتی DoseMate باز است اجرا می‌شوند؛ اعلان پس‌زمینه بسته به سکو و مرورگر فرق می‌کند و تضمین‌شده نیست، پس فقط به آن تکیه نکنید.",
  notifyStatusUnsupported:"اعلان در این مرورگر پشتیبانی نمی‌شود.",
  permGranted:"اجازه داده شده",
  permDenied:"رد شده",
  permDefault:"هنوز پرسیده نشده",
  notifyTitle:"یادآور DoseMate",
  notifyBody:"ساعت {time} — {name} {dose}",
  installed:"DoseMate نصب شد."
}
};

/* Initial language: the stored choice wins; otherwise a Persian browser
   language selects Persian, everything else English. */
function detectLang(stored,browserLang){
  if(stored==="fa"||stored==="en")return stored;
  return /^fa\b/i.test(String(browserLang||""))?"fa":"en";
}
const FA_DIGITS="۰۱۲۳۴۵۶۷۸۹";
function toFaDigits(s){return String(s).replace(/[0-9]/g,function(c){return FA_DIGITS[Number(c)];});}
/* Accept Persian/Arabic-Indic digits typed by the user (times, counts). */
function normalizeDigits(s){
  return String(s==null?"":s)
    .replace(/[۰-۹]/g,function(c){return String(FA_DIGITS.indexOf(c));})
    .replace(/[٠-٩]/g,function(c){return String("٠١٢٣٤٥٦٧٨٩".indexOf(c));});
}

const Pure={pad2:pad2,dateKey:dateKey,addDays:addDays,isValidTime:isValidTime,doseKey:doseKey,
  scheduleForDate:scheduleForDate,adherence:adherence,missedDoses:missedDoses,
  stockDaysEstimate:stockDaysEstimate,isLowStock:isLowStock,nextDose:nextDose,
  isValidDateKey:isValidDateKey,sanitizeState:sanitizeState,stockTransition:stockTransition,purgeLogForMed:purgeLogForMed,STRINGS:STRINGS,detectLang:detectLang,toFaDigits:toFaDigits,normalizeDigits:normalizeDigits};
if(typeof module!=="undefined"&&module.exports){module.exports=Pure;}

/* ---------- Browser app ---------- */
if(typeof document!=="undefined"){
const LS_KEY="dosemate.v1";           /* health data: people, meds, log (unchanged) */
const LANG_KEY="dosemate.lang.v1";    /* language choice only, kept separate so
                                         switching/clearing never touches health data */
let lang=detectLang(readLang(),(navigator.languages&&navigator.languages[0])||navigator.language);
let state=load();
let editingId=null;
let deferredInstall=null;
const notified=new Set();

function readLang(){try{return localStorage.getItem(LANG_KEY);}catch(e){return null;}}
function load(){
  try{const raw=localStorage.getItem(LS_KEY);if(raw){const s=JSON.parse(raw);
    const clean=sanitizeState(s,dateKey(new Date()));
    if(clean)return {meds:clean.meds,log:clean.log,mode:s.mode==="patient"?"patient":"caregiver"};}}catch(e){}
  return {meds:[],log:{},mode:"caregiver"};
}
function save(){try{localStorage.setItem(LS_KEY,JSON.stringify(state));}catch(e){announce(t("saveError"));}}
function $(id){return document.getElementById(id);}
function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];});}
/* Translate a UI string. {placeholders} are filled from vars as-is: callers
   pass esc()-escaped values when the result goes into innerHTML/attributes,
   and raw values for textContent/confirm/announce. Templates are ours. */
function t(key,vars){
  let s=(STRINGS[lang]&&STRINGS[lang][key])||STRINGS.en[key]||key;
  if(vars)Object.keys(vars).forEach(function(k){s=s.split("{"+k+"}").join(String(vars[k]));});
  return s;
}
let toastTimer=null;
function announce(msg){
  const el=$("live");if(el)el.textContent=msg;
  const toast=$("toast"); // visible too: a screen-reader-only message hides errors from sighted users
  if(toast){toast.textContent=msg;toast.hidden=false;
    clearTimeout(toastTimer);toastTimer=setTimeout(function(){toast.hidden=true;},6000);}
}
function uid(){return "m"+Date.now().toString(36)+Math.random().toString(36).slice(2,8);}
function nowTimeStr(){const n=new Date();return pad2(n.getHours())+":"+pad2(n.getMinutes());}
/* Display formatting only — stored times/dates stay "HH:MM"/"YYYY-MM-DD". */
function fmtNum(n){const s=Number(n).toLocaleString("en-US");return lang==="fa"?toFaDigits(s).replace(/,/g,"٬"):s;}
function fmtPercent(n){return lang==="fa"?toFaDigits(n)+"٪":n+"%";}
function fmtTime(t){return lang==="fa"?toFaDigits(t):t;} // 24h clock, unambiguous for medication times
function fmtTimes(times){return (times||[]).map(fmtTime).join(lang==="fa"?"، ":", ");}
function fmtStamp(iso){if(!iso)return "";const d=new Date(iso);return isNaN(d)?"":fmtTime(pad2(d.getHours())+":"+pad2(d.getMinutes()));}
function fmtDateLong(d){
  return d.toLocaleDateString(lang==="fa"?"fa-IR":"en-US",{weekday:"long",year:"numeric",month:"long",day:"numeric"});
}
function fmtDateKey(key){ // report/patient dates: Jalali in Persian, ISO-like in English
  if(lang!=="fa")return key;
  return parseDateKey(key).toLocaleDateString("fa-IR",{year:"numeric",month:"long",day:"numeric"});
}
function fmtDateTime(d){
  return lang==="fa"
    ? d.toLocaleString("fa-IR",{year:"numeric",month:"long",day:"numeric",hour:"2-digit",minute:"2-digit",hour12:false})
    : d.toLocaleString();
}

/* Apply the language to the static shell: lang/dir, title, meta, every
   data-i18n text/placeholder/aria-label, and the EN/فارسی switch state. */
function applyLang(){
  document.documentElement.lang=lang;
  document.documentElement.dir=lang==="fa"?"rtl":"ltr";
  document.title=t("metaTitle");
  const meta=document.querySelector('meta[name="description"]');
  if(meta)meta.setAttribute("content",t("metaDescription"));
  document.querySelectorAll("[data-i18n]").forEach(function(el){
    if(el.id==="formTitle")return; // add/edit title is state-dependent; set below
    el.textContent=t(el.getAttribute("data-i18n"));
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach(function(el){
    el.setAttribute("placeholder",t(el.getAttribute("data-i18n-placeholder")));
  });
  document.querySelectorAll("[data-i18n-aria]").forEach(function(el){
    el.setAttribute("aria-label",t(el.getAttribute("data-i18n-aria")));
  });
  document.querySelectorAll("[data-lang]").forEach(function(btn){
    btn.setAttribute("aria-pressed",btn.getAttribute("data-lang")===lang?"true":"false");
  });
  $("formTitle").textContent=t(editingId?"editMedication":"addMedication");
  $("patientTaken").textContent=t("patientTaken");
  // Editable numeric fields show the current language's digits.
  ["fStock","fLow"].forEach(function(id){
    const el=$(id);const n=Number(normalizeDigits(el.value));
    if(el.value!==""&&isFinite(n))el.value=fmtNum(n).replace(/,/g,"").replace(/٬/g,"");
  });
  const timesEl=$("fTimes");
  if(timesEl.value)timesEl.value=lang==="fa"?toFaDigits(timesEl.value).replace(/,/g,"،"):normalizeDigits(timesEl.value).replace(/،/g,",");
}
function setLang(next){
  if(next!=="en"&&next!=="fa")return;
  lang=next;
  try{localStorage.setItem(LANG_KEY,lang);}catch(e){}
  lastPatientHTML=null; // force patient view to re-render in the new language
  applyLang();updateNotifyStatus();render();
  announce(t("languageSet"));
}
document.querySelectorAll("[data-lang]").forEach(function(btn){
  btn.addEventListener("click",function(){setLang(btn.getAttribute("data-lang"));});
});

function render(){
  document.body.classList.toggle("patient",state.mode==="patient");
  $("caregiverView").hidden=state.mode!=="caregiver";
  $("patientView").hidden=state.mode!=="patient";
  renderReport(); // keep the printable report fresh even in patient mode
  if(state.mode==="patient")renderPatient();else{renderToday();renderMeds();}
}

function adherenceText(a){
  if(a.percent===null)return t("adherenceNone");
  return t("adherenceText",{percent:fmtPercent(a.percent),taken:fmtNum(a.taken),
    scheduled:fmtNum(a.scheduled),skipped:fmtNum(a.skipped),missed:fmtNum(a.missed)});
}
function renderToday(){
  const today=dateKey(new Date());
  $("todayDate").textContent=fmtDateLong(new Date());
  const doses=scheduleForDate(state.meds,today,state.log);
  const list=$("todayList");
  if(!state.meds.length){list.innerHTML='<p class="empty">'+esc(t("noMedsYet"))+'</p>';}
  else if(!doses.length){list.innerHTML='<p class="empty">'+esc(t("noDosesToday"))+'</p>';}
  else list.innerHTML=doses.map(function(d){
    const overdue=d.status==="pending"&&d.time<nowTimeStr();
    return '<article class="dose '+(d.status)+(overdue?" overdue":"")+'">'+
      '<div class="dose-main"><span class="dose-time">'+esc(fmtTime(d.time))+'</span>'+
      '<span class="dose-name" dir="auto">'+esc(d.name)+'</span>'+
      '<span class="dose-detail" dir="auto">'+esc(d.dose)+(d.person?' · '+esc(t("forPerson",{person:d.person})):"")+'</span>'+
      (d.notes?'<span class="dose-notes" dir="auto">'+esc(d.notes)+'</span>':"")+
      (d.status!=="pending"?'<span class="dose-status">'+esc(d.at?t(d.status==="taken"?"takenAt":"skippedAt",{time:fmtStamp(d.at)}):t(d.status==="taken"?"taken":"skipped"))+'</span>':
        (overdue?'<span class="dose-status warn">'+esc(t("dueNotRecorded"))+'</span>':""))+
      '</div><div class="dose-actions">'+
      (d.status==="pending"
        ? '<button type="button" class="btn taken" data-act="taken" data-key="'+esc(d.key)+'">'+esc(t("taken"))+'</button>'+
          '<button type="button" class="btn skip" data-act="skipped" data-key="'+esc(d.key)+'">'+esc(t("skip"))+'</button>'
        : '<button type="button" class="btn ghost" data-act="undo" data-key="'+esc(d.key)+'">'+esc(t("undo"))+'</button>')+
      '</div></article>';
  }).join("");
  const a7=adherence(state.meds,state.log,today,7,nowTimeStr());
  const a30=adherence(state.meds,state.log,today,30,nowTimeStr());
  $("adh7").textContent=t("last7",{text:adherenceText(a7)});
  $("adh30").textContent=t("last30",{text:adherenceText(a30)});
  const low=state.meds.filter(isLowStock);
  $("lowStockBanner").hidden=!low.length;
  if(low.length)$("lowStockBanner").textContent=t("lowStockBanner",{list:low.map(function(m){
    return t("lowStockItem",{name:m.name,count:fmtNum(m.stock)});}).join(lang==="fa"?"، ":", ")});
}

function renderMeds(){
  const wrap=$("medList");
  if(!state.meds.length){wrap.innerHTML='<p class="empty">'+esc(t("nothingAdded"))+'</p>';return;}
  wrap.innerHTML=state.meds.map(function(m){
    const days=stockDaysEstimate(m),low=isLowStock(m);
    return '<article class="med'+(low?" low":"")+'"><div class="med-main">'+
      '<h3 dir="auto">'+esc(m.name)+'</h3>'+
      '<p dir="auto">'+esc(m.dose)+(m.person?' · '+esc(t("forPerson",{person:m.person})):"")+'</p>'+
      '<p>'+esc(t("timesLabel",{times:fmtTimes(m.times)||"—"}))+'</p>'+
      '<p>'+t("stockLabel",{count:"<strong>"+esc(fmtNum(m.stock))+"</strong>"})+
      (days!==null?esc(t(days===1?"daysLeftOne":"daysLeftMany",{n:fmtNum(days)})):"")+
      (low?' · <span class="warn">'+esc(t("lowStockWord"))+'</span>':"")+'</p>'+
      (m.notes?'<p dir="auto">'+esc(m.notes)+'</p>':"")+'</div>'+
      '<div class="med-actions">'+
      '<label class="refill">'+esc(t("refillLabel"))+'<input type="text" inputmode="numeric" autocomplete="off" value="'+esc(fmtNum(30))+'" data-refill-for="'+esc(m.id)+'" aria-label="'+esc(t("refillAmountFor",{name:m.name}))+'"></label>'+
      '<button type="button" class="btn ghost" data-act="refill" data-id="'+esc(m.id)+'">'+esc(t("addStock"))+'</button>'+
      '<button type="button" class="btn ghost" data-act="edit" data-id="'+esc(m.id)+'">'+esc(t("edit"))+'</button>'+
      '<button type="button" class="btn danger" data-act="delete" data-id="'+esc(m.id)+'">'+esc(t("delete"))+'</button>'+
      '</div></article>';
  }).join("");
}

let lastPatientHTML=null;
function renderPatient(){
  const next=nextDose(state.meds,state.log,new Date());
  const box=$("patientNext"),btn=$("patientTaken");
  if(!next){
    const html='<p class="patient-none">'+esc(t("patientNone"))+'</p><p class="patient-sub">'+esc(t("patientAskCaregiver"))+'</p>';
    if(html!==lastPatientHTML){box.innerHTML=html;lastPatientHTML=html;}
    btn.hidden=true;delete btn.dataset.key;return;
  }
  const due=next.when==="overdue"||(next.when==="today"&&next.time<=nowTimeStr());
  const label=next.when==="overdue"?t("dueNow"):next.when==="today"?(due?t("todayWord"):t("nextDoseToday"))
    :next.when==="tomorrow"?t("tomorrow"):t("startsOn",{date:fmtDateKey(next.date)});
  let html='<p class="patient-when">'+esc(label)+' \u00b7 '+esc(fmtTime(next.time))+'</p>'+
    '<p class="patient-name" dir="auto">'+esc(next.name)+'</p>'+
    '<p class="patient-dose" dir="auto">'+esc(next.dose)+'</p>'+
    (next.person?'<p class="patient-sub" dir="auto">'+esc(t("patientFor",{person:next.person}))+'</p>':"")+
    (next.notes?'<p class="patient-sub" dir="auto">'+esc(next.notes)+'</p>':"");
  if(next.when==="tomorrow"||next.when==="future") // all of today's doses recorded
    html='<p class="patient-none">'+esc(t("allDoneToday"))+'</p>'+html;
  // Only touch the DOM when something changed, so the 30s refresh does not
  // make screen readers re-announce the same dose or steal focus.
  if(html!==lastPatientHTML){box.innerHTML=html;lastPatientHTML=html;}
  // Never offer "I took it" before the dose is due: marking a future dose
  // taken early invites a double dose later.
  btn.hidden=!due;
  if(due){btn.dataset.key=next.key;btn.textContent=t("patientTaken");}
  else delete btn.dataset.key;
}

function renderReport(){
  const today=dateKey(new Date());
  const a7=adherence(state.meds,state.log,today,7,nowTimeStr());
  const a30=adherence(state.meds,state.log,today,30,nowTimeStr());
  const missed=missedDoses(state.meds,state.log,today,30,nowTimeStr());
  $("reportBody").innerHTML=
    '<p>'+esc(t("reportGenerated",{when:fmtDateTime(new Date())}))+'</p>'+
    '<h3>'+esc(t("reportMeds"))+'</h3>'+
    (state.meds.length?'<ul>'+state.meds.map(function(m){
      return '<li><span dir="auto"><strong>'+esc(m.name)+'</strong> — '+esc(m.dose)+'</span>'+
      (m.person?' · '+esc(t("forPerson",{person:m.person})):"")+
      ' · '+esc(t("reportTimes",{times:fmtTimes(m.times)}))+
      ' · '+esc(t("reportStock",{count:fmtNum(m.stock)}))+
      (m.notes?' · <span dir="auto">'+esc(m.notes)+'</span>':"")+'</li>';}).join("")+'</ul>'
      :'<p>'+esc(t("reportNoMeds"))+'</p>')+
    '<h3>'+esc(t("reportAdherence"))+'</h3><p>'+esc(t("last7",{text:adherenceText(a7)}))+'<br>'+esc(t("last30",{text:adherenceText(a30)}))+'</p>'+
    '<h3>'+esc(t("reportMissed",{count:fmtNum(missed.length)}))+'</h3>'+
    (missed.length?'<ul>'+missed.slice(-60).map(function(d){
      return '<li>'+esc(fmtDateKey(d.date))+' '+esc(fmtTime(d.time))+' — <span dir="auto">'+esc(d.name)+' '+esc(d.dose)+'</span> ('+esc(t(d.status==="skipped"?"statusSkippedWord":"statusNotRecordedWord"))+')</li>';}).join("")+'</ul>'
      +(missed.length>60?'<p>'+esc(t("reportShowing60"))+'</p>':""):'<p>'+esc(t("reportNone"))+'</p>')+
    '<p class="disclaimer">'+esc(t("reportDisclaimer"))+'</p>';
}

/* ----- Actions ----- */
function markDose(key,status){
  const parts=key.split("|");const medId=parts[1];
  const med=state.meds.find(function(m){return m.id===medId;});
  const prev=state.log[key];
  const tr=stockTransition(prev,status,med?med.stock:0);
  if(tr.delta)adjustStock(medId,tr.delta);
  if(status==="undo"){delete state.log[key];announce(t("undone"));}
  else{
    state.log[key]={status:status,at:new Date().toISOString(),stockApplied:tr.applied};
    announce(t(status==="taken"?"markedTaken":"markedSkipped"));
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
    if(med&&confirm(t("deleteConfirm",{name:med.name}))){
      state.meds=state.meds.filter(function(m){return m.id!==med.id;});
      state.log=purgeLogForMed(state.log,med.id);
      if(editingId===med.id)resetForm();
      save();render();announce(t("deleted"));}
  }else if(act==="edit"){
    const med=state.meds.find(function(m){return m.id===btn.dataset.id;});if(!med)return;
    editingId=med.id;
    $("fPerson").value=med.person||"";$("fName").value=med.name||"";$("fDose").value=med.dose||"";
    $("fTimes").value=fmtTimes(med.times);$("fStock").value=fmtNum(med.stock).replace(/,/g,"").replace(/٬/g,"");
    $("fLow").value=fmtNum(med.lowThreshold).replace(/,/g,"").replace(/٬/g,"");
    $("fNotes").value=med.notes||"";$("formTitle").textContent=t("editMedication");$("cancelEdit").hidden=false;
    $("medForm").scrollIntoView({behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"});$("fName").focus();
  }else if(act==="refill"){
    const input=document.querySelector('[data-refill-for="'+CSS.escape(btn.dataset.id)+'"]');
    const n=Math.floor(Number(normalizeDigits(input&&input.value).replace(/[,٬\s]/g,"")));
    const med=state.meds.find(function(m){return m.id===btn.dataset.id;});
    if(med&&n>0){med.stock=Math.min(999999,Number(med.stock||0)+n);save();render();announce(t("refillUpdated",{name:med.name}));}
    else announce(t("refillEnterAmount"));
  }
});

function resetForm(){
  editingId=null;$("medForm").reset();
  $("fStock").value=fmtNum(30);$("fLow").value=fmtNum(7);
  $("formTitle").textContent=t("addMedication");$("cancelEdit").hidden=true;
}
$("medForm").addEventListener("submit",function(e){
  e.preventDefault();
  const times=normalizeDigits($("fTimes").value).split(/[,\s،]+/).map(function(s){return s.trim();}).filter(Boolean);
  const bad=times.filter(function(x){return !isValidTime(x);});
  if(!times.length||bad.length){announce(t("timesError"));$("fTimes").focus();return;}
  const med={id:editingId||uid(),person:$("fPerson").value.trim(),name:$("fName").value.trim(),
    dose:$("fDose").value.trim(),times:Array.from(new Set(times)).sort(),
    stock:cleanCount(normalizeDigits($("fStock").value).replace(/[,٬\s]/g,"")),
    lowThreshold:cleanCount(normalizeDigits($("fLow").value).replace(/[,٬\s]/g,"")),
    notes:$("fNotes").value.trim().slice(0,500),
    createdAt:(editingId&&(state.meds.find(function(m){return m.id===editingId;})||{}).createdAt)||dateKey(new Date()),
    createdTime:(editingId&&(state.meds.find(function(m){return m.id===editingId;})||{}).createdTime)||nowTimeStr()};
  if(!med.name||!med.dose){announce(t("nameDoseRequired"));return;}
  const i=editingId?state.meds.findIndex(function(m){return m.id===editingId;}):-1;
  if(i>=0)state.meds[i]=med;else state.meds.push(med); // never silently drop a save
  resetForm();
  save();render();announce(t("savedMed",{name:med.name}));
});
$("cancelEdit").addEventListener("click",resetForm);

$("toPatient").addEventListener("click",function(){state.mode="patient";save();render();$("exitPatient").focus();});
$("exitPatient").addEventListener("click",function(){state.mode="caregiver";save();render();$("toPatient").focus();});
$("patientTaken").addEventListener("click",function(){if(this.dataset.key)markDose(this.dataset.key,"taken");});
$("printReport").addEventListener("click",function(){renderReport();window.print();});

$("demoData").addEventListener("click",function(){
  if(state.meds.length&&!confirm(t("demoConfirm")))return;
  state.meds.push(
    {id:uid(),person:t("demoPersonMum"),name:t("demoNameVitD"),dose:t("demoDose"),times:["08:00"],stock:24,lowThreshold:7,notes:t("demoNotesVitD"),createdAt:dateKey(new Date()),createdTime:"00:00"},
    {id:uid(),person:t("demoPersonDad"),name:t("demoNameBP"),dose:t("demoDose"),times:["08:00","20:00"],stock:9,lowThreshold:10,notes:t("demoNotesBP"),createdAt:dateKey(new Date()),createdTime:"00:00"});
  save();render();announce(t("demoAdded"));
});
$("clearAll").addEventListener("click",function(){
  if(!confirm(t("clearConfirm")))return;
  state={meds:[],log:{},mode:"caregiver"}; // language choice (separate key) is kept
  notified.clear();resetForm();save();render();announce(t("clearedAll"));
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
    if(!confirm(t("importConfirm",{count:fmtNum(clean.meds.length)})))return;
    state.meds=clean.meds;state.log=clean.log;notified.clear();resetForm();
    save();render();announce(t("importDone"));
  }).catch(function(){announce(t("importInvalid"));});
  this.value="";
});

/* Notifications: best-effort while the app is open. PWA background
   notifications vary a lot by platform/browser — said plainly in the UI. */
function permWord(p){
  return t(p==="granted"?"permGranted":p==="denied"?"permDenied":"permDefault");
}
$("notifyBtn").addEventListener("click",function(){
  if(!("Notification" in window)){announce(t("notifyUnsupported"));return;}
  Notification.requestPermission().then(function(p){
    announce(p==="granted"?t("notifyAllowed"):t("notifyNotAllowed",{permission:permWord(p)}));
    updateNotifyStatus();
  });
});
function updateNotifyStatus(){
  $("notifyStatus").textContent=("Notification" in window)
    ?t("notifyStatus",{permission:permWord(Notification.permission)})
    :t("notifyStatusUnsupported");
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
      const title=t("notifyTitle");
      const opts={body:t("notifyBody",{time:fmtTime(d.time),name:d.name,dose:d.dose})+(d.person?" "+t("forPerson",{person:d.person}):""),tag:d.key,icon:"icon-192.png"};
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
window.addEventListener("appinstalled",function(){$("installBtn").hidden=true;announce(t("installed"));});

if("serviceWorker" in navigator&&location.protocol.indexOf("http")===0){
  window.addEventListener("load",function(){navigator.serviceWorker.register("sw.js").catch(function(){});});
}
applyLang();
updateNotifyStatus();
render();
}
