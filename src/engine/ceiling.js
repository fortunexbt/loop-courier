// An upper bound on the night. Drop the loop entirely: imagine a courier who knows every order,
// may ride anywhere in any order, start at any address, wait at doors and refuse parcels.
// Every ride the game allows is also open to that courier, so nobody can earn more.
//
// The best such ride is found exactly by dynamic programming. A state is (which orders have been
// delivered, which are in the bag, which door we are at) and holds the earliest minute it can be
// reached. Travel is first-in-first-out, so being earlier never hurts and one number is enough.
import { HANDOVER, createHeap, phaseAt } from "./night.js";

/** @typedef {import("./night.js").Night} Night */

/** Earliest arrival at every address when leaving `place` at `depart`, waiting at a shut bridge if that helps. */
export function earliestArrivals(night, place, depart) {
  const { city, phases } = night;
  const time = new Float64Array(city.nodes.length).fill(Infinity);
  const done = new Uint8Array(city.nodes.length);
  const heap = createHeap();
  time[city.places[place].node] = depart;
  heap.push(depart, city.places[place].node);
  while (heap.size()) {
    const at = heap.pop();
    if (done[at]) continue;
    done[at] = 1;
    for (const { edge, to } of city.adjacency[at]) {
      let now = time[at];
      let phase = phaseAt(night, now);
      while (phase < phases.length && phases[phase].closed[edge]) { now = phases[phase].end; phase += 1; }
      if (phase === phases.length) continue;
      let left = city.edges[edge].length;
      while (phase < phases.length - 1 && now + left / phases[phase].speed[edge] > phases[phase].end) {
        left -= (phases[phase].end - now) * phases[phase].speed[edge];
        now = phases[phase].end;
        phase += 1;
      }
      now += left / phases[phase].speed[edge];
      if (now < time[to]) { time[to] = now; heap.push(now, to); }
    }
  }
  return Float64Array.from(city.places, (entry) => time[entry.node]);
}

/** Departures are rounded down to this many minutes when a ride crosses a change of conditions. */
const GRAIN = 0.25;
/** Guards the comparison against Float32 rounding; only ever loosens the bound. */
const SLACK = 1e-3;

/** @param {Night} night */
export function ceiling(night) {
  const { orders, kit, phases } = night;
  const count = orders.length;
  const doors = night.city.places.length;
  const pow = Array.from({ length: count + 1 }, (_, index) => 3 ** index);
  const cache = new Map();
  const reach = (from, to, depart) => {
    const phase = phaseAt(night, depart);
    // Inside one phase the table is exact, provided a later phase could not overtake it.
    if (phase === phases.length - 1) return depart + night.minutes[phase][from][to];
    const direct = depart + night.minutes[phase][from][to];
    if (direct <= phases[phase].end) return direct;
    const slot = Math.floor(depart / GRAIN);
    const key = slot * doors + from;
    let row = cache.get(key);
    if (!row) { row = earliestArrivals(night, from, slot * GRAIN); cache.set(key, row); }
    return row[to];
  };

  // Ternary code per order: 0 untouched, 1 in the bag, 2 delivered. Codes only ever grow.
  const total = pow[count];
  const reached = new Float32Array(total * doors).fill(Infinity);
  for (let door = 0; door < doors; door += 1) reached[door] = 0;
  const digits = new Uint8Array(count);
  let best = 0;
  let bestSet = 0;
  let states = 0;
  for (let code = 0; code < total; code += 1) {
    let bag = 0;
    let earned = 0;
    let rest = code;
    for (let id = 0; id < count; id += 1) {
      const digit = rest % 3;
      rest = (rest - digit) / 3;
      digits[id] = digit;
      if (digit === 1) bag += 1;
      else if (digit === 2) earned += orders[id].fee;
    }
    if (bag > kit.bag) continue;
    for (let door = 0; door < doors; door += 1) {
      const now = reached[code * doors + door];
      if (now === Infinity) continue;
      states += 1;
      if (earned > best) { best = earned; bestSet = code; }
      for (let id = 0; id < count; id += 1) {
        const order = orders[id];
        if (digits[id] === 0) {
          if (bag >= kit.bag || now > order.due) continue;
          const at = order.from === door && code > 0 ? Math.max(now, order.ready)
            : Math.max(order.from === door ? now : reach(door, order.from, now), order.ready) + HANDOVER;
          if (at > order.due) continue;
          const slot = (code + pow[id]) * doors + order.from;
          if (at < reached[slot]) reached[slot] = at;
        } else if (digits[id] === 1) {
          const at = order.to === door ? now - HANDOVER : reach(door, order.to, now);
          if (at > order.due + SLACK) continue;
          const slot = (code + pow[id]) * doors + order.to;
          const leave = order.to === door ? now : at + HANDOVER;
          if (leave < reached[slot]) reached[slot] = leave;
        }
      }
    }
  }
  const delivered = orders.filter((_, id) => Math.floor(bestSet / pow[id]) % 3 === 2).map((order) => order.id);
  return { earned: best, delivered, states };
}
