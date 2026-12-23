// Puts the turning point to a test that could embarrass it, over many cities and three kinds of rider.
// Usage: node scripts/measure-coach.mjs [cities]
import { ceiling } from "../src/engine/ceiling.js";
import { createCity } from "../src/engine/city.js";
import { coach } from "../src/engine/coach.js";
import { bestSplice } from "../src/engine/moves.js";
import { NIGHTS, SHIFT, createNight } from "../src/engine/night.js";
import { Shift } from "../src/engine/shift.js";
import { solve, suggestedLoop } from "../src/engine/solver.js";

const cities = Number(process.argv[2] ?? 40);
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
const mean = (values) => values.reduce((a, b) => a + b, 0) / Math.max(1, values.length);
const percent = (values) => `${Math.round(mean(values.map(Number)) * 100)}%`;

const riders = {
  "Base's closest-door loop": (night) => ({ opening: suggestedLoop(night), moves: [] }),
  "Best loop for the orders on the board": (night) => ({ opening: planned(night), moves: [] }),
  "The same, splicing on every good forecast": (night) => {
    const opening = planned(night);
    const moves = [];
    const shift = new Shift(night, opening);
    for (let minute = 2; minute < SHIFT - 4; minute += 2) {
      shift.advance(minute);
      if (moves.length === night.kit.tape) break;
      const best = bestSplice(shift);
      if (!best || best.gain < (minute > 170 ? 1 : 14)) continue;
      shift.splice(best.splice);
      moves.push({ time: minute, splice: best.splice });
    }
    return { opening, moves };
  },
};
function planned(night) {
  const known = night.orders.filter((order) => order.call === 0).map((order, id) => ({ ...order, id }));
  return solve({ ...night, orders: known }, 15000).stops;
}

const table = [];
const grid = [];
const nights = [];
for (let city = 0; city < cities; city += 1) for (let index = 0; index < NIGHTS.length; index += 1) {
  const night = createNight(createCity(`measure-${city}`), index);
  nights.push({ night, solver: solve(night).earned, top: ceiling(night).earned });
}
for (const [name, ride] of Object.entries(riders)) {
  const rows = nights.map(({ night, solver, top }, at) => {
    const { opening, moves } = ride(night);
    const { point, actual, minutes, tried } = coach(night, opening, moves);
    const tempted = minutes.filter((entry) => entry.likely);
    if (at % 10 === 0) grid.push((coach(night, opening, moves, { step: 0.25, from: 0.25 }).point?.gain ?? 0) - (point?.gain ?? 0));
    return { actual, solver, top, tried, gain: point?.gain ?? 0, seemed: point?.seemed ?? 0, backfired: tempted.length ? tempted.filter((entry) => entry.likely.gain < 0).length / tempted.length : 0 };
  });
  const turned = rows.filter((row) => row.gain > 0);
  const behind = turned.filter((row) => row.solver > row.actual);
  table.push({
    rider: name, earns: Math.round(mean(rows.map((row) => row.actual))), solver: Math.round(mean(rows.map((row) => row.solver))), ceiling: Math.round(mean(rows.map((row) => row.top))),
    "beats solver": percent(rows.map((row) => row.actual > row.solver)), "has a turning point": percent(rows.map((row) => row.gain > 0)), "median worth": median(turned.map((row) => row.gain)),
    "could have known": percent(turned.map((row) => row.seemed > 0)), "beats solver with it": percent(rows.map((row) => row.actual + row.gain > row.solver)),
    "gap to solver closed": `${Math.round(median(behind.map((row) => Math.min(1, row.gain / (row.solver - row.actual)))) * 100)}%`,
    "tempting splice loses money": percent(rows.map((row) => row.backfired)), "splices tried": Math.round(mean(rows.map((row) => row.tried))),
  });
}
for (const row of table) console.log(JSON.stringify(row, null, 1));
console.log(`Finer grid, every 15 seconds against every minute, ${grid.length} shifts: ${grid.filter((extra) => extra > 0).length} had a better splice between minutes, worth ${Math.max(0, ...grid)} at most.`);
