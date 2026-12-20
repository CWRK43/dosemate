"use strict";
/* Static guards: PWA installability, subpath safety, privacy claims. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");

test("manifest is installable and subpath-relative", () => {
  const m = JSON.parse(read("manifest.webmanifest"));
  assert.equal(m.display, "standalone");
  assert.equal(m.start_url, ".");
  assert.equal(m.scope, ".");
  assert.ok(m.name && m.short_name);
  const sizes = m.icons.map((i) => i.sizes);
  assert.ok(sizes.includes("192x192") && sizes.includes("512x512"));
  assert.ok(m.icons.some((i) => i.purpose === "maskable"));
  for (const icon of m.icons) {
    assert.ok(!icon.src.startsWith("/"), "icon path must be relative: " + icon.src);
    assert.ok(fs.existsSync(path.join(root, icon.src)), "icon exists: " + icon.src);
  }
});

test("PNG icons really have the declared pixel sizes", () => {
  for (const [file, size] of [["icon-192.png", 192], ["icon-512.png", 512],
                              ["icon-maskable-512.png", 512], ["apple-touch-icon.png", 180]]) {
    const buf = fs.readFileSync(path.join(root, file));
    assert.equal(buf.readUInt32BE(16), size, file + " width");
    assert.equal(buf.readUInt32BE(20), size, file + " height");
  }
});

test("service worker shell files exist and activation only clears own caches", () => {
  const sw = read("sw.js");
  const shell = [...sw.matchAll(/"\.\/([^"]*)"/g)].map((x) => x[1]).filter(Boolean);
  assert.ok(shell.length >= 5);
  for (const f of new Set(shell)) assert.ok(fs.existsSync(path.join(root, f)), "shell file: " + f);
  assert.match(sw, /startsWith\("dosemate-"\)/); // never delete sibling apps' caches
  assert.ok(!/k !== VERSION\)\.map/.test(sw.replace(/startsWith[^)]*\) && /, "")));
});

test("no external requests and no absolute paths in the app shell", () => {
  for (const f of ["index.html", "app.js", "styles.css", "sw.js", "manifest.webmanifest"]) {
    const src = read(f);
    assert.ok(!/https?:\/\//.test(src), f + " must not reference external URLs");
    assert.ok(!/(?:href|src)="\//.test(src), f + " must use relative paths for subpath hosting");
  }
  const html = read("index.html");
  assert.match(html, /Content-Security-Policy" content="default-src 'self'/);
  assert.match(html, /rel="manifest" href="manifest\.webmanifest"/);
  assert.match(html, /apple-touch-icon" href="apple-touch-icon\.png"/);
});

test("medical disclaimer is present in UI, manifest and README; no advice claims", () => {
  for (const f of ["index.html", "README.md", "manifest.webmanifest"]) {
    assert.match(read(f), /not medical advice/i, f);
  }
  const readme = read("README.md");
  assert.match(readme, /does not check drug interactions/i);
  assert.match(readme, /not guaranteed/i); // honest notification limit
  assert.match(readme, /not encrypted/i); // honest storage limit
  assert.ok(fs.existsSync(path.join(root, "LICENSE")));
  assert.match(readme, /\[MIT\]\(LICENSE\)/);
});

test("every control id referenced in app.js exists in index.html", () => {
  const html = read("index.html");
  const ids = new Set([...html.matchAll(/ id="([^"]+)"/g)].map((x) => x[1]));
  const used = [...read("app.js").matchAll(/\$\("([^"]+)"\)/g)].map((x) => x[1]);
  for (const id of new Set(used)) assert.ok(ids.has(id), "missing element #" + id);
});
