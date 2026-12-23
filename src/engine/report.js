// After the shift: where the minutes went, order by order, and the one change that would have paid most.
import { SHIFT } from "./night.js";
import { DELIVERED, Shift, spliced } from "./shift.js";
import { openSplices } from "./moves.js";

/** @typedef {import("./shift.js").Shift} ShiftRun */

export const clock = (minute) => {
  const total = Math.round(minute) + 20 * 60;
  return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
};

/**
 * Split the 240 minutes into four piles that always add up to the whole shift.
 * @param {ShiftRun} run a finished, logged shift
 */
export function minutesSpent(run) {
  const paid = [];
  const wasted = [];
  run.pickedAt.forEach((from, id) => {
    if (from < 0) return;
    (run.status[id] === DELIVERED ? paid : wasted).push([from, run.doneAt[id] < 0 ? SHIFT : run.doneAt[id]]);
  });
  const doors = run.legs.filter((leg) => leg.dwell > 0).map((leg) => [leg.arrive, Math.min(SHIFT, leg.arrive + leg.dwell)]);
  const cuts = [...new Set([0, SHIFT, ...[...paid, ...wasted, ...doors].flat()])].sort((a, b) => a - b);
  const inside = (spans, minute) => spans.some(([from, to]) => minute > from && minute < to);
  const piles = { paid: 0, late: 0, empty: 0, door: 0 };
  for (let index = 1; index < cuts.length; index += 1) {
    const middle = (cuts[index] + cuts[index - 1]) / 2;
    const width = cuts[index] - cuts[index - 1];
    if (inside(doors, middle)) piles.door += width;
    else if (inside(paid, middle)) piles.paid += width;
    else if (inside(wasted, middle)) piles.late += width;
    else piles.empty += width;
  }
  return piles;
}

/** Minutes the night's conditions cost against the same rides on dry, empty roads. @param {ShiftRun} run */
export function minutesDelayed(run) {
  const { base } = run.night;
  let lost = 0;
  let from = run.stops[0];
  for (const leg of run.legs) {
    if (leg.place < 0) { from = -1; continue; }
    if (from >= 0 && leg.arrive > leg.depart) lost += Math.max(0, leg.arrive - leg.depart - base[from][leg.place] / run.night.kit.speed);
    from = leg.place;
  }
  return lost;
}

/**
 * Why an order did not pay, from the log.
 * @param {ShiftRun} run @param {number} id
 * @returns {{kind: string, at: number, spare?: any, over?: any, by?: any, back?: any}}
 */
export function reasonFor(run, id) {
  const order = run.night.orders[id];
  if (run.status[id] === DELIVERED) return { kind: "delivered", at: run.doneAt[id], spare: order.due - run.doneAt[id] };
  if (run.pickedAt[id] >= 0) {
    const arrived = run.events.find((event) => event.type === "visit" && event.place === order.to && event.time > order.due);
    return { kind: "late", at: run.pickedAt[id], over: arrived ? arrived.time - order.due : -1 };
  }
  const visits = run.events.filter((event) => event.type === "visit" && event.place === order.from);
  const window = visits.find((visit) => visit.time >= order.ready && visit.time <= order.due);
  if (window) {
    return { kind: run.events.some((event) => event.type === "visit" && event.place === order.to) ? "full" : "nowhere", at: window.time };
  }
  const early = visits.filter((visit) => visit.time < order.ready).pop();
  const after = visits.find((visit) => visit.time > order.due);
  if (!visits.length) return { kind: "never", at: -1 };
  if (early) return { kind: "early", at: early.time, by: order.ready - early.time, back: after ? after.time : -1 };
  return { kind: "slow", at: after ? after.time : -1, by: after ? after.time - order.due : -1 };
}

/** One plain sentence about an order. */
export function explain(run, id) {
  const { orders, city } = run.night;
  const order = orders[id];
  const from = city.places[order.from].type.name;
  const to = city.places[order.to].type.name;
  const why = reasonFor(run, id);
  const mins = (value) => { const whole = Math.max(1, Math.round(value)); return `${whole} minute${whole === 1 ? "" : "s"}`; };
  switch (why.kind) {
    case "delivered": return `Delivered at ${clock(why.at)}, ${mins(why.spare)} to spare.`;
    case "late": return why.over >= 0
      ? `Picked up at ${clock(why.at)}, but the loop reached the ${to} ${mins(why.over)} late.`
      : `Picked up at ${clock(why.at)} and never reached the ${to}.`;
    case "full": return `At the ${from} at ${clock(why.at)} with a full bag.`;
    case "nowhere": return `The ${to} was not on the loop.`;
    case "never": return `The ${from} was not on the loop.`;
    case "early": return why.back >= 0
      ? `Passed the ${from} ${mins(why.by)} before it was ready and came back at ${clock(why.back)}, after it was due.`
      : `Passed the ${from} ${mins(why.by)} before it was ready and never came back.`;
    default: return why.at >= 0 ? `First reached the ${from} at ${clock(why.at)}, ${mins(why.by)} after it was due.` : `Never reached the ${from} in time.`;
  }
}

/**
 * The single edit to the opening loop that would have earned the most, with no splices at all.
 * @param {import("./night.js").Night} night @param {number[]} opening
 */
export function bestEdit(night, opening) {
  const stay = new Shift(night, opening).finish().earned;
  let best = null;
  let most = stay;
  for (const splice of openSplices(opening, night.city.places.length)) {
    const stops = spliced(opening, splice);
    const { earned } = new Shift(night, stops).finish();
    if (earned > most) { most = earned; best = { splice, stops }; }
  }
  return { stay, earned: most, ...best };
}

/** Cumulative earnings as steps, for the race line in the report. @param {ShiftRun} run */
export function earningSteps(run) {
  let total = 0;
  return run.events.filter((event) => event.type === "deliver").map((event) => {
    total += run.night.orders[event.order].fee;
    return { time: event.time, total };
  });
}
