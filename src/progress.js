// What this browser remembers: a week per city. Storage may be absent, full or blocked.
import { decodeRun } from "./engine/replay.js";

const WEEK_KEY = "loopCourierWeeks.v2";
const OLD_KEY = "loopCourierRecords.v1";
const CITIES = 30;
const NIGHTS = 5;

/** @typedef {{earned: number, solver: number, run: string, kit: string}} NightResult */
/** @typedef {{seed: string, kit: string, nights: (NightResult | null)[]}} Week */

/** The daily city changes at midnight UTC for everyone. */
export const dailySeed = (date = new Date()) => date.toISOString().slice(0, 10);

/** @param {string} seed @returns {Week} */
export const emptyWeek = (seed) => ({ seed, kit: "", nights: Array(NIGHTS).fill(null) });

const whole = (value) => Number.isSafeInteger(value) && value >= 0;
const isKit = (value) => typeof value === "string" && /^[gbte]{0,4}$/.test(value);

/** @returns {Week | null} */
function cleanWeek(value) {
  if (!value || typeof value.seed !== "string" || !isKit(value.kit) || !Array.isArray(value.nights)) return null;
  const week = emptyWeek(value.seed);
  week.kit = value.kit;
  week.nights = week.nights.map((_, index) => {
    const night = value.nights[index];
    if (!night || !whole(night.earned) || !whole(night.solver) || !isKit(night.kit) || typeof night.run !== "string" || !decodeRun(night.run, 12)) return null;
    return { earned: night.earned, solver: night.solver, run: night.run, kit: night.kit };
  });
  return week;
}

/** @param {Storage | null} storage @returns {Week[]} most recent first */
export function readWeeks(storage) {
  try {
    const parsed = JSON.parse(/** @type {Storage} */ (storage).getItem(WEEK_KEY) ?? "null");
    const weeks = new Map();
    for (const entry of Array.isArray(parsed) ? parsed : []) {
      const week = cleanWeek(entry);
      if (week && !weeks.has(week.seed)) weeks.set(week.seed, week);
    }
    return [...weeks.values()].slice(0, CITIES);
  } catch { return []; }
}

/** Put a week at the front. Returns false when the browser would not store it. @param {Storage | null} storage @param {Week} week */
export function saveWeek(storage, week) {
  try {
    const others = readWeeks(storage).filter((entry) => entry.seed !== week.seed);
    /** @type {Storage} */ (storage).setItem(WEEK_KEY, JSON.stringify([week, ...others].slice(0, CITIES)));
    return true;
  } catch { return false; }
}

/** Keep the better of two results for a night. @param {Week} week @param {number} index @param {NightResult} result */
export function recordNight(week, index, result) {
  const before = week.nights[index];
  const better = !before || result.earned > before.earned;
  const nights = week.nights.slice();
  if (better) nights[index] = result;
  return { week: { ...week, nights }, better };
}

/** Best score from the first version of the game, whose points are not comparable with these. */
export function oldBest(storage, seed) {
  try {
    const { entries } = JSON.parse(/** @type {Storage} */ (storage).getItem(OLD_KEY) ?? "null");
    const entry = entries.find((candidate) => candidate?.seed === seed);
    return whole(entry?.score) ? entry.score : null;
  } catch { return null; }
}
