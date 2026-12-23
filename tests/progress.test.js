import assert from "node:assert/strict";
import test from "node:test";
import { dailySeed, emptyWeek, oldBest, readWeeks, recordNight, saveWeek } from "../src/progress.js";

const memory = (entries = {}) => { const map = new Map(Object.entries(entries)); return { getItem: (key) => map.get(key) ?? null, setItem: (key, value) => map.set(key, value) }; };
const result = (earned) => ({ earned, solver: 200, run: "abc", kit: "" });

test("the daily city changes at midnight UTC", () => {
  assert.equal(dailySeed(new Date("2026-12-23T23:59:59Z")), "2026-12-23");
  assert.equal(dailySeed(new Date("2026-12-24T00:00:00Z")), "2026-12-24");
});

test("a week is kept per city, newest first, and a worse ride never replaces a better one", () => {
  const storage = memory();
  const first = recordNight(emptyWeek("A"), 0, result(120));
  assert.ok(first.better);
  assert.ok(saveWeek(storage, first.week));
  saveWeek(storage, recordNight(emptyWeek("B"), 2, result(80)).week);
  assert.deepEqual(readWeeks(storage).map((week) => week.seed), ["B", "A"]);
  const again = recordNight(first.week, 0, result(100));
  assert.equal(again.better, false);
  assert.equal(again.week.nights[0].earned, 120);
});

test("damaged or blocked storage reads as empty", () => {
  for (const text of ["{", "3", "[null]", '[{"seed":"A"}]', '[{"seed":"A","kit":"zz","nights":[]}]']) assert.deepEqual(readWeeks(memory({ "loopCourierWeeks.v2": text })), []);
  const bad = readWeeks(memory({ "loopCourierWeeks.v2": '[{"seed":"A","kit":"g","nights":[{"earned":-4,"solver":1,"run":"abc","kit":""}]}]' }));
  assert.deepEqual(bad[0].nights, [null, null, null, null, null]);
  assert.deepEqual(readWeeks(null), []);
  assert.equal(saveWeek(null, emptyWeek("A")), false);
});

test("bests from the first version of the game can still be read", () => {
  const storage = memory({ "loopCourierRecords.v1": JSON.stringify({ version: 1, entries: [{ seed: "METRO-7", score: 512, delivered: 9, missed: 1, bestCombo: 4, attempts: 2 }] }) });
  assert.equal(oldBest(storage, "METRO-7"), 512);
  assert.equal(oldBest(storage, "OTHER"), null);
  assert.equal(oldBest(memory(), "METRO-7"), null);
});
