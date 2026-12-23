// The opponent. It knows every order of the night in advance but must commit to one loop:
// no splices. It is a heuristic (greedy insertion, then large neighbourhood search with relocate,
// swap and 2-opt polishing), so its loop is strong but not proven best.
import { between, createRng, intBetween, shuffled } from "./rng.js";
import { MIN_STOPS, Shift } from "./shift.js";

/** @typedef {import("./night.js").Night} Night */

/** Earnings first; between equal loops, prefer the one that rides less per lap. */
export function valueOf(night, stops) {
  if (stops.length < MIN_STOPS) return 0;
  const earned = new Shift(night, stops).finish().earned;
  let lap = 0;
  for (let index = 0; index < stops.length; index += 1) lap += night.minutes[0][stops[index]][stops[(index + 1) % stops.length]];
  return earned - lap * 0.001;
}

/**
 * Add orders at their best positions until nothing helps. A lone address rarely pays, so each
 * trial places both ends of an order. `skip` drops random orders from the trial for variety.
 */
function growGreedily(night, stops, value, evaluate, skip = () => false) {
  let current = stops;
  let best = value;
  for (;;) {
    let found = null;
    const trial = (candidate) => {
      const score = evaluate(candidate);
      if (score > best) { best = score; found = candidate; }
    };
    for (const order of night.orders) {
      const missing = [order.from, order.to].filter((place) => !current.includes(place));
      if (!missing.length || skip()) continue;
      for (let at = 0; at <= current.length; at += 1) {
        const once = [...current.slice(0, at), missing[0], ...current.slice(at)];
        if (missing.length === 1) { trial(once); continue; }
        for (let other = 0; other <= once.length; other += 1) {
          trial([...once.slice(0, other), missing[1], ...once.slice(other)]);
        }
      }
    }
    if (!found) return { stops: current, value: best };
    current = found;
  }
}

/** Relocate, flip, swap and drop until no single move pays. */
function polish(start, evaluate) {
  let current = start;
  for (;;) {
    let better = null;
    const trial = (stops) => {
      const value = evaluate(stops);
      if (value > (better ?? current).value) better = { stops, value };
    };
    const { stops } = current;
    for (let a = 0; a < stops.length; a += 1) {
      const without = stops.filter((_, index) => index !== a);
      if (without.length >= MIN_STOPS) trial(without);
      for (let b = 0; b < stops.length; b += 1) {
        if (b !== a) trial([...without.slice(0, b), stops[a], ...without.slice(b)]);
        if (b > a) {
          trial([...stops.slice(0, a), ...stops.slice(a, b + 1).reverse(), ...stops.slice(b + 1)]);
          const swapped = stops.slice();
          [swapped[a], swapped[b]] = [swapped[b], swapped[a]];
          trial(swapped);
        }
      }
      trial([...stops.slice(a), ...stops.slice(0, a)]);
    }
    if (!better) return current;
    current = better;
  }
}

/** The loop greedy insertion builds from the single most valuable order. @param {Night} night */
export function greedyLoop(night) {
  const evaluate = (stops) => valueOf(night, stops);
  let best = { stops: [night.orders[0].from, night.orders[0].to], value: -Infinity };
  for (const order of night.orders) {
    const stops = [order.from, order.to];
    const value = evaluate(stops);
    if (value > best.value) best = { stops, value };
  }
  return growGreedily(night, best.stops, best.value, evaluate);
}

/**
 * Large neighbourhood search: tear out part of the loop, rebuild it greedily, polish, and keep
 * the result if it is better or only slightly worse.
 * @param {Night} night
 * @param {{evaluations?: number}} [options]
 */
export function createSolver(night, { evaluations = 160000 } = {}) {
  const rng = createRng(`${night.city.seed}#solver-${night.index}-${night.kitCode}`);
  let spent = 0;
  const evaluate = (stops) => { spent += 1; return valueOf(night, stops); };
  let best = greedyLoop(night);
  let current = polish(best, evaluate);
  if (current.value > best.value) best = current;

  function restart() {
    const order = night.orders[intBetween(rng, 0, night.orders.length)];
    return [order.from, order.to];
  }

  function scramble() {
    const places = shuffled(rng, night.city.places.map((_, place) => place));
    return places.slice(0, intBetween(rng, 3, places.length + 1));
  }

  return {
    get best() { return best; },
    get spent() { return spent; },
    get done() { return spent >= evaluations; },
    /** Spend about `count` more evaluations. */
    step(count) {
      const stop = Math.min(evaluations, spent + count);
      while (spent < stop) {
        const tear = between(rng, 0.2, 0.75);
        const draw = rng();
        // Now and then start from a random loop: some of the best loops hold several stops that
        // only pay together, and growing one order at a time never reaches them.
        const kept = draw < 0.08 ? restart() : draw < 0.2 ? scramble() : current.stops.filter(() => rng() > tear);
        const base = kept.length >= MIN_STOPS ? kept : restart();
        const rebuilt = polish(growGreedily(night, base, evaluate(base), evaluate, () => rng() < 0.35), evaluate);
        // A threshold rather than exp(): Math.exp may differ in the last bit between browsers.
        const heat = 30 * (1 - spent / evaluations) * rng() * rng();
        if (rebuilt.value > current.value - heat) current = rebuilt;
        if (current.value > best.value) best = current;
      }
      return best;
    },
  };
}

/** Run the solver to the end. @param {Night} night @param {number} [evaluations] */
export function solve(night, evaluations) {
  const solver = createSolver(night, { evaluations });
  while (!solver.done) solver.step(5000);
  return { stops: solver.best.stops, earned: new Shift(night, solver.best.stops).finish().earned };
}

/** What Base suggests: visit every address on the board, always riding to the closest one next. @param {Night} night */
export function suggestedLoop(night) {
  const known = night.orders.filter((order) => order.call === 0);
  const first = known.reduce((soonest, order) => (order.ready < soonest.ready ? order : soonest), known[0]);
  const wanted = new Set(known.flatMap((order) => [order.from, order.to]));
  const loop = [first.from];
  wanted.delete(first.from);
  while (wanted.size) {
    const here = loop[loop.length - 1];
    const next = [...wanted].reduce((near, place) => (night.minutes[0][here][place] < night.minutes[0][here][near] ? place : near));
    loop.push(next);
    wanted.delete(next);
  }
  return loop;
}
