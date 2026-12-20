"use strict";
/* Translation coverage guards: English/Persian parity, no leftover English
   in Persian UI strings, language choice stored apart from health data. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const P = require("../app.js");

const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const { en, fa } = P.STRINGS;

test("en/fa string tables have identical, non-empty keys and placeholders", () => {
  assert.deepEqual(Object.keys(fa).sort(), Object.keys(en).sort());
  assert.ok(Object.keys(en).length >= 80, "string table should cover the whole UI");
  for (const key of Object.keys(en)) {
    assert.ok(en[key].trim(), "en." + key + " empty");
    assert.ok(fa[key].trim(), "fa." + key + " empty");
    const ph = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((x) => x[1]).sort();
    assert.deepEqual(ph(fa[key]), ph(en[key]), "placeholder mismatch: " + key);
  }
});

test("Persian strings contain no leftover English (except the name DoseMate)", () => {
  for (const [key, value] of Object.entries(fa)) {
    const stripped = value.replace(/DoseMate/g, "").replace(/\{\w+\}/g, "");
    assert.ok(!/[A-Za-z]/.test(stripped), `fa.${key} has Latin text: ${value}`);
    assert.ok(/[؀-ۿ]/.test(value), `fa.${key} has no Persian text: ${value}`);
  }
  assert.equal(fa.patientTaken, "خوردم"); // the giant patient button
});

test("every data-i18n key in index.html and t() key in app.js exists in both languages", () => {
  const html = read("index.html");
  const htmlKeys = [...html.matchAll(/data-i18n(?:-placeholder|-aria)?="([^"]+)"/g)].map((x) => x[1]);
  assert.ok(htmlKeys.length >= 30);
  for (const key of new Set(htmlKeys)) {
    assert.ok(key in en && key in fa, "missing translation for HTML key: " + key);
  }
  const app = read("app.js");
  const tKeys = [...app.matchAll(/\bt\("([^"]+)"/g)].map((x) => x[1]);
  assert.ok(tKeys.length >= 40);
  for (const key of new Set(tKeys)) {
    assert.ok(key in en && key in fa, "missing translation for t() key: " + key);
  }
  // ternary t(cond?"a":"b") keys are not captured above; check them too
  const ternaryKeys = [...app.matchAll(/\?"([A-Za-z]+)":"([A-Za-z]+)"/g)]
    .flatMap((x) => [x[1], x[2]]).filter((k) => k in en || /[A-Z]/.test(k));
  for (const key of new Set(ternaryKeys)) {
    if (key in en) assert.ok(key in fa, "missing fa for ternary key: " + key);
  }
});

test("language switch is present in caregiver AND patient mode", () => {
  const html = read("index.html");
  assert.equal([...html.matchAll(/data-lang="en"/g)].length, 2);
  assert.equal([...html.matchAll(/data-lang="fa"/g)].length, 2);
  assert.match(html, />EN</);
  assert.match(html, />فارسی</);
  assert.ok(!html.includes("dirToggle"), "old RTL/LTR toggle replaced by language choice");
});

test("initial language detection: stored choice wins, then fa browser, else en", () => {
  assert.equal(P.detectLang("fa", "en-US"), "fa");
  assert.equal(P.detectLang("en", "fa-IR"), "en");
  assert.equal(P.detectLang(null, "fa-IR"), "fa");
  assert.equal(P.detectLang(null, "fa"), "fa");
  assert.equal(P.detectLang(null, "en-US"), "en");
  assert.equal(P.detectLang("junk", "de-DE"), "en");
  assert.equal(P.detectLang(null, undefined), "en");
});

test("Persian digit display and input normalization round-trip", () => {
  assert.equal(P.toFaDigits("08:00"), "۰۸:۰۰");
  assert.equal(P.toFaDigits(30), "۳۰");
  assert.equal(P.normalizeDigits("۰۸:۰۰"), "08:00");
  assert.equal(P.normalizeDigits("٣٠"), "30"); // Arabic-Indic too
  assert.equal(P.normalizeDigits(P.toFaDigits("20:00")), "20:00");
  // a time typed with Persian digits passes the (unchanged) time validation
  assert.equal(P.isValidTime(P.normalizeDigits("۰۸:۰۰")), true);
});

test("language choice uses a separate storage key; health-data key unchanged", () => {
  const app = read("app.js");
  assert.match(app, /LS_KEY\s*=\s*"dosemate\.v1"/);       // existing data untouched
  assert.match(app, /LANG_KEY\s*=\s*"dosemate\.lang\.v1"/);
  assert.ok(!/removeItem\(LANG_KEY\)/.test(app), "clear-all must not wipe the language choice");
  assert.ok(!/state\.dir|dirToggle/.test(app), "direction now derives from language");
  assert.match(app, /document\.documentElement\.lang\s*=\s*lang/);
  assert.match(app, /document\.documentElement\.dir\s*=\s*lang==="fa"\?"rtl":"ltr"/);
});

test("Persian README exists, is linked, and states the honest limits", () => {
  assert.ok(fs.existsSync(path.join(root, "README.fa.md")));
  const readmeFa = read("README.fa.md");
  assert.match(readmeFa, /توصیهٔ پزشکی نیست/);          // disclaimer
  assert.match(readmeFa, /تضمین‌شده نیست/);            // notification limit
  assert.match(readmeFa, /رمزنگاری نشده/);             // storage not encrypted
  assert.match(readmeFa, /\(README\.md\)/);            // link back
  const readme = read("README.md");
  assert.match(readme, /\(README\.fa\.md\)/);
  assert.match(readme, /Persian/);                     // bilingual mentioned
});

test("service worker cache version was bumped for the bilingual release", () => {
  const sw = read("sw.js");
  const v = sw.match(/const VERSION = "dosemate-v(\d+)"/);
  assert.ok(v && Number(v[1]) >= 3, "VERSION must be bumped past v2");
});
