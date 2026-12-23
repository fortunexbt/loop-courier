// A finished shift as a short code: the opening loop, then each splice with its minute.
// Anyone can replay it, because the shift is a pure function of city, night, kit and these moves.
import { SHIFT } from "./night.js";
import { Shift } from "./shift.js";

/** Splices land on a grid this many minutes wide, so a time survives the trip through a URL. */
export const TICK = 0.05;
const letter = (place) => String.fromCharCode(97 + place);
const kinds = { insert: "i", flip: "f", drop: "d" };

/** @typedef {{time: number, splice: import("./shift.js").Splice}} Move */

/** Snap a minute up to the splice grid. */
export const toTick = (time) => Math.ceil(time / TICK - 1e-9);

/** @param {number[]} opening @param {Move[]} moves */
export function encodeRun(opening, moves) {
  return [opening.map(letter).join(""), ...moves.map(({ time, splice }) => {
    const places = splice.kind === "insert" ? [splice.stop, splice.after] : splice.kind === "flip" ? [splice.from, splice.to] : [splice.stop];
    return `${Math.round(time / TICK).toString(36)}.${kinds[splice.kind]}${places.map(letter).join("")}`;
  })].join("~");
}

/** @param {string} code @param {number} places @returns {{opening: number[], moves: Move[]} | null} */
export function decodeRun(code, places) {
  const index = (char) => char.charCodeAt(0) - 97;
  const valid = (list) => list.every((place) => place >= 0 && place < places) && new Set(list).size === list.length;
  const [head, ...rest] = code.split("~");
  const opening = [...head].map(index);
  if (opening.length < 2 || !valid(opening) || rest.length > 12) return null;
  /** @type {Move[]} */
  const moves = [];
  for (const part of rest) {
    const match = /^([0-9a-z]{1,3})\.([ifd])([a-z]{1,2})$/.exec(part);
    if (!match) return null;
    const time = parseInt(match[1], 36) * TICK;
    const [a, b] = [...match[3]].map(index);
    if (time > SHIFT || !valid([...match[3]].map(index)) || (match[2] === "d") !== (b === undefined)) return null;
    const splice = match[2] === "i" ? { kind: "insert", stop: a, after: b } : match[2] === "f" ? { kind: "flip", from: a, to: b } : { kind: "drop", stop: a };
    moves.push({ time, splice: /** @type {import("./shift.js").Splice} */ (splice) });
  }
  return { opening, moves };
}

/** Ride a run again to `until`. Returns null if a move is impossible. */
export function replay(night, opening, moves, until = SHIFT) {
  const shift = new Shift(night, opening, { log: true });
  try {
    for (const { time, splice } of moves) {
      if (time > until) break;
      shift.advance(time).splice(splice);
    }
  } catch { return null; }
  return shift.advance(until);
}
