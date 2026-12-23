// Sentences built from the engine's numbers.
import { clock } from "../engine/report.js";

export { clock };
export const money = (value) => `$${Math.round(value)}`;
export const minutes = (value) => { const whole = Math.max(1, Math.round(value)); return `${whole} minute${whole === 1 ? "" : "s"}`; };
export const nameOf = (night, place) => night.city.places[place].type.name;
export const the = (night, place) => `the ${nameOf(night, place)}`;
const list = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);
export const errand = (night, order) => `${nameOf(night, order.from)} to ${nameOf(night, order.to)}`;

/** @param {import("../engine/shift.js").Splice} splice @param {number[]} stops the loop it changes */
export function describeSplice(night, splice, stops) {
  if (splice.kind === "insert") return `Add ${the(night, splice.stop)} after ${the(night, splice.after)}`;
  if (splice.kind === "drop") return `Skip ${the(night, splice.stop)}`;
  // Reversing all but one stop of a loop leaves the same streets, ridden the other way.
  if (stops.indexOf(splice.to) - stops.indexOf(splice.from) >= stops.length - 2) return "Turn round and ride the loop the other way";
  return `Flip the run from ${the(night, splice.from)} to ${the(night, splice.to)}`;
}

export function radioCall(night, order) {
  return `${night.city.places[order.from].type.cargo} at ${the(night, order.from)} for ${the(night, order.to)}. Ready ${clock(order.ready)}, due ${clock(order.due)}, pays ${money(order.fee)}.`;
}

/** Why the turning point pays, in route terms. @param {import("../engine/coach.js").TurningPoint} point */
export function explainPoint(night, point) {
  const { gained, lost, lapBefore, lapAfter, lastCall, known } = point.reason;
  const say = (entry) => errand(night, night.orders[entry.id]);
  const lines = [];
  if (gained.length) {
    const tight = gained.reduce((a, b) => (b.due - b.at < a.due - a.at ? b : a));
    lines.push(`It delivers ${list(gained.map(say))}${gained.length > 1 ? `. The tightest is ${say(tight)}` : ""}, at the door ${clock(tight.at)} for a ${clock(tight.due)} deadline.`);
  }
  if (lost.length) lines.push(`It gives up ${list(lost.map(say))}.`);
  const change = lapAfter - lapBefore;
  if (Math.abs(change) >= 2) lines.push(`Each lap gets ${minutes(Math.abs(change))} ${change < 0 ? "shorter" : "longer"}.`);
  if (known) lines.push(`You could have known: on the orders called by then it already looked ${money(point.seemed)} better.`);
  else if (lastCall > point.minute) lines.push(`Nobody could have known: the order that makes it pay was called at ${clock(lastCall)}.`);
  else lines.push("It would have looked like a bad idea at the time.");
  return lines;
}
