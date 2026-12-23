// The shift itself: one courier riding a closed loop of addresses through the street graph.
// Live play, the splice preview, the solver and the report all run this same class.
import { HANDOVER, SHIFT, phaseAt } from "./night.js";

export const WAITING = 0;
export const ABOARD = 1;
export const DELIVERED = 2;
export const LATE = 3;
export const MIN_STOPS = 2;

/** @typedef {{node: number}} AtNode */
/** @typedef {{edge: number, from: number, to: number, along: number}} OnEdge */
/** @typedef {{kind: "insert", stop: number, after: number} | {kind: "flip", from: number, to: number} | {kind: "drop", stop: number}} Splice */
/** @typedef {{type: "visit" | "pickup" | "deliver" | "late" | "expire", time: number, place: number, order: number}} ShiftEvent */

/**
 * Ride from a spot to an address, re-deciding at every corner as conditions change.
 * Stops early at `until` and reports where the courier is.
 * @param {import("./night.js").Night} night
 * @param {AtNode | OnEdge} spot
 * @param {number} place
 * @param {number} depart
 * @param {number} [until]
 * @param {((edge: number, from: number, to: number, along: number) => void) | null} [trace]
 */
export function ride(night, spot, place, depart, until = Infinity, trace = null) {
  const { city, phases, trees } = night;
  const target = city.places[place].node;
  let time = depart;
  let phase = phaseAt(night, time);
  let edge = -1;
  let from = -1;
  let to = "node" in spot ? spot.node : spot.to;
  let along = 0;
  if ("edge" in spot) {
    edge = spot.edge;
    from = spot.from;
    along = spot.along;
    trace?.(edge, from, to, along);
  }
  for (;;) {
    if (edge >= 0) {
      const { length } = city.edges[edge];
      while (along < length) {
        const speed = phases[phase].speed[edge];
        const finish = time + (length - along) / speed;
        const limit = Math.min(phases[phase].end, until);
        if (finish <= limit || (phase === phases.length - 1 && finish <= until)) { time = finish; break; }
        along += (limit - time) * speed;
        time = limit;
        if (limit === until) return { time, arrived: false, spot: { edge, from, to, along } };
        phase += 1;
      }
    }
    if (to === target) return { time, arrived: true, spot: { node: to } };
    while (phase < phases.length - 1 && time >= phases[phase].end) phase += 1;
    edge = trees[phase][place].next[to];
    if (edge < 0) throw new Error("No road to that address");
    from = to;
    to = city.edges[edge].a === from ? city.edges[edge].b : city.edges[edge].a;
    along = 0;
    trace?.(edge, from, to, 0);
  }
}

/** Arrival time at an address, using the table when no change of conditions falls inside the ride. */
export function arrival(night, spot, place, depart, origin = -1) {
  if (origin >= 0) {
    const phase = phaseAt(night, depart);
    const time = depart + night.minutes[phase][origin][place];
    if (time <= night.phases[phase].end || phase === night.phases.length - 1) return time;
  }
  return ride(night, spot, place, depart).time;
}

export class Shift {
  /**
   * @param {import("./night.js").Night} night
   * @param {number[]} stops addresses in riding order; the courier starts at the first
   * @param {{log?: boolean, heardBy?: number}} [options] heardBy hides orders the radio has not called by that minute
   */
  constructor(night, stops, { log = false, heardBy = Infinity } = {}) {
    if (stops.length < MIN_STOPS) throw new RangeError("A loop needs two addresses");
    this.night = night;
    this.log = log;
    this.heardBy = heardBy;
    this.time = 0;
    this.stops = stops.slice();
    this.next = 0;
    const count = night.orders.length;
    this.status = new Uint8Array(count);
    this.pickedAt = new Float64Array(count).fill(-1);
    this.doneAt = new Float64Array(count).fill(-1);
    this.aboard = 0;
    this.earned = 0;
    this.delivered = 0;
    this.streak = 0;
    /** @type {ShiftEvent[]} */
    this.events = [];
    this.splices = 0;
    this.onLoop = new Uint8Array(night.city.places.length);
    for (const stop of stops) this.onLoop[stop] = 1;
    // The current leg. `origin` is the address it began at, or -1 when a splice began it mid-street.
    /** @type {AtNode | OnEdge} */
    this.spot = { node: night.city.places[stops[0]].node };
    this.origin = stops[0];
    this.depart = 0;
    this.arrive = 0;
    /** @type {{depart: number, arrive: number, spot: AtNode | OnEdge, place: number, dwell: number}[]} */
    this.legs = [];
  }

  /** @param {boolean} [log] */
  copy(log = false, heardBy = this.heardBy) {
    const other = /** @type {Shift} */ (Object.create(Shift.prototype));
    Object.assign(other, this, {
      log, heardBy,
      stops: this.stops.slice(),
      status: this.status.slice(),
      pickedAt: this.pickedAt.slice(),
      doneAt: this.doneAt.slice(),
      onLoop: this.onLoop.slice(),
      events: log ? this.events.slice() : [],
      legs: log ? this.legs.slice() : [],
    });
    return other;
  }

  /** The stops still to come, in riding order. */
  upcoming() {
    return this.stops.slice(this.next).concat(this.stops.slice(0, this.next));
  }

  note(type, time, place, order) {
    if (this.log) this.events.push({ type, time, place, order });
  }

  /** Throw out parcels whose time ran out before `time`. */
  expire(time) {
    const { orders } = this.night;
    for (let id = 0; id < orders.length && orders[id].due < time; id += 1) {
      const status = this.status[id];
      if (status > ABOARD || orders[id].call > this.heardBy) continue;
      if (status === ABOARD) this.aboard -= 1;
      this.status[id] = LATE;
      this.doneAt[id] = orders[id].due;
      this.streak = 0;
      this.note(status === ABOARD ? "late" : "expire", orders[id].due, status === ABOARD ? orders[id].to : orders[id].from, id);
    }
  }

  /** Ride to `until`, in minutes after 20:00. */
  advance(until) {
    const end = Math.min(until, SHIFT);
    while (this.arrive <= end) this.visit();
    this.expire(end);
    this.time = Math.max(this.time, end);
    return this;
  }

  finish() { return this.advance(SHIFT); }

  visit() {
    const { orders, kit, city } = this.night;
    const place = this.stops[this.next];
    const time = this.arrive;
    this.expire(time);
    let busy = false;
    for (let id = 0; id < orders.length; id += 1) {
      const order = orders[id];
      if (order.to !== place || this.status[id] !== ABOARD) continue;
      this.status[id] = DELIVERED;
      this.doneAt[id] = time;
      this.aboard -= 1;
      this.earned += order.fee;
      this.delivered += 1;
      this.streak += 1;
      busy = true;
      this.note("deliver", time, place, id);
    }
    // Soonest due first, and only parcels whose destination is on the loop.
    for (let id = 0; id < orders.length && this.aboard < kit.bag; id += 1) {
      const order = orders[id];
      if (order.from !== place || this.status[id] !== WAITING || order.ready > time || order.due < time) continue;
      if (order.call > this.heardBy || !this.onLoop[order.to]) continue;
      this.status[id] = ABOARD;
      this.pickedAt[id] = time;
      this.aboard += 1;
      busy = true;
      this.note("pickup", time, place, id);
    }
    this.note("visit", time, place, -1);
    if (this.log) this.legs.push({ depart: this.depart, arrive: time, spot: this.spot, place, dwell: busy ? HANDOVER : 0 });
    this.next = (this.next + 1) % this.stops.length;
    this.origin = place;
    this.spot = { node: city.places[place].node };
    this.depart = time + (busy ? HANDOVER : 0);
    this.arrive = arrival(this.night, this.spot, this.stops[this.next], this.depart, place);
  }

  /** Where the courier is right now. @returns {AtNode | OnEdge} */
  position() {
    if (this.time <= this.depart) return this.spot;
    return ride(this.night, this.spot, this.stops[this.next], this.depart, this.time).spot;
  }

  /** Apply a splice at the current minute. The courier may turn around in the street. @param {Splice} splice */
  splice(splice) {
    const order = spliced(this.upcoming(), splice);
    const target = this.stops[this.next];
    const here = this.position();
    this.stops = order;
    this.next = 0;
    this.splices += 1;
    this.onLoop.fill(0);
    for (const stop of order) this.onLoop[stop] = 1;
    if (order[0] === target) return this;
    if (this.time <= this.depart) {
      this.arrive = arrival(this.night, this.spot, order[0], this.depart, this.origin);
      return this;
    }
    if (this.log) this.legs.push({ depart: this.depart, arrive: this.time, spot: this.spot, place: -1, dwell: 0 });
    this.depart = this.time;
    this.origin = -1;
    this.spot = here;
    this.arrive = arrival(this.night, here, order[0], this.time);
    if ("edge" in here) {
      const back = { edge: here.edge, from: here.to, to: here.from, along: this.night.city.edges[here.edge].length - here.along };
      const time = arrival(this.night, back, order[0], this.time);
      if (time < this.arrive) { this.arrive = time; this.spot = back; }
    }
    return this;
  }
}

/**
 * The loop after a splice, as the order of stops still to come.
 * `flip` reverses the run of stops from..to, which is a 2-opt move: two legs cut, two new ones laid.
 * @param {number[]} upcoming @param {Splice} splice
 */
export function spliced(upcoming, splice) {
  if (splice.kind === "insert") {
    const after = upcoming.indexOf(splice.after);
    if (after < 0 || upcoming.includes(splice.stop)) throw new RangeError("That address cannot go there");
    // Cutting the leg being ridden sends the courier to the new stop first.
    if (after === upcoming.length - 1) return [splice.stop, ...upcoming];
    return [...upcoming.slice(0, after + 1), splice.stop, ...upcoming.slice(after + 1)];
  }
  if (splice.kind === "drop") {
    if (!upcoming.includes(splice.stop) || upcoming.length <= MIN_STOPS) throw new RangeError("That stop cannot be dropped");
    return upcoming.filter((stop) => stop !== splice.stop);
  }
  const from = upcoming.indexOf(splice.from);
  const to = upcoming.indexOf(splice.to);
  if (from < 0 || to <= from) throw new RangeError("That run cannot be flipped");
  return [...upcoming.slice(0, from), ...upcoming.slice(from, to + 1).reverse(), ...upcoming.slice(to + 1)];
}

/** What a loop earns by midnight. @param {import("./night.js").Night} night @param {number[]} stops */
export const earnings = (night, stops, heardBy = Infinity) => (stops.length < MIN_STOPS ? 0 : new Shift(night, stops, { heardBy }).finish().earned);
