"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const P = require("../app.js");

const meds = [
  { id: "a", person: "Mum", name: "Vitamin D", dose: "1 tablet", times: ["20:00", "08:00"], stock: 9, lowThreshold: 10, notes: "" },
  { id: "b", person: "Dad", name: "Evening Med", dose: "2 tablets", times: ["21:30"], stock: 30, lowThreshold: 7, notes: "" },
];

test("today schedule generation: sorted by time, all meds merged, status from log", () => {
  const log = { "2026-12-20|a|08:00": { status: "taken", at: "2026-12-20T08:05:00" } };
  const doses = P.scheduleForDate(meds, "2026-12-20", log);
  assert.equal(doses.length, 3);
  assert.deepEqual(doses.map(d => d.time), ["08:00", "20:00", "21:30"]);
  assert.equal(doses[0].status, "taken");
  assert.equal(doses[0].at, "2026-12-20T08:05:00");
  assert.equal(doses[1].status, "pending");
  assert.equal(doses[2].person, "Dad");
  assert.deepEqual(P.scheduleForDate([], "2026-12-20", {}), []);
  // invalid times are ignored, not crashed on
  assert.equal(P.scheduleForDate([{ id: "x", name: "X", dose: "1", times: ["25:99", "07:00"] }], "2026-12-20", {}).length, 1);
});

test("adherence calc: only due doses count; taken/skipped/missed split", () => {
  // 2 meds => 3 doses/day. Period: 2026-12-19..20, now 09:00 on the 20th,
  // so due = 3 (19th) + 1 (20th 08:00) = 4.
  const log = {
    "2026-12-19|a|08:00": { status: "taken", at: "x" },
    "2026-12-19|a|20:00": { status: "taken", at: "x" },
    "2026-12-19|b|21:30": { status: "skipped", at: "x" },
    "2026-12-20|a|08:00": { status: "taken", at: "x" },
    "2026-12-20|a|20:00": { status: "taken", at: "x" }, // future today: must not count yet
  };
  const a = P.adherence(meds, log, "2026-12-20", 2, "09:00");
  assert.deepEqual(a, { days: 2, scheduled: 4, taken: 3, skipped: 1, missed: 0, percent: 75 });

  const empty = P.adherence([], {}, "2026-12-20", 7, "09:00");
  assert.equal(empty.percent, null);
  assert.equal(empty.scheduled, 0);

  // unrecorded due doses count as missed, lowering the percent
  const none = P.adherence(meds, {}, "2026-12-20", 1, "23:59");
  assert.equal(none.scheduled, 3);
  assert.equal(none.missed, 3);
  assert.equal(none.percent, 0);
});

test("missed doses list includes skipped and not-recorded, excludes future", () => {
  const log = { "2026-12-20|a|08:00": { status: "skipped", at: "x" } };
  const missed = P.missedDoses(meds, log, "2026-12-20", 1, "09:00");
  assert.equal(missed.length, 1);
  assert.equal(missed[0].status, "skipped");
});

test("stock-days estimate and low-stock flag", () => {
  assert.equal(P.stockDaysEstimate(meds[0]), 4);   // 9 stock / 2 per day = 4 whole days
  assert.equal(P.stockDaysEstimate(meds[1]), 30);  // 30 / 1 per day
  assert.equal(P.stockDaysEstimate({ times: [], stock: 10 }), null);
  assert.equal(P.stockDaysEstimate({ times: ["08:00"], stock: 0 }), 0);
  assert.equal(P.isLowStock(meds[0]), true);       // 9 <= 10
  assert.equal(P.isLowStock(meds[1]), false);
  assert.equal(P.isLowStock({ stock: "", lowThreshold: 7 }), false);
});

test("next dose: upcoming today, overdue fallback, then tomorrow", () => {
  const at = (h, m) => new Date(2026, 11, 20, h, m);
  assert.equal(P.nextDose(meds, {}, at(7, 0)).time, "08:00");
  assert.equal(P.nextDose(meds, {}, at(7, 0)).when, "today");
  const log = {
    "2026-12-20|a|08:00": { status: "taken", at: "x" },
    "2026-12-20|a|20:00": { status: "taken", at: "x" },
    "2026-12-20|b|21:30": { status: "taken", at: "x" },
  };
  const tomorrow = P.nextDose(meds, log, at(22, 0));
  assert.equal(tomorrow.when, "tomorrow");
  assert.equal(tomorrow.date, "2026-12-21");
  // 08:00 still pending at 10:00: the overdue dose wins over the upcoming
  // 20:00, so patient mode never invites taking a later dose early while an
  // earlier one is unrecorded.
  const overdue = P.nextDose(meds, {}, at(10, 0));
  assert.equal(overdue.time, "08:00");
  assert.equal(overdue.when, "overdue");
  assert.equal(P.nextDose([], {}, at(10, 0)), null);
});

test("date helpers cross month/year boundaries", () => {
  assert.equal(P.addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(P.addDays("2026-03-01", -1), "2026-02-28");
  assert.equal(P.isValidTime("23:59"), true);
  assert.equal(P.isValidTime("24:00"), false);
  assert.equal(P.isValidTime("8:00"), false);
});

test("a medication is not scheduled/adherence-counted before its createdAt date", () => {
  const med = [{ id: "c", name: "New", dose: "1 tablet", times: ["08:00"], stock: 10, lowThreshold: 2, createdAt: "2026-12-20" }];
  assert.equal(P.scheduleForDate(med, "2026-12-19", {}).length, 0);
  assert.equal(P.scheduleForDate(med, "2026-12-20", {}).length, 1);
  const a = P.adherence(med, { "2026-12-20|c|08:00": { status: "taken", at: "x" } }, "2026-12-20", 30, "09:00");
  assert.deepEqual([a.scheduled, a.taken, a.percent], [1, 1, 100]);
});

test("next dose finds a future start date within 7 days, else null", () => {
  const future = [{ id: "f", name: "Future", dose: "1", times: ["08:00"], createdAt: "2026-12-23", createdTime: "00:00" }];
  const n = P.nextDose(future, {}, new Date(2026, 11, 20, 10, 0));
  assert.equal(n.when, "future");
  assert.equal(n.date, "2026-12-23");
  const far = [{ id: "f", name: "Future", dose: "1", times: ["08:00"], createdAt: "2027-02-01" }];
  assert.equal(P.nextDose(far, {}, new Date(2026, 11, 20, 10, 0)), null);
});

test("a dose earlier today than the time the med was added is not due/missed", () => {
  const med = [{ id: "c", name: "New", dose: "1", times: ["08:00", "20:00"], createdAt: "2026-12-20", createdTime: "12:00" }];
  assert.deepEqual(P.scheduleForDate(med, "2026-12-20", {}).map(d => d.time), ["20:00"]);
  assert.equal(P.scheduleForDate(med, "2026-12-21", {}).length, 2); // full schedule from tomorrow
  const a = P.adherence(med, {}, "2026-12-20", 7, "13:00");
  assert.deepEqual([a.scheduled, a.missed], [0, 0]); // not penalized for pre-creation doses
  // legacy data without createdTime keeps the old all-day behavior
  const legacy = [{ id: "c", name: "Old", dose: "1", times: ["08:00"], createdAt: "2026-12-20" }];
  assert.equal(P.scheduleForDate(legacy, "2026-12-20", {}).length, 1);
});

test("stock transition is exact, including taken at stock 0 then undo", () => {
  assert.deepEqual(P.stockTransition(null, "taken", 5), { delta: -1, applied: -1 });
  assert.deepEqual(P.stockTransition(null, "taken", 0), { delta: 0, applied: 0 }); // nothing to take from
  assert.deepEqual(P.stockTransition({ status: "taken", stockApplied: 0 }, "undo", 0), { delta: 0, applied: 0 }); // no invented unit
  assert.deepEqual(P.stockTransition({ status: "taken", stockApplied: -1 }, "undo", 4), { delta: 1, applied: 0 });
  assert.deepEqual(P.stockTransition({ status: "taken", stockApplied: -1 }, "skipped", 4), { delta: 1, applied: 0 });
  assert.deepEqual(P.stockTransition({ status: "skipped", stockApplied: 0 }, "taken", 4), { delta: -1, applied: -1 });
  assert.deepEqual(P.stockTransition({ status: "taken" }, "undo", 4), { delta: 1, applied: 0 }); // legacy entry
});

test("sanitizeState neutralizes a crafted backup", () => {
  const clean = P.sanitizeState({
    meds: [
      { id: "a|evil", person: { x: 1 }, name: "<img src=x onerror=alert(1)>", dose: "1", times: ["08:00", "25:00", "08:00"], stock: "abc", lowThreshold: -5, notes: "n".repeat(900), createdAt: "2026-02-30" },
      { id: "dup", name: "One", dose: "1", times: ["09:00"], stock: 1e12 },
      { id: "dup", name: "Two", dose: "1", times: ["10:00"] },
      { id: "bad", name: "", dose: "1", times: ["08:00"] },
      { id: "bad2", name: "NoTimes", dose: "1", times: ["99:99"] },
      "junk",
    ],
    log: {
      "2026-12-20|a|evil|08:00": { status: "taken" },
      "2026-12-20|dup|09:00": { status: "taken", at: "2026-12-20T09:01:00", stockApplied: -1 },
      "2026-12-20|dup|09:00x": { status: "taken" },
      "2026-13-01|dup|09:00": { status: "taken" },
      "2026-12-20|ghost|09:00": { status: "taken" },
      "2026-12-20|dup|10:00": { status: "hacked" },
    },
  }, "2026-12-20");
  assert.equal(clean.meds.length, 3);
  assert.match(clean.meds[0].id, /^[A-Za-z0-9_-]+$/); // no "|" to break dose keys
  assert.equal(clean.meds[0].person, "");
  assert.deepEqual(clean.meds[0].times, ["08:00"]);
  assert.equal(clean.meds[0].stock, 0);
  assert.equal(clean.meds[0].lowThreshold, 0);
  assert.equal(clean.meds[0].notes.length, 500);
  assert.equal(clean.meds[0].createdAt, "2026-12-20"); // invalid date replaced
  assert.equal(clean.meds[1].stock, 999999); // capped
  assert.notEqual(clean.meds[1].id, clean.meds[2].id); // duplicates made unique
  assert.deepEqual(Object.keys(clean.log), ["2026-12-20|dup|09:00"]); // only the one valid entry survives
  assert.equal(P.sanitizeState(null), null);
  assert.equal(P.sanitizeState({ meds: "x" }), null);
  assert.deepEqual(P.sanitizeState({ meds: [] }, "2026-12-20"), { meds: [], log: {} });
});

test("purgeLogForMed removes only that medication's log (delete privacy)", () => {
  const log = { "2026-12-20|a|08:00": { status: "taken" }, "2026-12-20|b|08:00": { status: "skipped" } };
  assert.deepEqual(Object.keys(P.purgeLogForMed(log, "a")), ["2026-12-20|b|08:00"]);
});

test("isValidDateKey rejects impossible dates", () => {
  assert.equal(P.isValidDateKey("2026-02-29"), false);
  assert.equal(P.isValidDateKey("2024-02-29"), true);
  assert.equal(P.isValidDateKey("20-12-2026"), false);
});
