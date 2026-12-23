// Works out the opening screen for a run of daily cities, added to the ones already there: Base's ride, its turning point and the
// solver's loop. The page replays each entry before showing it, so a stale line is ignored, not believed.
// Usage: node scripts/build-daily.mjs [first date] [days]
import { writeFile } from "node:fs/promises";
import { createCity } from "../src/engine/city.js";
import { coach } from "../src/engine/coach.js";
import { createNight } from "../src/engine/night.js";
import { encodeRun } from "../src/engine/replay.js";
import { solve, suggestedLoop } from "../src/engine/solver.js";
import { DAILY } from "../src/daily.js";

const [first = "2026-12-23", days = "30"] = process.argv.slice(2);
/** @type {Record<string, string>} */
const cities = { ...DAILY };
for (let day = 0; day < Number(days); day += 1) {
  const seed = new Date(Date.parse(first) + day * 864e5).toISOString().slice(0, 10);
  const night = createNight(createCity(seed), 0);
  const opening = suggestedLoop(night);
  const { point, tried } = coach(night, opening);
  const solver = solve(night);
  const code = point ? encodeRun(opening, [{ time: point.minute, splice: point.splice }]) : "";
  cities[seed] = [code, point?.opened ?? 0, point?.gain ?? 0, point?.seemed ?? 0, tried, encodeRun(solver.stops, [])].join(" ");
}
await writeFile(new URL("../src/daily.js", import.meta.url), `// Written by scripts/build-daily.mjs. Fields: run with its turning splice, minute the chance opened, gain,
// gain on the orders heard by then, splices tried, solver's loop.
/** @type {Record<string, string>} */
export const DAILY = {
${Object.keys(cities).sort().map((seed) => `  "${seed}": "${cities[seed]}",`).join("\n")}
};
`);
console.log(`${Object.keys(cities).length} cities now in src/daily.js`);
