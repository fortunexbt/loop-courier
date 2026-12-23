import assert from "node:assert/strict";
import test from "node:test";
import { createCity } from "../src/engine/city.js";
import { coach, withChance } from "../src/engine/coach.js";
import { NIGHTS, SHIFT, createNight } from "../src/engine/night.js";
import { TICK, replay } from "../src/engine/replay.js";
import { Shift } from "../src/engine/shift.js";
import { greedyLoop, suggestedLoop } from "../src/engine/solver.js";
import { DAILY } from "../src/daily.js";
import { decodeRun } from "../src/engine/replay.js";

const nights = ["2026-12-23", "METRO-7", "north"].flatMap((seed) => NIGHTS.map((_, index) => createNight(createCity(seed), index)));

/** Every splice at every minute, written out longhand and replayed from 20:00 each time. */
function longhand(night, opening, moves) {
  const base = replay(night, opening, moves).earned;
  let most = 0;
  for (let minute = 1; minute <= SHIFT - 4; minute += 1) {
    const before = moves.filter((move) => move.time <= minute);
    if (before.length >= night.kit.tape) continue;
    const stops = replay(night, opening, before, minute).upcoming();
    const splices = [];
    for (let stop = 0; stop < 12; stop += 1) {
      if (stops.includes(stop)) splices.push({ kind: "drop", stop });
      else for (const after of stops) splices.push({ kind: "insert", stop, after });
    }
    stops.forEach((from, a) => stops.slice(a + 1).forEach((to) => splices.push({ kind: "flip", from, to })));
    for (const splice of splices) {
      const run = replay(night, opening, [...before, { time: minute, splice }]);
      if (run) most = Math.max(most, run.earned - base);
    }
  }
  return most;
}

test("the turning point is the best of every splice at every minute", () => {
  for (const night of nights.slice(0, 6)) {
    const opening = suggestedLoop(night);
    const { point } = coach(night, opening);
    assert.equal(point?.gain ?? 0, longhand(night, opening, []));
  }
});

test("taking the turning point earns exactly what it promised", () => {
  for (const night of nights) {
    const opening = suggestedLoop(night);
    const { point, actual } = coach(night, opening);
    if (!point) continue;
    const run = replay(night, opening, withChance([], point));
    assert.equal(run.earned, actual + point.gain);
    // The same splice through a live shift, as a player taking over would make it.
    const live = new Shift(night, opening).advance(Math.round(point.minute / TICK) * TICK).splice(point.splice).finish();
    assert.equal(live.earned, run.earned);
  }
});

test("it is the last minute: the same splice a minute later is worth less", () => {
  for (const night of nights) {
    const opening = suggestedLoop(night);
    const { minutes, point, actual } = coach(night, opening);
    if (!point || point.seemed <= 0) continue;
    assert.ok(point.opened <= point.minute);
    for (const entry of minutes) if (entry.minute > point.minute && entry.best) assert.ok(entry.best.gain < point.gain || entry.best.seemed <= 0);
    assert.ok(actual + point.gain === point.earned);
  }
});

test("what it says you could have known uses only orders called by then", () => {
  for (const night of nights) {
    const opening = suggestedLoop(night);
    const { point } = coach(night, opening);
    if (!point) continue;
    // Hide every later call by deleting those orders outright, and the promise must not change.
    const heard = { ...night, orders: night.orders.filter((order) => order.call <= point.minute).map((order, id) => ({ ...order, id })) };
    const without = new Shift(heard, opening).finish().earned;
    const taken = new Shift(heard, opening).advance(point.minute).splice(point.splice).finish().earned;
    assert.equal(taken - without, point.seemed);
  }
});

test("advice fits the tape: nothing is offered once every splice is used", () => {
  const night = nights[0];
  const opening = greedyLoop(night).stops;
  const moves = [];
  for (let count = 0; count < night.kit.tape; count += 1) {
    const time = 20 + count * 20;
    const stops = replay(night, opening, moves, time).upcoming();
    moves.push({ time, splice: { kind: "flip", from: stops[0], to: stops[1] } });
  }
  const { minutes } = coach(night, opening, moves);
  for (const entry of minutes) assert.equal(entry.best === null, entry.minute >= 60, `minute ${entry.minute}`);
});

test("precomputed daily cities still replay to what they claim", () => {
  const dates = Object.keys(DAILY);
  assert.ok(dates.length > 300, `${dates.length} dates`);
  for (const date of dates.filter((_, index) => index % 9 === 0)) {
    const [code, , gain, , , solver] = DAILY[date].split(" ");
    if (!code) continue;
    const night = createNight(createCity(date), 0);
    const { opening, moves } = decodeRun(code, 12);
    assert.deepEqual(opening, suggestedLoop(night), date);
    assert.equal(replay(night, opening, moves).earned - replay(night, opening, []).earned, Number(gain), date);
    assert.ok(replay(night, decodeRun(solver, 12).opening, []).earned > 0);
  }
});
