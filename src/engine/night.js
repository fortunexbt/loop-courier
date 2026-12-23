// One night's work: street conditions over time, the orders, and shortest paths under each condition.
import { ROAD, ROAD_SPEED, distance } from "./city.js";
import { between, createRng, intBetween, pick, shuffled } from "./rng.js";

/** Minutes in a shift, 20:00 to midnight. */
export const SHIFT = 240;
/** Minutes spent at a door where anything changes hands. */
export const HANDOVER = 1.5;

/** @typedef {{id: number, from: number, to: number, ready: number, due: number, fee: number, call: number, direct: number}} Order */
/** @typedef {{start: number, end: number, label: string, speed: Float64Array, closed: Uint8Array}} Phase */
/** @typedef {{speed: number, bag: number, tape: number, ear: number}} Kit */

export const NIGHTS = [
  { day: "Monday", title: "Clear", orders: 9, known: 6, rain: 0, brief: "Dry roads and nine orders. Six are on the board now, three will come over the radio." },
  { day: "Tuesday", title: "Rush hour", orders: 10, known: 6, rain: 0.15, brief: "From 20:40 to 21:50 the avenues crawl at under half speed. Side streets keep moving." },
  { day: "Wednesday", title: "Rain", orders: 11, known: 7, rain: 1, brief: "Everything is slower in the wet, and alleys are the worst of it." },
  { day: "Thursday", title: "Night market", orders: 11, known: 6, rain: 0, brief: "Stalls fill the streets around the market until 23:00. Orders to and from it pay half as much again." },
  { day: "Friday", title: "Bridge works", orders: 12, known: 7, rain: 0.7, brief: "It is raining, and the middle bridge shuts at 21:30. Know which bank you want to be on." },
];

/** What you can add to the kit after a shift. */
export const UPGRADES = [
  { id: "g", kit: "speed", name: "Lighter wheels", detail: "Ride 8% faster. The solver gets them too." },
  { id: "b", kit: "bag", name: "Bigger bag", detail: "Carry one more parcel. The solver gets it too." },
  { id: "t", kit: "tape", name: "Another roll of tape", detail: "One more splice every night. The solver never splices." },
  { id: "e", kit: "ear", name: "A friend at Base", detail: "Hear every radio order 15 minutes sooner. The solver already knows them all." },
];

/** @param {string} code letters from UPGRADES, repeats allowed @returns {Kit} */
export function kitFromCode(code) {
  const count = (id) => [...code].filter((letter) => letter === id).length;
  return { speed: 1 + 0.08 * count("g"), bag: 3 + count("b"), tape: 3 + count("t"), ear: 15 * count("e") };
}

/** Three of the four upgrades, chosen by the city and the night. @param {string} seed @param {number} night */
export function upgradesOffered(seed, night) {
  return shuffled(createRng(`${seed}#kit-${night}`), UPGRADES).slice(0, 3);
}

/** @param {import("./city.js").City} city @param {number} index @param {Kit} kit @returns {Phase[]} */
function createPhases(city, index, kit) {
  const { edges, nodes } = city;
  /** @type {(label: string, start: number, end: number, factor: (edge: import("./city.js").Edge) => number, closedBridge?: number) => Phase} */
  const phase = (label, start, end, factor, closedBridge = -1) => ({
    label, start, end,
    speed: Float64Array.from(edges, (edge) => ROAD_SPEED[edge.kind] * kit.speed * factor(edge)),
    closed: Uint8Array.from(edges, (edge) => (closedBridge >= 0 && edge.bridge === closedBridge ? 1 : 0)),
  });
  const wet = (edge) => (edge.kind === ROAD.alley ? 0.62 : edge.kind === ROAD.street ? 0.8 : 0.86);
  if (index === 1) {
    const rush = (edge) => (edge.kind === ROAD.avenue ? 0.42 : edge.kind === ROAD.street ? 0.88 : 1);
    return [phase("Clear", 0, 40, () => 1), phase("Rush hour", 40, 110, rush), phase("Clear", 110, SHIFT, () => 1)];
  }
  if (index === 2) return [phase("Rain", 0, SHIFT, wet)];
  if (index === 3) {
    const market = marketCentre(city);
    const stalls = (edge) => {
      const middle = { x: (nodes[edge.a].x + nodes[edge.b].x) / 2, y: (nodes[edge.a].y + nodes[edge.b].y) / 2 };
      return edge.bridge < 0 && distance(middle, market) < MARKET_RADIUS ? 0.36 : 1;
    };
    return [phase("Market open", 0, 180, stalls), phase("Clear", 180, SHIFT, () => 1)];
  }
  if (index === 4) return [phase("Rain", 0, 90, wet), phase("Bridge shut", 90, SHIFT, wet, 1)];
  return [phase("Clear", 0, SHIFT, () => 1)];
}

export const MARKET_RADIUS = 165;
/** @param {import("./city.js").City} city */
export function marketCentre(city) {
  const market = city.districts.find((entry) => entry.name === "market");
  if (!market) throw new Error("Every city has a market");
  return market;
}

/**
 * Shortest-time tree to one address under one phase.
 * @returns {{time: Float64Array, next: Int32Array}} minutes to the target, and the edge to take from each node
 */
function treeTo(city, phase, target) {
  const size = city.nodes.length;
  const time = new Float64Array(size).fill(Infinity);
  const next = new Int32Array(size).fill(-1);
  const done = new Uint8Array(size);
  const heap = createHeap();
  time[target] = 0;
  heap.push(0, target);
  while (heap.size()) {
    const at = heap.pop();
    if (done[at]) continue;
    done[at] = 1;
    for (const { edge, to } of city.adjacency[at]) {
      if (phase.closed[edge]) continue;
      const candidate = time[at] + city.edges[edge].length / phase.speed[edge];
      if (candidate < time[to]) {
        time[to] = candidate;
        next[to] = edge;
        heap.push(candidate, to);
      }
    }
  }
  return { time, next };
}

/** Binary heap keyed by time; ties leave in insertion-independent node order. */
export function createHeap() {
  const keys = [];
  const values = [];
  const before = (a, b) => keys[a] < keys[b] || (keys[a] === keys[b] && values[a] < values[b]);
  const swap = (a, b) => {
    [keys[a], keys[b]] = [keys[b], keys[a]];
    [values[a], values[b]] = [values[b], values[a]];
  };
  return {
    size: () => keys.length,
    push(key, value) {
      let index = keys.push(key) - 1;
      values.push(value);
      while (index > 0) {
        const parent = (index - 1) >> 1;
        if (!before(index, parent)) break;
        swap(index, parent);
        index = parent;
      }
    },
    pop() {
      const top = values[0];
      const key = /** @type {number} */ (keys.pop());
      const value = /** @type {number} */ (values.pop());
      if (keys.length) {
        keys[0] = key;
        values[0] = value;
        let index = 0;
        for (;;) {
          let least = index;
          const left = index * 2 + 1;
          if (left < keys.length && before(left, least)) least = left;
          if (left + 1 < keys.length && before(left + 1, least)) least = left + 1;
          if (least === index) break;
          swap(index, least);
          index = least;
        }
      }
      return top;
    },
  };
}

/** @returns {Order[]} sorted by due time */
function createOrders(city, index, kit, minutes) {
  const spec = NIGHTS[index];
  const rng = createRng(`${city.seed}#orders-v2-${index}`);
  const { places } = city;
  const inMarket = (place) => index === 3 && distance(place, marketCentre(city)) < MARKET_RADIUS;
  const busy = shuffled(rng, places);
  const used = new Set();
  const orders = [];
  for (let slot = 0; slot < spec.orders; slot += 1) {
    let from = busy[0];
    let to = busy[1];
    for (let attempt = 0; attempt < 80; attempt += 1) {
      from = busy[Math.floor(rng() * rng() * busy.length)];
      to = pick(rng, places);
      const marketNight = index === 3 && slot % 2 === 0 && attempt < 40;
      if (marketNight && !inMarket(from) && !inMarket(to)) continue;
      const direct = minutes[from.id][to.id];
      if (from !== to && direct > 6 && !used.has(`${from.id}-${to.id}`)) break;
    }
    used.add(`${from.id}-${to.id}`);
    const direct = minutes[from.id][to.id];
    const ready = Math.round(((slot + rng() * 0.9) / spec.orders) * 172);
    const patience = 1.35 + rng() * 1.1;
    const due = Math.min(SHIFT - 2, Math.round(ready + direct * patience + between(rng, 24, 52)));
    const urgent = rng() < 0.2;
    const fee = Math.round((8 + direct * 1.3 + (patience < 1.7 ? 5 : 0) + rng() * 6)
      * (urgent ? 1.7 : 1) * (inMarket(from) || inMarket(to) ? 1.5 : 1));
    orders.push({ id: 0, from: from.id, to: to.id, ready, due, fee, call: 0, direct });
  }
  // The first few are on the board. The rest come over the radio shortly before they are ready.
  const early = orders.map((order) => order.ready).sort((a, b) => a - b)[2];
  const later = shuffled(rng, orders.filter((order) => order.ready > Math.max(early, 24)));
  for (const order of later.slice(0, spec.orders - spec.known)) {
    order.call = Math.max(8, order.ready - intBetween(rng, 4, 16) - kit.ear);
  }
  orders.sort((a, b) => a.due - b.due || a.ready - b.ready || a.from - b.from);
  orders.forEach((order, id) => { order.id = id; });
  return orders;
}

/** @param {import("./city.js").City} city @param {number} index 0 for Monday @param {string} [kitCode] */
export function createNight(city, index, kitCode = "") {
  const kit = kitFromCode(kitCode);
  const phases = createPhases(city, index, kit);
  const solve = (phase) => city.places.map((place) => treeTo(city, phase, place.node));
  const trees = phases.map(solve);
  const table = (tree) => city.places.map((from) => Float64Array.from(city.places, (to) => tree[to.id].time[from.node]));
  const minutes = trees.map(table);
  // Orders and "minutes lost" are both measured against dry, empty streets on the standard bike.
  const base = table(solve({ ...createPhases(city, 0, kitFromCode(""))[0] }));
  return {
    city, index, kitCode, kit, phases, trees, minutes, base,
    ...NIGHTS[index],
    closedBridge: index === 4 ? 1 : -1,
    orders: createOrders(city, index, kit, base),
  };
}
/** @typedef {ReturnType<typeof createNight>} Night */

/** @param {Night} night @param {number} time */
export function phaseAt(night, time) {
  let index = 0;
  while (index < night.phases.length - 1 && time >= night.phases[index].end) index += 1;
  return index;
}
