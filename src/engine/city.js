// A seeded city: a warped street grid split by a river, bridges, one diagonal avenue, parks,
// six districts and twelve addresses. The graph here is what the courier rides, and the same
// nodes and faces are what the renderer builds, so the picture cannot disagree with the routing.
import { between, createNoise, createRng, intBetween, shuffled } from "./rng.js";

export const WORLD = { width: 1200, height: 760 };
export const COLUMNS = 14;
export const ROWS = 9;
/** Extra rings of streets drawn past the playable area. Nobody rides there. */
export const APRON = 5;

export const ROAD = { avenue: 0, street: 1, alley: 2, spur: 3 };
export const ROAD_WIDTH = [23, 15, 10, 8];
/** Units a minute on a dry, empty road. */
export const ROAD_SPEED = [58, 46, 33, 28];

export const DISTRICTS = ["exchange", "docks", "oldtown", "terraces", "market", "hill"];

/** @type {{id: string, name: string, homes: string[], cargo: string}[]} */
export const PLACE_TYPES = [
  { id: "noodles", name: "Noodle bar", homes: ["market", "oldtown"], cargo: "Two boxes of noodles" },
  { id: "bakery", name: "Bakery", homes: ["terraces", "oldtown"], cargo: "A tray of rolls" },
  { id: "hospital", name: "Hospital", homes: ["hill"], cargo: "Blood samples" },
  { id: "cinema", name: "Cinema", homes: ["market", "oldtown"], cargo: "The last film reel" },
  { id: "records", name: "Record shop", homes: ["market", "terraces"], cargo: "A test pressing" },
  { id: "florist", name: "Florist", homes: ["terraces", "market"], cargo: "Funeral lilies" },
  { id: "hotel", name: "Hotel", homes: ["exchange"], cargo: "A guest's passport" },
  { id: "printer", name: "Print shop", homes: ["exchange", "hill"], cargo: "Wet proofs" },
  { id: "tailor", name: "Tailor", homes: ["oldtown"], cargo: "A pressed suit" },
  { id: "docks", name: "Fish dock", homes: ["docks"], cargo: "A crate of eels" },
  { id: "library", name: "Library", homes: ["hill", "oldtown"], cargo: "An overdue atlas" },
  { id: "pharmacy", name: "Pharmacy", homes: ["hill", "terraces"], cargo: "A sealed prescription" },
  { id: "radio", name: "Radio station", homes: ["exchange", "docks"], cargo: "Tonight's tape" },
  { id: "theatre", name: "Theatre", homes: ["oldtown", "exchange"], cargo: "A spare moustache" },
  { id: "garage", name: "Garage", homes: ["docks", "terraces"], cargo: "A fan belt" },
  { id: "bell", name: "Clockmaker", homes: ["oldtown", "hill"], cargo: "A ticking parcel" },
];
export const PLACE_COUNT = 12;

/** @typedef {{x: number, y: number}} Point */
/** @typedef {{id: number, x: number, y: number, play: boolean}} Node */
/** @typedef {{id: number, a: number, b: number, length: number, kind: number, bridge: number, play: boolean}} Edge */
/** Sides hold the kind of road along each edge, or -1 where two blocks touch. */
/** @typedef {{points: Point[], sides: number[], district: string, kind: "block" | "park" | "river", play: boolean, column: number, row: number}} Face */
/** @typedef {{id: number, node: number, type: typeof PLACE_TYPES[number], x: number, y: number, district: string}} Place */

const round = (value) => Math.round(value * 100) / 100;
export const distance = (a, b) => Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));

function spacedLines(rng, cells, total) {
  const gaps = Array.from({ length: cells }, () => between(rng, 0.78, 1.24));
  const sum = gaps.reduce((left, right) => left + right, 0);
  const lines = [0];
  for (const gap of gaps) lines.push(lines[lines.length - 1] + (gap * total) / sum);
  return lines;
}

/** @param {string} seed */
export function createCity(seed) {
  const rng = createRng(`${seed}#streets-v2`);
  const noise = createNoise(rng);

  // Grid lines, with the river's cell held to a fixed width.
  const riverColumn = intBetween(rng, 5, 9);
  const xs = spacedLines(rng, COLUMNS, WORLD.width);
  const ys = spacedLines(rng, ROWS, WORLD.height);
  const centre = (xs[riverColumn] + xs[riverColumn + 1]) / 2;
  xs[riverColumn] = centre - 36;
  xs[riverColumn + 1] = centre + 36;
  const lineX = (i) => (i < 0 ? i * 84 : i > COLUMNS ? WORLD.width + (i - COLUMNS) * 84 : xs[i]);
  const lineY = (j) => (j < 0 ? j * 84 : j > ROWS ? WORLD.height + (j - ROWS) * 84 : ys[j]);

  /** @type {Node[]} */
  const nodes = [];
  const nodeAt = new Map();
  for (let j = -APRON; j <= ROWS + APRON; j += 1) {
    for (let i = -APRON; i <= COLUMNS + APRON; i += 1) {
      const x = lineX(i);
      const y = lineY(j);
      const away = (x - centre) / 250;
      const bend = noise(3.3, y / 300) * 105 + noise(9.1, y / 130) * 26;
      nodeAt.set(`${i},${j}`, nodes.length);
      nodes.push({
        id: nodes.length,
        x: round(x + bend / (1 + away * away) + noise(x / 260, y / 260 + 7) * 20),
        y: round(y + noise(x / 280 + 13, y / 280) * 26),
        play: i >= 0 && i <= COLUMNS && j >= 0 && j <= ROWS,
      });
    }
  }
  const node = (i, j) => /** @type {number} */ (nodeAt.get(`${i},${j}`));

  // Three bridges, one in each third of the river.
  const bridgeRows = [intBetween(rng, 1, 3), intBetween(rng, 4, 6), intBetween(rng, 7, 9)];
  const avenueColumns = new Set([intBetween(rng, 1, 4), intBetween(rng, 10, 13)]);

  /** @type {Edge[]} */
  const edges = [];
  const edgeBetween = new Map();
  const quays = new Set();
  const degree = new Int16Array(nodes.length + PLACE_COUNT * 2);
  const link = (a, b, kind, bridge = -1) => {
    const edge = {
      id: edges.length, a, b, kind, bridge,
      length: round(distance(nodes[a], nodes[b])),
      play: nodes[a].play && nodes[b].play,
    };
    edges.push(edge);
    edgeBetween.set(a < b ? `${a}-${b}` : `${b}-${a}`, edge);
    degree[a] += 1;
    degree[b] += 1;
    return edge;
  };
  for (let j = -APRON; j <= ROWS + APRON; j += 1) {
    for (let i = -APRON; i <= COLUMNS + APRON; i += 1) {
      if (i < COLUMNS + APRON) {
        const bridge = bridgeRows.indexOf(j);
        if (i !== riverColumn) {
          const kind = bridge >= 0 ? ROAD.avenue : rng() < 0.14 ? ROAD.alley : ROAD.street;
          link(node(i, j), node(i + 1, j), kind);
        } else if (bridge >= 0) link(node(i, j), node(i + 1, j), ROAD.avenue, bridge);
      }
      if (j < ROWS + APRON) {
        const quay = i === riverColumn || i === riverColumn + 1;
        const kind = avenueColumns.has(i) ? ROAD.avenue : !quay && rng() < 0.14 ? ROAD.alley : ROAD.street;
        const edge = link(node(i, j), node(i, j + 1), kind);
        if (quay) quays.add(edge);
      }
    }
  }
  const find = (a, b) => edgeBetween.get(a < b ? `${a}-${b}` : `${b}-${a}`);
  const removed = new Set();
  const remove = (edge) => {
    removed.add(edge);
    edgeBetween.delete(edge.a < edge.b ? `${edge.a}-${edge.b}` : `${edge.b}-${edge.a}`);
    degree[edge.a] -= 1;
    degree[edge.b] -= 1;
  };

  // One diagonal avenue on the wider side of the river.
  const west = riverColumn > COLUMNS - riverColumn - 1;
  const span = 4;
  const firstColumn = west
    ? intBetween(rng, 0, Math.max(1, riverColumn - span))
    : intBetween(rng, riverColumn + 1, COLUMNS - span + 1);
  const firstRow = intBetween(rng, 1, ROWS - span);
  const falling = rng() < 0.5;
  const diagonals = new Map();
  for (let step = 0; step < span; step += 1) {
    const i = firstColumn + step;
    const j = falling ? firstRow + step : firstRow + span - 1 - step;
    diagonals.set(`${i},${j}`, falling);
    if (falling) link(node(i, j), node(i + 1, j + 1), ROAD.avenue);
    else link(node(i, j + 1), node(i + 1, j), ROAD.avenue);
  }

  // One two-by-two park and two squares.
  const parks = new Set();
  const clear = (i, j) => i >= 0 && i < COLUMNS && j >= 0 && j < ROWS
    && i !== riverColumn && !diagonals.has(`${i},${j}`) && !parks.has(`${i},${j}`);
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const i = intBetween(rng, 0, COLUMNS - 1);
    const j = intBetween(rng, 0, ROWS - 1);
    const cells = [[i, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]];
    const middle = node(i + 1, j + 1);
    const inner = [node(i + 1, j), node(i, j + 1), node(i + 2, j + 1), node(i + 1, j + 2)]
      .map((other) => find(middle, other));
    if (!cells.every(([ci, cj]) => clear(ci, cj)) || inner.some((edge) => !edge || edge.kind === ROAD.avenue)) continue;
    cells.forEach(([ci, cj]) => parks.add(`${ci},${cj}`));
    inner.forEach(remove);
    break;
  }
  for (let made = 0, attempt = 0; made < 2 && attempt < 60; attempt += 1) {
    const i = intBetween(rng, 0, COLUMNS);
    const j = intBetween(rng, 0, ROWS);
    if (!clear(i, j)) continue;
    parks.add(`${i},${j}`);
    made += 1;
  }

  // Drop some side streets so blocks vary, never leaving a dead end.
  for (const edge of shuffled(rng, edges)) {
    if (removed.has(edge) || edge.kind === ROAD.avenue || quays.has(edge) || rng() > 0.24) continue;
    if (degree[edge.a] < 4 || degree[edge.b] < 4) continue;
    remove(edge);
  }

  // Six districts: the exchange and the docks keep the river, the rest take the corners.
  const corners = shuffled(rng, ["oldtown", "terraces", "market", "hill"]);
  const northDocks = rng() < 0.5;
  const seeds = [
    { x: 0.17, y: 0.24, name: corners[0] }, { x: 0.17, y: 0.78, name: corners[1] },
    { x: 0.84, y: 0.24, name: corners[2] }, { x: 0.84, y: 0.78, name: corners[3] },
    { x: centre / WORLD.width, y: northDocks ? 0.12 : 0.88, name: "docks" },
    { x: centre / WORLD.width, y: northDocks ? 0.66 : 0.36, name: "exchange" },
  ].map((entry) => ({
    name: entry.name,
    x: entry.x * WORLD.width + between(rng, -50, 50),
    y: entry.y * WORLD.height + between(rng, -30, 30),
  }));
  const districtAt = (x, y) => {
    const point = { x: x + noise(x / 90, y / 90) * 34, y: y + noise(x / 90 + 5, y / 90) * 34 };
    let best = seeds[0];
    for (const entry of seeds) if (distance(entry, point) < distance(best, point)) best = entry;
    return best.name;
  };

  /** @type {Face[]} */
  const faces = [];
  const addFace = (ids, kind, i, j) => {
    const points = ids.map((id) => ({ x: nodes[id].x, y: nodes[id].y }));
    const x = points.reduce((sum, point) => sum + point.x, 0) / points.length;
    const y = points.reduce((sum, point) => sum + point.y, 0) / points.length;
    const play = i >= 0 && i < COLUMNS && j >= 0 && j < ROWS;
    const sides = ids.map((id, index) => find(id, ids[(index + 1) % ids.length])?.id ?? -1);
    faces.push({ points, sides, district: districtAt(x, y), kind, play, column: i, row: j });
  };
  for (let j = -APRON; j < ROWS + APRON; j += 1) {
    for (let i = -APRON; i < COLUMNS + APRON; i += 1) {
      const [a, b, c, d] = [node(i, j), node(i + 1, j), node(i + 1, j + 1), node(i, j + 1)];
      const key = `${i},${j}`;
      if (i === riverColumn) addFace([a, b, c, d], "river", i, j);
      else if (diagonals.has(key)) {
        if (diagonals.get(key)) { addFace([a, b, c], "block", i, j); addFace([a, c, d], "block", i, j); }
        else { addFace([a, b, d], "block", i, j); addFace([b, c, d], "block", i, j); }
      } else addFace([a, b, c, d], parks.has(key) ? "park" : "block", i, j);
    }
  }

  // Twelve addresses, spread out, each on a short forecourt off the middle of a street.
  const types = shuffled(rng, PLACE_TYPES).slice(0, PLACE_COUNT);
  /** @type {Place[]} */
  const places = [];
  const candidates = [];
  for (const face of faces) {
    if (!face.play || face.kind !== "block") continue;
    const middle = {
      x: face.points.reduce((sum, point) => sum + point.x, 0) / face.points.length,
      y: face.points.reduce((sum, point) => sum + point.y, 0) / face.points.length,
    };
    for (const side of face.sides) {
      const edge = edges[side];
      if (!edge || edge.bridge >= 0 || edge.length < 52) continue;
      const [a, b] = [nodes[edge.a], nodes[edge.b]];
      const door = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      let nx = -(b.y - a.y) / edge.length;
      let ny = (b.x - a.x) / edge.length;
      if ((middle.x - door.x) * nx + (middle.y - door.y) * ny < 0) { nx = -nx; ny = -ny; }
      const reach = ROAD_WIDTH[edge.kind] / 2 + 11;
      const spot = { x: round(door.x + nx * reach), y: round(door.y + ny * reach) };
      if (spot.x < 55 || spot.x > WORLD.width - 55 || spot.y < 60 || spot.y > WORLD.height - 45) continue;
      candidates.push({ edge, door, spot, district: face.district });
    }
  }
  const splitEdges = new Set();
  const firstDoor = nodes.length;
  for (const type of types) {
    let best = null;
    let bestValue = -Infinity;
    for (const candidate of candidates) {
      if (splitEdges.has(candidate.edge)) continue;
      let nearest = 1e9;
      for (const place of places) nearest = Math.min(nearest, distance(place, candidate.spot));
      const home = type.homes.indexOf(candidate.district);
      const value = Math.min(nearest, 250) + (nearest < 135 ? -600 : 0)
        + (home === 0 ? 110 : home > 0 ? 80 : 0) + rng() * 50;
      if (value > bestValue) { bestValue = value; best = candidate; }
    }
    if (!best) throw new Error("No room for an address");
    splitEdges.add(best.edge);
    const door = nodes.length;
    nodes.push({ id: door, x: round(best.door.x), y: round(best.door.y), play: true });
    const front = nodes.length;
    nodes.push({ id: front, x: best.spot.x, y: best.spot.y, play: true });
    const { a, b, kind } = best.edge;
    remove(best.edge);
    link(a, door, kind);
    link(door, b, kind);
    link(door, front, ROAD.spur);
    places.push({ id: places.length, node: front, type, x: best.spot.x, y: best.spot.y, district: best.district });
  }

  // Compact the edges and point every face at the survivors.
  const kept = edges.filter((edge) => !removed.has(edge));
  kept.forEach((edge, index) => { edge.id = index; });
  for (const face of faces) {
    face.sides = face.sides.map((side) => {
      const edge = edges[side];
      if (!edge) return -1;
      return removed.has(edge) && !splitEdges.has(edge) ? -1 : edge.kind;
    });
  }

  /** @type {{edge: number, to: number}[][]} */
  const adjacency = nodes.map(() => []);
  for (const edge of kept) {
    if (!edge.play) continue;
    adjacency[edge.a].push({ edge: edge.id, to: edge.b });
    adjacency[edge.b].push({ edge: edge.id, to: edge.a });
  }
  const streets = edges.filter((edge) => !removed.has(edge) || splitEdges.has(edge))
    .filter((edge) => edge.kind !== ROAD.spur && edge.a < firstDoor && edge.b < firstDoor)
    .map(({ a, b, kind, bridge }) => ({ a, b, kind, bridge }));
  assertConnected(nodes, adjacency);
  return {
    seed, nodes, edges: kept, streets, faces, places, adjacency, riverColumn, bridgeRows,
    districts: seeds, districtAt,
    bridges: kept.filter((edge) => edge.bridge >= 0).sort((a, b) => a.bridge - b.bridge),
  };
}
/** @typedef {ReturnType<typeof createCity>} City */

function assertConnected(nodes, adjacency) {
  const start = adjacency.findIndex((links) => links.length > 0);
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) for (const { to } of adjacency[/** @type {number} */ (queue.pop())]) if (!seen.has(to)) { seen.add(to); queue.push(to); }
  const riders = nodes.filter((entry) => adjacency[entry.id].length > 0).length;
  if (seen.size !== riders) throw new Error("The street graph fell apart");
}
