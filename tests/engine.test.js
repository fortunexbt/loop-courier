import assert from "node:assert/strict";
import test from "node:test";
import { ceiling } from "../src/engine/ceiling.js";
import { createCity } from "../src/engine/city.js";
import { openSplices } from "../src/engine/moves.js";
import { NIGHTS, SHIFT, createNight } from "../src/engine/night.js";
import { TICK, decodeRun, encodeRun, replay } from "../src/engine/replay.js";
import { minutesSpent, reasonFor } from "../src/engine/report.js";
import { createRng, intBetween, shuffled } from "../src/engine/rng.js";
import { DELIVERED, Shift, ride, spliced } from "../src/engine/shift.js";
import { solve, suggestedLoop } from "../src/engine/solver.js";

const SEEDS = ["METRO-7", "2026-12-23", "alpha", "бета", "7"];
const cities = SEEDS.map((seed) => createCity(seed));
const eachNight = (run) => cities.forEach((city) => NIGHTS.forEach((_, index) => run(createNight(city, index), city, index)));
const close = (a, b, message) => assert.ok(Math.abs(a - b) < 1e-6, `${message}: ${a} against ${b}`);

/** Shortest times by repeated relaxation: slow, obvious, and sharing no code with the game. */
function plainShortest(city, phase, source) {
  const time = city.nodes.map(() => Infinity);
  time[source] = 0;
  for (let changed = true; changed;) {
    changed = false;
    for (const edge of city.edges) {
      if (!edge.play || phase.closed[edge.id]) continue;
      const cost = edge.length / phase.speed[edge.id];
      for (const [a, b] of [[edge.a, edge.b], [edge.b, edge.a]]) if (time[a] + cost < time[b] - 1e-12) { time[b] = time[a] + cost; changed = true; }
    }
  }
  return time;
}

test("one seed always draws the same city and orders", () => {
  const again = createCity("METRO-7");
  assert.deepEqual(again.nodes, cities[0].nodes);
  assert.deepEqual(createNight(again, 3).orders, createNight(cities[0], 3).orders);
  assert.notDeepEqual(createCity("METRO-8").nodes, cities[0].nodes);
});

test("two hundred cities are connected, spread out and serviceable", () => {
  for (let index = 0; index < 200; index += 1) {
    const city = createCity(`check-${index}`);
    assert.equal(city.places.length, 12);
    assert.equal(city.bridges.length, 3);
    for (const night of [createNight(city, 0), createNight(city, 4)]) {
      for (const table of night.minutes) for (const row of table) for (const value of row) assert.ok(Number.isFinite(value));
      for (const order of night.orders) assert.ok(order.ready < order.due && order.due <= SHIFT && order.call <= order.ready && order.from !== order.to);
    }
    for (const a of city.places) for (const b of city.places) if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 60, `check-${index}: ${a.type.name} sits on ${b.type.name}`);
  }
});

test("travel tables match an independent shortest-path search", () => {
  eachNight((night, city) => night.phases.forEach((phase, at) => city.places.forEach((from) => {
    const time = plainShortest(city, phase, from.node);
    city.places.forEach((to) => close(night.minutes[at][from.id][to.id], time[to.node], "minutes"));
  })));
});

test("streets carry the ride: every trace is a connected walk whose length and time add up", () => {
  eachNight((night, city) => {
    const steps = [];
    const result = ride(night, { node: city.places[0].node }, 7, 20, Infinity, (edge, from, to) => steps.push({ edge, from, to }));
    let at = city.places[0].node;
    for (const { edge, from, to } of steps) {
      assert.equal(from, at);
      assert.deepEqual([city.edges[edge].a, city.edges[edge].b].sort(), [from, to].sort());
      at = to;
    }
    assert.equal(at, city.places[7].node);
    assert.ok(result.time > 20);
  });
});

test("nobody rides onto the closed bridge once it has shut", () => {
  for (const city of cities) {
    const night = createNight(city, 4);
    const shut = city.bridges[1].id;
    let opened = 0;
    for (const from of city.places) for (const to of city.places) {
      if (from === to) continue;
      ride(night, { node: from.node }, to.id, 95, Infinity, (edge) => assert.notEqual(edge, shut));
      ride(night, { node: from.node }, to.id, 5, Infinity, (edge) => { if (edge === shut) opened += 1; });
    }
    assert.ok(opened > 0, "the middle bridge should matter before it shuts");
  }
});

test("a shift does not depend on how finely it is advanced", () => {
  eachNight((night) => {
    const loop = suggestedLoop(night);
    const whole = new Shift(night, loop, { log: true }).finish();
    const fine = new Shift(night, loop, { log: true });
    for (let time = 0; time < SHIFT; time += 0.37) fine.advance(time);
    fine.finish();
    assert.deepEqual(fine.events, whole.events);
    assert.equal(fine.earned, whole.earned);
  });
});

test("the bag, the deadlines and the pay are honoured", () => {
  eachNight((night) => {
    const run = new Shift(night, suggestedLoop(night), { log: true }).finish();
    let bag = 0;
    let earned = 0;
    for (const event of run.events) {
      const order = night.orders[event.order];
      if (event.type === "pickup") { bag += 1; assert.ok(event.time >= order.ready && event.time <= order.due); }
      if (event.type === "late") bag -= 1;
      if (event.type === "deliver") { bag -= 1; earned += order.fee; assert.ok(event.time <= order.due && run.pickedAt[event.order] < event.time); }
      assert.ok(bag >= 0 && bag <= night.kit.bag);
    }
    assert.equal(earned, run.earned);
  });
});

test("the report's minutes always add up to the whole shift", () => {
  eachNight((night) => {
    const run = new Shift(night, suggestedLoop(night), { log: true }).finish();
    close(Object.values(minutesSpent(run)).reduce((a, b) => a + b, 0), SHIFT, "minutes");
    for (const order of night.orders) assert.equal(reasonFor(run, order.id).kind === "delivered", run.status[order.id] === DELIVERED);
  });
});

test("a flip is a 2-opt move and a splice never moves the courier", () => {
  assert.deepEqual(spliced([1, 2, 3, 4, 5], { kind: "flip", from: 2, to: 4 }), [1, 4, 3, 2, 5]);
  assert.deepEqual(spliced([1, 2, 3], { kind: "insert", stop: 9, after: 2 }), [1, 2, 9, 3]);
  assert.deepEqual(spliced([1, 2, 3], { kind: "insert", stop: 9, after: 3 }), [9, 1, 2, 3]);
  assert.throws(() => spliced([1, 2], { kind: "drop", stop: 1 }));
  const rng = createRng("splices");
  eachNight((night, city) => {
    const shift = new Shift(night, suggestedLoop(night)).advance(30 + rng() * 150);
    const where = (spot) => ("node" in spot ? city.nodes[spot.node] : (() => {
      const [a, b] = [city.nodes[spot.from], city.nodes[spot.to]];
      const t = spot.along / city.edges[spot.edge].length;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    })());
    const before = where(shift.position());
    const splices = openSplices(shift.upcoming(), 12);
    shift.splice(splices[intBetween(rng, 0, splices.length)]);
    const after = where(shift.position());
    close(before.x, after.x, "x");
    close(before.y, after.y, "y");
  });
});

test("a run survives the trip through a link, move for move", () => {
  const rng = createRng("codes");
  eachNight((night) => {
    const opening = suggestedLoop(night);
    const shift = new Shift(night, opening, { log: true });
    const moves = [];
    for (const minute of [40, 90, 150]) {
      const time = Math.ceil((minute + rng() * 20) / TICK) * TICK;
      shift.advance(time);
      const splices = openSplices(shift.upcoming(), 12);
      const splice = splices[intBetween(rng, 0, splices.length)];
      shift.splice(splice);
      moves.push({ time, splice });
    }
    shift.finish();
    const decoded = decodeRun(encodeRun(opening, moves), 12);
    assert.equal(replay(night, decoded.opening, decoded.moves).earned, shift.earned);
  });
  for (const bad of ["", "a", "aa", "az", "abc~9", "abc~zzz.fab", "abc~10.xab", "abc~10.i"]) assert.equal(decodeRun(bad, 12), null, bad);
});

/** Every loop over a few addresses, both ways round and from every start. */
function* everyLoop(places, prefix = []) {
  if (prefix.length >= 2) yield prefix;
  for (const place of places) if (!prefix.includes(place)) yield* everyLoop(places, [...prefix, place]);
}
/** A small night over the first few addresses. */
function smallNight(seed, index, count) {
  const city = createCity(seed);
  const small = { ...city, places: city.places.slice(0, count) };
  return createNight(small, index);
}

test("on six addresses the solver finds the best loop there is", () => {
  let exact = 0;
  const cases = [];
  for (let index = 0; index < 10; index += 1) cases.push(smallNight(`small-${index}`, index % 5, 6));
  for (const night of cases) {
    let best = 0;
    for (const loop of everyLoop([0, 1, 2, 3, 4, 5])) best = Math.max(best, new Shift(night, loop).finish().earned);
    const found = solve(night, 40000).earned;
    assert.ok(found <= best);
    if (found === best) exact += 1;
  }
  assert.ok(exact >= 9, `matched ${exact} of ${cases.length}`);
});

/** The same relaxed problem solved by plain search over which door to visit next. */
function freestBrute(night) {
  const { orders, kit } = night;
  let best = 0;
  const visit = (door, time, state, bag, earned) => {
    best = Math.max(best, earned);
    orders.forEach((order, id) => {
      if (state[id] === 2 || (state[id] === 0 && bag >= kit.bag)) return;
      const goal = state[id] === 0 ? order.from : order.to;
      const at = door === goal ? time : door < 0 ? time : time + night.minutes[0][door][goal];
      const next = state.slice();
      next[id] += 1;
      if (state[id] === 0) {
        const leave = Math.max(at, order.ready) + (door === goal ? 0 : 1.5);
        if (leave <= order.due) visit(goal, leave, next, bag + 1, earned);
      } else if ((door === goal ? at - 1.5 : at) <= order.due) visit(goal, door === goal ? at : at + 1.5, next, bag - 1, earned + order.fee);
    });
  };
  visit(-1, 0, orders.map(() => 0), 0, 0);
  return best;
}

test("the ceiling equals a brute-force search on five orders", () => {
  for (let index = 0; index < 8; index += 1) {
    const night = createNight(createCity(`tiny-${index}`), 0);
    night.orders = night.orders.slice(0, 5).map((order, id) => ({ ...order, id }));
    assert.equal(ceiling(night).earned, freestBrute(night), `tiny-${index}`);
  }
});

test("no loop, spliced or not, ever beats the ceiling", () => {
  const rng = createRng("under");
  eachNight((night) => {
    const top = ceiling(night).earned;
    assert.ok(solve(night, 6000).earned <= top);
    for (let trial = 0; trial < 150; trial += 1) {
      const shift = new Shift(night, shuffled(rng, night.city.places.map((place) => place.id)).slice(0, intBetween(rng, 3, 11)));
      for (const minute of [30, 80, 140]) {
        shift.advance(minute + rng() * 30);
        const splices = openSplices(shift.upcoming(), 12);
        shift.splice(splices[intBetween(rng, 0, splices.length)]);
      }
      assert.ok(shift.finish().earned <= top);
    }
  });
});
