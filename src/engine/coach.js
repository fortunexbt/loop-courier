// The turning point. Take a finished shift and, for every minute of it, try every splice that was
// legal at that minute, ride each one out to midnight, and keep the one that would have earned most.
// Then judge it twice: once on what really happened, and once on only the orders the radio had
// called by then. The second number says whether the courier could have known.
//
// "One splice" means: everything you did up to that minute, this splice, then hands off. It has to
// fit in the tape you still had, so every answer is a shift you could really have ridden.
import { SHIFT } from "./night.js";
import { openSplices } from "./moves.js";
import { TICK, replay } from "./replay.js";
import { Shift, spliced } from "./shift.js";

/** @typedef {import("./night.js").Night} Night */
/** @typedef {import("./shift.js").Splice} Splice */
/** @typedef {import("./replay.js").Move} Move */
/**
 * @typedef {{minute: number, splice: Splice, earned: number, gain: number, seemed: number}} Chance
 * gain is against the shift as ridden; seemed is the gain it promised on the orders heard by then
 */

/** Minutes between tries. Finer grids are measured in tests/coach.test.js and docs/coach.md. */
export const STEP = 1;
const LAST = SHIFT - 4;

/**
 * Sweep a finished run. Yields after every minute so a worker can stream the curve.
 * @param {Night} night @param {number[]} opening @param {Move[]} moves
 * @param {{step?: number, from?: number}} [options]
 */
export function* sweep(night, opening, moves, { step = STEP, from = step } = {}) {
  const actual = /** @type {Shift} */ (replay(night, opening, moves)).earned;
  const places = night.city.places.length;
  const run = new Shift(night, opening);
  let used = 0;
  let tried = 0;
  for (let minute = from; minute <= LAST; minute += step) {
    while (used < moves.length && moves[used].time <= minute) run.advance(moves[used].time).splice(moves[used++].splice);
    run.advance(minute);
    /** @type {Chance | null} */
    let best = null;
    /** @type {Chance | null} */
    let likely = null;
    if (used < night.kit.tape) {
      const heard = run.copy(false, minute);
      const promised = heard.copy().finish().earned;
      const allHeard = night.orders.every((order) => order.call <= minute);
      for (const splice of openSplices(run.upcoming(), places)) {
        const { earned } = run.copy().splice(splice).finish();
        const seemed = (allHeard ? earned : heard.copy().splice(splice).finish().earned) - promised;
        tried += 1;
        const chance = { minute, splice, earned, gain: earned - actual, seemed };
        if (!best || chance.gain > best.gain || (chance.gain === best.gain && seemed > best.seemed)) best = chance;
        if (seemed > (likely ? likely.seemed : 0)) likely = chance;
      }
    }
    // `best` is hindsight. `likely` is what a careful courier would have picked at that minute, or nothing.
    yield { minute, best, likely, tried, actual };
  }
}

/**
 * The turning point: the one splice worth the most over the whole shift, at the last minute it was
 * still worth that much. Between equal splices, prefer one the courier could have known about.
 * @param {Night} night @param {number[]} opening @param {Move[]} moves
 * @param {{minute: number, best: Chance | null}[]} minutes
 */
export function turningPoint(night, opening, moves, minutes) {
  const chances = /** @type {Chance[]} */ (minutes.map((entry) => entry.best).filter(Boolean));
  const most = Math.max(0, ...chances.map((chance) => chance.gain));
  if (most <= 0) return null;
  const top = chances.filter((chance) => chance.gain === most);
  const known = top.filter((chance) => chance.seemed > 0);
  const lead = /** @type {Chance} */ ((known.length ? known : top).pop());
  // How early that same splice was already worth as much.
  let opened = lead.minute;
  const used = moves.filter((move) => move.time <= lead.minute).length;
  while (opened - STEP >= STEP) {
    const minute = opened - STEP;
    const before = moves.filter((move) => move.time <= minute);
    if (before.length !== used) break;
    const run = replay(night, opening, [...before, { time: minute, splice: lead.splice }]);
    if (!run || run.earned < lead.earned) break;
    opened = minute;
  }
  return { ...lead, opened, reason: explainChance(night, opening, moves, lead) };
}
/** @typedef {NonNullable<ReturnType<typeof turningPoint>>} TurningPoint */

/** The run a chance leads to: history up to its minute, the splice, then hands off. */
export function withChance(night, opening, moves, chance) {
  const before = moves.filter((move) => move.time <= chance.minute);
  return [...before, { time: Math.round(chance.minute / TICK) * TICK, splice: chance.splice }];
}

/** What changes, in terms of doors, minutes and orders. */
export function explainChance(night, opening, moves, chance) {
  const was = /** @type {Shift} */ (replay(night, opening, moves));
  const would = /** @type {Shift} */ (replay(night, opening, withChance(night, opening, moves, chance)));
  const gained = [];
  const lost = [];
  night.orders.forEach((order) => {
    const before = was.status[order.id] === 2;
    const after = would.status[order.id] === 2;
    if (after && !before) gained.push({ id: order.id, at: would.doneAt[order.id], due: order.due, call: order.call });
    if (before && !after) lost.push({ id: order.id, at: was.doneAt[order.id], due: order.due, call: order.call });
  });
  const at = /** @type {Shift} */ (replay(night, opening, moves.filter((move) => move.time <= chance.minute), chance.minute));
  const lap = (stops) => stops.reduce((sum, stop, index) => sum + night.minutes[0][stop][stops[(index + 1) % stops.length]], 0);
  const before = at.upcoming();
  const after = spliced(before, chance.splice);
  return {
    gained, lost,
    lapBefore: lap(before), lapAfter: lap(after),
    lastCall: Math.max(0, ...gained.map((entry) => entry.call)),
    known: chance.seemed > 0,
  };
}

/** Everything at once, for tests, scripts and the precomputed daily cities. */
export function coach(night, opening, moves = [], options = {}) {
  const minutes = [...sweep(night, opening, moves, options)];
  return { minutes, tried: minutes[minutes.length - 1].tried, actual: minutes[0].actual, point: turningPoint(night, opening, moves, minutes) };
}
