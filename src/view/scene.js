// The stage: owns the camera, the riders' motion, the tape and the pins, and asks the renderer for frames.
import { WORLD } from "../engine/city.js";
import { phaseAt } from "../engine/night.js";
import { applyCrop, blendCrops, blendShots, cropTo, groundAt, matrixFor, project } from "./camera.js";
import { distanceToSegment, offsetLine, soften } from "./geometry.js";
import { buildCityMesh } from "./mesh.js";
import { STYLE, buildRibbons } from "./ribbon.js";
import { createRenderer } from "./renderer.js";
import { createSketch } from "./sketch.js";

const LANE = 3.1;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const ease = (t) => t * t * t * (t * (6 * t - 15) + 10);

/** @param {HTMLCanvasElement} canvas @param {{reduced: boolean}} options */
export function createScene(canvas, { reduced }) {
  let renderer = null;
  try { renderer = createRenderer(canvas); } catch (error) { console.warn("3D view unavailable, drawing a flat map.", error); }
  let sketch = renderer ? null : createSketch(canvas);
  /** @type {import("../engine/night.js").Night} */
  let night;
  let legCache = new Map();
  /** Screen edges the desk and the report take up. `insets` glides towards `wanted`. */
  let insets = { top: 0, right: 0, bottom: 0, left: 0 };
  let wanted = insets;
  let gliding = false;
  let [width, height, ratio] = [1, 1, 1];
  let scale = 1;
  let matrix = new Float32Array(16);
  let eye = [0, 0, 1000];
  let clock = 0;
  let travel = [0, 0];
  let flight = 1;
  let flightSeconds = 1.6;
  let follow = 0;
  let wantFollow = false;
  let lamps = 1;
  let wantLamps = 1;
  let flash = 0;
  let tapeLength = 1e9;
  let drawn = 1e9;
  let tapeLines = [];
  /** @type {{mine: (import("./renderer.js").Rider & {hopSpeed: number}) | null, rival: (import("./renderer.js").Rider & {hopSpeed: number}) | null}} */
  const riders = { mine: null, rival: null };
  const trail = [];
  let slow = 0;
  /** Milliseconds each of the first three 3D frames took to finish. */
  const costs = [];
  let closeness = 1;

  function setNight(next) {
    const rebuilt = !night || night.city.seed !== next.city.seed || (night.index !== next.index && [night.index, next.index].some((index) => index > 2));
    night = next;
    legCache = new Map();
    trail.length = 0;
    riders.mine = riders.rival = null;
    if (rebuilt) (renderer ?? sketch)?.setCity(renderer ? buildCityMesh(night.city, night.index) : night);
  }

  /** The streets between two addresses, on the rider's side of the road. */
  function legLine(from, to, phase) {
    const key = `${phase}:${from}:${to}`;
    let line = legCache.get(key);
    if (!line) {
      const { nodes, edges, places } = night.city;
      const { next } = night.trees[phase][to];
      const target = places[to].node;
      const points = [];
      for (let at = places[from].node; ;) {
        points.push(nodes[at]);
        if (at === target || next[at] < 0) break;
        const edge = edges[next[at]];
        at = edge.a === at ? edge.b : edge.a;
      }
      line = soften(offsetLine(points, LANE), 2);
      legCache.set(key, line);
    }
    return line;
  }

  /** From an address to whatever corner is nearest the pointer. */
  function reachLine(from, spot) {
    const { nodes, edges, places, adjacency } = night.city;
    let best = -1;
    let near = Infinity;
    for (const node of nodes) {
      if (!adjacency[node.id].length) continue;
      const far = Math.hypot(node.x - spot.x, node.y - spot.y);
      if (far < near) { near = far; best = node.id; }
    }
    const { next } = night.trees[0][from];
    const points = [nodes[best]];
    for (let at = best; at !== places[from].node && next[at] >= 0;) {
      const edge = edges[next[at]];
      at = edge.a === at ? edge.b : edge.a;
      points.push(nodes[at]);
    }
    return soften(offsetLine(points.reverse(), LANE), 2);
  }

  const pairs = (stops) => stops.map((stop, index) => [stop, stops[(index + 1) % stops.length]]);
  /**
   * @param {{loop?: number[] | null, next?: number[] | null, open?: number[], reach?: {x: number, y: number} | null, rival?: number[] | null, quiet?: boolean, unroll?: boolean, minute?: number}} spec
   */
  function setTape({ loop = null, next = null, open = [], reach = null, rival = null, quiet = false, unroll = false, minute = 0 }) {
    const phase = phaseAt(night, minute);
    const lines = [];
    let travelled = 0;
    const lay = (points, style, wide) => {
      lines.push({ points, style, width: wide, from: style === STYLE.mine ? travelled : 0 });
      for (let index = 1; index < points.length; index += 1) travelled += Math.hypot(points[index].x - points[index - 1].x, points[index].y - points[index - 1].y);
    };
    if (rival) for (const [a, b] of pairs(rival)) lay(legLine(a, b, phase), STYLE.rival, 1.9);
    travelled = 0;
    if (loop && next) {
      const key = ([a, b]) => (a < b ? `${a}-${b}` : `${b}-${a}`);
      const before = new Set(pairs(loop).map(key));
      const after = new Set(pairs(next).map(key));
      // The same streets the other way round: every leg is news.
      const turned = before.size === after.size && [...after].every((leg) => before.has(leg));
      for (const pair of pairs(loop)) if (!after.has(key(pair))) lay(legLine(pair[0], pair[1], phase), STYLE.cut, 2);
      for (const pair of pairs(next)) lay(legLine(pair[0], pair[1], phase), before.has(key(pair)) && !turned ? STYLE.quiet : STYLE.fresh, before.has(key(pair)) && !turned ? 2.4 : 3.2);
    } else if (loop) for (const [a, b] of pairs(loop)) lay(legLine(a, b, phase), quiet ? STYLE.quiet : STYLE.mine, 2.6);
    for (let index = 0; index + 1 < open.length; index += 1) lay(legLine(open[index], open[index + 1], phase), STYLE.mine, 2.6);
    if (open.length && reach) lay(reachLine(open[open.length - 1], reach), STYLE.fresh, 2.2);
    tapeLines = lines;
    const ribbon = buildRibbons(lines);
    tapeLength = ribbon.length;
    if (unroll && !reduced) drawn = 0; else drawn = 1e9;
    renderer?.setTape(ribbon);
  }

  /** @param {import("../engine/shift.js").AtNode | import("../engine/shift.js").OnEdge} spot */
  function groundSpot(spot) {
    const { nodes, edges } = night.city;
    if ("node" in spot) return { x: nodes[spot.node].x, y: nodes[spot.node].y, dx: 0, dy: 0 };
    const a = nodes[spot.from];
    const b = nodes[spot.to];
    const { length } = edges[spot.edge];
    const dx = (b.x - a.x) / length;
    const dy = (b.y - a.y) / length;
    return { x: a.x + dx * spot.along - dy * LANE, y: a.y + dy * spot.along + dx * LANE, dx, dy };
  }

  /** Glide a rider towards its simulated spot; lean comes from how fast it is turning. */
  function moveRider(name, spot, seconds, bag, jump) {
    if (!spot) { riders[name] = null; if (name === "mine") trail.length = 0; return; }
    const to = groundSpot(spot);
    let rider = riders[name];
    if (!rider || jump) {
      rider = riders[name] = { x: to.x, y: to.y, dx: to.dx || 1, dy: to.dy, pedal: 0, lean: 0, bag, hop: 0, hopSpeed: 0, size: 1.35 };
      if (name === "mine") trail.length = 0;
    }
    const pull = 1 - Math.exp(-seconds * 16);
    const moved = { x: (to.x - rider.x) * pull, y: (to.y - rider.y) * pull };
    rider.x += moved.x;
    rider.y += moved.y;
    if (to.dx || to.dy) {
      const turn = 1 - Math.exp(-seconds * 11);
      const cross = rider.dx * to.dy - rider.dy * to.dx;
      let dx = rider.dx + (to.dx - rider.dx) * turn;
      let dy = rider.dy + (to.dy - rider.dy) * turn;
      if (Math.hypot(dx, dy) < 0.1) { dx = -rider.dy; dy = rider.dx; }
      const length = Math.hypot(dx, dy);
      rider.dx = dx / length;
      rider.dy = dy / length;
      rider.lean += (clamp(cross, -1, 1) * -0.6 - rider.lean) * turn;
    } else rider.lean *= 0.9;
    rider.pedal += Math.hypot(moved.x, moved.y) * 0.32;
    rider.bag += (bag - rider.bag) * Math.min(1, seconds * 8);
    rider.hopSpeed -= seconds * 90;
    rider.hop = Math.max(0, rider.hop + rider.hopSpeed * seconds);
    if (rider.hop === 0) rider.hopSpeed = Math.max(0, rider.hopSpeed);
    if (name === "mine") {
      const last = trail[trail.length - 1];
      if (!last || Math.hypot(last.x - rider.x, last.y - rider.y) > 3) trail.push({ x: rider.x, y: rider.y });
      if (trail.length > 26) trail.shift();
    }
  }

  function shots() {
    // Decided by the window, not by the space left over, so the city never turns between modes.
    const portrait = width <= 760 && height > width;
    const model = { x: WORLD.width / 2, y: WORLD.height / 2, z: 0, reach: 2500, pitch: portrait ? 1.05 : 0.97, yaw: portrait ? -Math.PI / 2 : 0, lens: 0.32 };
    const { mine } = riders;
    const heading = mine ? Math.atan2(mine.dy, mine.dx) + Math.PI / 2 : 0;
    const base = model.yaw;
    const close = mine
      ? { x: mine.x + mine.dx * (portrait ? 9 : 26), y: mine.y + mine.dy * (portrait ? 9 : 26), z: 7, reach: 125, pitch: 0.42, yaw: base + Math.atan2(Math.sin(heading - base), Math.cos(heading - base)), lens: 0.8 }
      : { ...model, reach: 900, pitch: 0.6 };
    return { model, close, portrait };
  }
  let smoothYaw = null;

  function aim(seconds) {
    const pull = reduced ? 1 : 1 - Math.exp(-seconds * 9);
    gliding = false;
    for (const side of /** @type {const} */ (["top", "right", "bottom", "left"])) {
      const gap = wanted[side] - insets[side];
      if (Math.abs(gap) < 0.5) insets[side] = wanted[side];
      else { insets[side] += gap * pull; gliding = true; }
    }
    const { model, close } = shots();
    const aspect = width / height;
    const flat = matrixFor(model, aspect);
    const frame = {
      left: -1 + (2 * insets.left) / width, right: 1 - (2 * insets.right) / width,
      bottom: -1 + (2 * insets.bottom) / height, top: 1 - (2 * insets.top) / height,
    };
    const corners = [[10, 10, 26], [WORLD.width - 10, 10, 26], [WORLD.width - 10, WORLD.height - 20, 0], [10, WORLD.height - 20, 0]];
    const crop = cropTo(flat.matrix, corners, frame);
    flight = Math.min(1, flight + seconds / flightSeconds);
    follow += ((wantFollow ? 1 : 0) - follow) * (1 - Math.exp(-seconds * 3.2));
    if (Math.abs(follow - (wantFollow ? 1 : 0)) < 0.002) follow = wantFollow ? 1 : 0;
    const near = Math.max(follow, 1 - ease(flight));
    if (smoothYaw === null || near < 0.01) smoothYaw = close.yaw;
    smoothYaw += Math.atan2(Math.sin(close.yaw - smoothYaw), Math.cos(close.yaw - smoothYaw)) * (1 - Math.exp(-seconds * 2.4));
    const shot = near > 0.001 ? blendShots(model, { ...close, yaw: smoothYaw }, near) : model;
    const lift = (insets.bottom - insets.top) / height;
    const lens = matrixFor(shot, aspect);
    matrix = applyCrop(lens.matrix, blendCrops(crop, { zoom: 1, x: 0, y: lift }, near));
    eye = lens.eye;
    return near;
  }

  function frame(seconds, { density = 0.5, shut = 0, wet = 0.3, rain = 0, awake = 1, paused = false } = {}) {
    const live = reduced ? 0 : 1;
    const flow = paused ? 0 : 1 - slow * 0.8;
    clock += seconds * live * (0.35 + 0.65 * flow);
    travel = [travel[0] + seconds * flow * live, travel[1] + seconds * flow * live * (density > 0.8 ? 0.4 : 1)];
    lamps += (wantLamps - lamps) * (1 - Math.exp(-seconds * 3));
    flash *= Math.exp(-seconds * 5);
    drawn = drawn >= tapeLength ? 1e9 : drawn + seconds * Math.max(1400, tapeLength / 1.1);
    const near = aim(seconds);
    closeness = near;
    if (renderer) {
      renderer.setTrail(buildRibbons([{ points: trail.map((point, index) => ({ ...point, fade: (index / trail.length) ** 1.6 })), style: STYLE.trail, width: 1.9 }]));
      const centre = groundAt(matrix, 0, 0);
      const focusY = (insets.bottom + (height - insets.bottom - insets.top) / 2) / height;
      const began = performance.now();
      renderer.draw({
        matrix, eye, time: clock, lamps, wet, rain: reduced ? 0 : rain, density, travel, shut, awake,
        rider: riders.mine, rival: riders.rival, drawn,
        area: near > 0.3 && riders.mine ? [riders.mine.x, riders.mine.y, 420, 420] : [centre.x, centre.y, 1700, 1300],
        focus: [focusY, near > 0.4 ? 0.6 : (height - insets.bottom - insets.top) / height / 2],
        tilt: 0.85, near, flash, grain: reduced ? 0 : 1,
      });
      // Draw calls only queue. A CPU renderer takes twenty frames at full speed, then freezes the page
      // for half a minute while it catches up. Reading a pixel back waits for the frame to be finished.
      if (costs.length < 3) {
        const { gl } = renderer;
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
        costs.push(performance.now() - began);
      }
    } else sketch?.draw({ matrix, tapeLines, riders, lamps });
  }

  const toScreen = (x, y, z = 0) => {
    const point = project(matrix, x, y, z);
    return { x: ((point.x + 1) / 2) * width, y: ((1 - point.y) / 2) * height, w: point.w };
  };
  const toGround = (x, y) => groundAt(matrix, (x / width) * 2 - 1, 1 - (y / height) * 2);

  /** The leg of a loop under a screen point, as an index into the loop, or -1. */
  function legAt(loop, x, y, reach = 24, minute = 0) {
    const phase = phaseAt(night, minute);
    let best = -1;
    let near = reach;
    pairs(loop).forEach(([a, b], index) => {
      const line = legLine(a, b, phase).map((point) => toScreen(point.x, point.y, 1));
      for (let at = 1; at < line.length; at += 1) {
        const far = distanceToSegment({ x, y }, line[at - 1], line[at]);
        if (far < near) { near = far; best = index; }
      }
    });
    return best;
  }

  return {
    get three() { return Boolean(renderer); },
    /** The quickest of the first three 3D frames, in milliseconds. */
    get cost() { return costs.length === 3 ? Math.min(...costs) : 0; },
    /** Swap the 3D model for the flat map. A canvas keeps its first kind of context, so it is replaced. */
    flatten() {
      if (!renderer) return;
      renderer.gl.getExtension("WEBGL_lose_context")?.loseContext();
      renderer = null;
      const fresh = /** @type {HTMLCanvasElement} */ (canvas.cloneNode());
      canvas.replaceWith(fresh);
      sketch = createSketch(fresh);
      sketch.setCity(night);
    },
    setNight, setTape, frame, toScreen, toGround, legAt, moveRider,
    resize(nextWidth, nextHeight, nextInsets) {
      if (width !== nextWidth || height !== nextHeight) insets = { ...nextInsets };
      width = nextWidth; height = nextHeight; wanted = nextInsets;
      ratio = Math.min(window.devicePixelRatio || 1, 2);
      // Four samples a pixel at 2x is plenty of picture; cap the work on very large windows.
      const budget = Math.min(1, Math.sqrt(3.4e6 / (width * height * ratio * ratio)));
      (renderer ?? sketch)?.resize(Math.round(width * ratio * budget * scale), Math.round(height * ratio * budget * scale));
    },
    /** Lower or restore the internal resolution. */
    setScale(next) { scale = next; },
    /** 1 beside the courier, 0 at the model view. */
    get closeness() { return closeness; },
    get settled() { return closeness === 0 && !gliding; },
    get scale() { return scale; },
    fly(seconds = 1.6) { if (!reduced) { flight = 0; flightSeconds = seconds; smoothYaw = null; } },
    set follow(on) { wantFollow = on; },
    get follow() { return wantFollow; },
    set lights(level) { wantLamps = level; if (reduced) lamps = level; },
    set slowdown(level) { slow = level; },
    hop() { const { mine } = riders; if (mine && !reduced) mine.hopSpeed = 26; },
    spark() { if (!reduced) flash = 0.35; },
    rider: (name) => riders[name],
  };
}
/** @typedef {ReturnType<typeof createScene>} Scene */
