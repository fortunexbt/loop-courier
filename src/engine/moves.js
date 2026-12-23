// Every splice open to a courier, and what each is worth on the orders heard so far.
import { MIN_STOPS } from "./shift.js";

/** @typedef {import("./shift.js").Shift} Shift */
/** @typedef {import("./shift.js").Splice} Splice */

/** What the shift will have earned by midnight if nothing else changes. @param {Shift} shift */
export function forecast(shift, heardBy = shift.time) {
  return shift.copy(true, heardBy).finish();
}

/** @param {Shift} shift @param {Splice} splice */
export function forecastSplice(shift, splice) {
  return shift.copy(true, shift.time).splice(splice).finish();
}

/** @param {number[]} upcoming @param {number} places @returns {Splice[]} */
export function openSplices(upcoming, places) {
  /** @type {Splice[]} */
  const splices = [];
  for (let stop = 0; stop < places; stop += 1) {
    if (upcoming.includes(stop)) {
      if (upcoming.length > MIN_STOPS) splices.push({ kind: "drop", stop });
    } else for (const after of upcoming) splices.push({ kind: "insert", stop, after });
  }
  for (let from = 0; from < upcoming.length; from += 1) {
    for (let to = from + 1; to < upcoming.length; to += 1) splices.push({ kind: "flip", from: upcoming[from], to: upcoming[to] });
  }
  return splices;
}

/** The single splice that forecasts best right now, or null when leaving the loop alone is best. @param {Shift} shift */
export function bestSplice(shift) {
  let best = null;
  const quiet = shift.copy(false, shift.time);
  const stay = quiet.copy().finish().earned;
  let most = stay;
  for (const splice of openSplices(shift.upcoming(), shift.night.city.places.length)) {
    const { earned } = quiet.copy().splice(splice).finish();
    if (earned > most) { most = earned; best = splice; }
  }
  return best ? { splice: best, gain: most - stay } : null;
}
