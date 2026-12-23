// Turns the routed city into a physical model: kerbed blocks, extruded buildings, banks, bridges,
// trees, lamps and lanes of traffic. Pure CPU work, about a tenth of a second.
import { APRON, COLUMNS, ROAD, ROAD_WIDTH, ROWS, WORLD } from "../engine/city.js";
import { MARKET_RADIUS, marketCentre } from "../engine/night.js";
import { between, createRng } from "../engine/rng.js";
import { area2, areaOf, centroid, contains, cut, distanceToSegment, inset } from "./geometry.js";

export const MAT = { asphalt: 0, pavement: 1, grass: 2, water: 3, wall: 4, roof: 5, paint: 6, glow: 7, stone: 8, leaf: 9 };
/** Floats per vertex: position 3, normal 3, uv 2, material/seed/lit/extra 4, colour 3. */
export const STRIDE = 15;
export const BOUNDS = { x: -430, y: -430, width: WORLD.width + 860, height: WORLD.height + 860 };

// Lamp and wall colours give each district its own night. Linear light.
export const DISTRICT_LOOK = {
  oldtown: { lamp: [1, 0.5, 0.13], walls: [[0.42, 0.27, 0.19], [0.48, 0.36, 0.24], [0.36, 0.2, 0.15]], roof: [0.2, 0.105, 0.08], lot: 210, height: [11, 19], lit: 0.34, hip: 6, gap: 1.1 },
  terraces: { lamp: [1, 0.62, 0.26], walls: [[0.34, 0.24, 0.2], [0.42, 0.36, 0.31], [0.3, 0.27, 0.26]], roof: [0.13, 0.13, 0.15], lot: 130, height: [8, 12], lit: 0.4, hip: 4, gap: 0.9 },
  market: { lamp: [1, 0.3, 0.16], walls: [[0.42, 0.24, 0.2], [0.36, 0.3, 0.26], [0.46, 0.33, 0.2]], roof: [0.17, 0.12, 0.12], lot: 240, height: [9, 20], lit: 0.52, hip: 0, gap: 1 },
  exchange: { lamp: [0.86, 0.9, 1], walls: [[0.2, 0.24, 0.29], [0.27, 0.3, 0.34], [0.16, 0.18, 0.22]], roof: [0.1, 0.12, 0.15], lot: 620, height: [26, 62], lit: 0.42, hip: 0, gap: 2.6 },
  docks: { lamp: [0.42, 1, 0.68], walls: [[0.23, 0.28, 0.27], [0.32, 0.26, 0.22], [0.26, 0.3, 0.32]], roof: [0.13, 0.16, 0.17], lot: 900, height: [8, 13], lit: 0.1, hip: 3, gap: 3 },
  hill: { lamp: [1, 0.86, 0.66], walls: [[0.42, 0.4, 0.36], [0.35, 0.33, 0.31], [0.46, 0.42, 0.35]], roof: [0.15, 0.16, 0.18], lot: 560, height: [13, 26], lit: 0.3, hip: 0, gap: 4 },
};

class Builder {
  constructor() { this.data = new Float32Array(1 << 20); this.size = 0; }
  vertex(x, y, z, nx, ny, nz, u, v, mat, seed, lit, extra, color) {
    if (this.size + STRIDE > this.data.length) {
      const larger = new Float32Array(this.data.length * 2);
      larger.set(this.data);
      this.data = larger;
    }
    const { data } = this;
    let at = this.size;
    data[at++] = x; data[at++] = y; data[at++] = z; data[at++] = nx; data[at++] = ny; data[at++] = nz;
    data[at++] = u; data[at++] = v; data[at++] = mat; data[at++] = seed; data[at++] = lit; data[at++] = extra;
    data[at++] = color[0]; data[at++] = color[1]; data[at++] = color[2];
    this.size = at;
  }
  /** Flat polygon with a rim-to-centre coordinate, optionally raised to a hipped roof. */
  cap(points, z, mat, color, { seed = 0, lit = 0, apex = 0 } = {}) {
    const middle = centroid(points);
    for (let index = 0; index < points.length; index += 1) {
      const a = points[index];
      const b = points[(index + 1) % points.length];
      let normal = [0, 0, 1];
      if (apex) {
        const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        let nx = (b.y - a.y) / length;
        let ny = -(b.x - a.x) / length;
        const run = (a.x - middle.x) * nx + (a.y - middle.y) * ny;
        if (run < 0) { nx = -nx; ny = -ny; }
        const slope = apex / Math.max(1, Math.abs(run));
        const size = Math.hypot(1, slope);
        normal = [(nx * slope) / size, (ny * slope) / size, 1 / size];
      }
      this.vertex(a.x, a.y, z, ...normal, 0, 0, mat, seed, lit, 0, color);
      this.vertex(b.x, b.y, z, ...normal, 0, 1, mat, seed, lit, 0, color);
      this.vertex(middle.x, middle.y, z + apex, ...normal, 1, 0.5, mat, seed, lit, 0, color);
    }
  }
  /** Vertical faces around a polygon. */
  skirt(points, low, high, mat, color, { seed = 0, lit = 0, extra = 0, inward = false } = {}) {
    const turn = (Math.sign(area2(points)) || 1) * (inward ? -1 : 1);
    for (let index = 0; index < points.length; index += 1) {
      this.wall(points[index], points[(index + 1) % points.length], low, high, mat, color, seed + index * 0.137, lit, extra, turn);
    }
  }
  wall(a, b, low, high, mat, color, seed, lit, extra, turn = 1) {
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < 0.05) return;
    const nx = ((b.y - a.y) / length) * turn;
    const ny = (-(b.x - a.x) / length) * turn;
    const corner = (point, z, u) => this.vertex(point.x, point.y, z, nx, ny, 0, u, z - Math.max(0, low), mat, seed, lit, extra, color);
    corner(a, low, 0); corner(b, low, length); corner(b, high, length);
    corner(a, low, 0); corner(b, high, length); corner(a, high, 0);
  }
  quad(a, b, c, d, z, mat, color, lit = 0) {
    for (const [point, u, v] of [[a, 0, 0], [b, 1, 0], [c, 1, 1], [a, 0, 0], [c, 1, 1], [d, 0, 1]]) {
      this.vertex(point.x, point.y, z, 0, 0, 1, u, v, mat, 0, lit, 0, color);
    }
  }
  box(points, low, high, mat, roofMat, color, roofColor, options) {
    this.skirt(points, low, high, mat, color, options);
    this.cap(points, high, roofMat, roofColor, options);
  }
  done() { return this.data.subarray(0, this.size); }
}

function splitLots(rng, block, target, lots = []) {
  const area = areaOf(block);
  if (area < 26) return lots;
  if (area < target * between(rng, 0.75, 1.7)) { lots.push(block); return lots; }
  let longest = 0;
  let along = { x: 1, y: 0 };
  for (let index = 0; index < block.length; index += 1) {
    const a = block[index];
    const b = block[(index + 1) % block.length];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length > longest) { longest = length; along = { x: (b.x - a.x) / length, y: (b.y - a.y) / length }; }
  }
  const across = { x: -along.y, y: along.x };
  const spread = (axis) => {
    const values = block.map((point) => point.x * axis.x + point.y * axis.y);
    return [Math.min(...values), Math.max(...values)];
  };
  const [alongLow, alongHigh] = spread(along);
  const [acrossLow, acrossHigh] = spread(across);
  const splitAlong = alongHigh - alongLow >= acrossHigh - acrossLow;
  const axis = splitAlong ? along : across;
  const [low, high] = splitAlong ? [alongLow, alongHigh] : [acrossLow, acrossHigh];
  const at = low + (high - low) * between(rng, 0.38, 0.62);
  const [left, right] = cut(block, { x: axis.x * at, y: axis.y * at }, { x: -axis.y, y: axis.x });
  if (left.length < 3 || right.length < 3) { lots.push(block); return lots; }
  splitLots(rng, left, target, lots);
  return splitLots(rng, right, target, lots);
}

function tree(builder, rng, x, y, ground, size) {
  const color = [0.03 + rng() * 0.03, 0.07 + rng() * 0.05, 0.035];
  const rings = [[0.35, 0.55], [0.72, 1], [1.25, 0.72]];
  const turn = rng() * 6;
  const sides = 6;
  /** @param {number[]} layer */
  const ring = ([height, radius]) => Array.from({ length: sides }, (_, index) => {
    const angle = turn + (index / sides) * Math.PI * 2;
    return { x: x + Math.cos(angle) * radius * size, y: y + Math.sin(angle) * radius * size, z: ground + height * size };
  });
  const layers = rings.map(ring);
  const face = (a, b, c) => {
    const nx = (a.x + b.x + c.x) / 3 - x;
    const ny = (a.y + b.y + c.y) / 3 - y;
    const nz = (a.z + b.z + c.z) / 3 - ground - size * 0.8;
    const length = Math.hypot(nx, ny, nz) || 1;
    for (const point of [a, b, c]) builder.vertex(point.x, point.y, point.z, nx / length, ny / length, nz / length, 0, 0, MAT.leaf, 0, 0, 0, color);
  };
  const top = { x, y, z: ground + size * 1.7 };
  for (let index = 0; index < sides; index += 1) {
    const next = (index + 1) % sides;
    for (let layer = 0; layer < 2; layer += 1) {
      face(layers[layer][index], layers[layer][next], layers[layer + 1][next]);
      face(layers[layer][index], layers[layer + 1][next], layers[layer + 1][index]);
    }
    face(layers[2][index], layers[2][next], top);
  }
}

/** @param {import("../engine/city.js").City} city @param {number} nightIndex */
export function buildCityMesh(city, nightIndex) {
  const rng = createRng(`${city.seed}#model`);
  const builder = new Builder();
  const { nodes } = city;
  const market = marketCentre(city);
  const marketOpen = nightIndex === 3;
  /** x, y, z, size, r, g, b, blink */
  const lights = [];
  /** @type {{x: number, y: number, color: number[], reach: number, power: number}[]} */
  const pools = [];
  const asphalt = [0.115, 0.112, 0.112];
  const stone = [0.2, 0.19, 0.18];

  for (const face of city.faces) {
    const look = DISTRICT_LOOK[face.district];
    const widths = face.sides.map((side) => (side < 0 ? 0 : ROAD_WIDTH[side] / 2));
    const block = inset(face.points, widths);
    if (!block) { builder.cap(face.points, 0, MAT.asphalt, asphalt); continue; }
    // Road surface: the ring between the street centrelines and the kerb.
    face.points.forEach((point, index) => {
      const next = (index + 1) % face.points.length;
      if (widths[index] || widths[(index + face.points.length - 1) % face.points.length] || widths[next]) {
        builder.quad(point, face.points[next], block[next], block[index], 0, MAT.asphalt, asphalt);
      }
    });
    if (face.kind === "river") {
      builder.cap(block, -9, MAT.water, [0.012, 0.02, 0.026]);
      block.forEach((point, index) => {
        if (face.sides[index] < 0) return;
        builder.wall(point, block[(index + 1) % block.length], -9, 1.6, MAT.stone, stone, 0, 0, 0, -(Math.sign(area2(block)) || 1));
      });
      continue;
    }
    const kerb = 0.7;
    if (face.kind === "park") {
      builder.skirt(block, 0, kerb, MAT.pavement, [0.16, 0.15, 0.14]);
      builder.cap(block, kerb, MAT.pavement, [0.15, 0.14, 0.13]);
      const lawn = inset(block, face.sides.map((side) => (side < 0 ? 0 : 4)));
      if (!lawn) continue;
      builder.cap(lawn, kerb + 0.1, MAT.grass, [0.035, 0.06, 0.03]);
      const middle = centroid(lawn);
      const count = Math.round(areaOf(lawn) / 105);
      for (let index = 0; index < count; index += 1) {
        const corner = lawn[Math.floor(rng() * lawn.length)];
        const reach = Math.sqrt(rng()) * 0.94;
        const other = lawn[Math.floor(rng() * lawn.length)];
        const t = rng();
        const x = middle.x + ((corner.x + (other.x - corner.x) * t) - middle.x) * reach;
        const y = middle.y + ((corner.y + (other.y - corner.y) * t) - middle.y) * reach;
        tree(builder, rng, x, y, kerb, between(rng, 3.4, 6));
      }
      pools.push({ x: middle.x, y: middle.y, color: [1, 0.8, 0.5], reach: 24, power: 0.45 });
      lights.push(middle.x, middle.y, 6, 5, 1, 0.8, 0.5, 0);
      continue;
    }
    const shade = 0.9 + rng() * 0.25;
    builder.skirt(block, 0, kerb, MAT.pavement, [0.2, 0.19, 0.18]);
    builder.cap(block, kerb, MAT.pavement, [0.23 * shade, 0.215 * shade, 0.2 * shade]);
    const plot = inset(block, face.sides.map((side) => (side < 0 ? 0.6 : side === ROAD.alley ? 1.6 : 3.4)));
    if (!plot || areaOf(plot) < 40) continue;
    const target = face.play ? look.lot : look.lot * 2.2;
    for (const lot of splitLots(rng, plot, target)) {
      const footprint = inset(lot, look.gap / 2);
      if (!footprint || areaOf(footprint) < 14) continue;
      const middle = centroid(footprint);
      const crowded = city.places.some((place) => Math.hypot(place.x - middle.x, place.y - middle.y) < 90
        && (contains(footprint, place) || footprint.some((point, index) => distanceToSegment(place, point, footprint[(index + 1) % footprint.length]) < 11)));
      if (crowded) {
        // Keep the building behind a forecourt where there is room for one.
        continue;
      }
      if (look.gap > 3 && rng() < 0.16) { tree(builder, rng, middle.x, middle.y, kerb, between(rng, 4, 6)); continue; }
      const [low, high] = look.height;
      let height = between(rng, low, high);
      if (face.district === "exchange" && rng() < 0.2) height *= 1.45;
      const nearDoor = city.places.some((place) => Math.hypot(place.x - middle.x, place.y - middle.y) < 62);
      if (nearDoor) height = Math.min(height, 15);
      const seed = rng() * 97;
      const color = look.walls[Math.floor(rng() * look.walls.length)].map((part) => part * between(rng, 0.8, 1.2));
      const roof = look.roof.map((part) => part * between(rng, 0.75, 1.35));
      const lit = look.lit * between(rng, 0.35, 1.5);
      const shop = face.district === "market" || (face.district === "oldtown" && rng() < 0.4) || (face.district === "exchange" && rng() < 0.6) ? 1 : 0;
      const top = kerb + height;
      builder.skirt(footprint, kerb, top, MAT.wall, color, { seed, lit, extra: shop });
      const hip = look.hip && rng() < 0.85 ? look.hip * between(rng, 0.7, 1.2) : 0;
      if (hip) { builder.cap(footprint, top, MAT.roof, roof, { seed, apex: hip }); continue; }
      const parapet = inset(footprint, 0.9);
      if (parapet && areaOf(parapet) > 20) {
        builder.cap(footprint, top, MAT.roof, roof.map((part) => part * 1.7), { seed });
        builder.cap(parapet, top + 0.05, MAT.roof, roof, { seed, lit: 1 });
      } else builder.cap(footprint, top, MAT.roof, roof, { seed });
      const step = areaOf(footprint) > 260 ? inset(footprint, between(rng, 4, 7)) : null;
      if (step && areaOf(step) > 60) {
        const rise = height > 30 ? between(rng, 8, 20) : between(rng, 2.5, 5);
        builder.box(step, top, top + rise, MAT.wall, MAT.roof, color, roof, { seed: seed + 3, lit: height > 30 ? lit : 0 });
        if (height > 44) lights.push(middle.x, middle.y, top + rise + 3, 5, 1, 0.12, 0.06, 1);
      } else if (areaOf(footprint) > 90) {
        for (let unit = 0; unit < 2; unit += 1) {
          const t = between(rng, 0.2, 0.7);
          const corner = footprint[Math.floor(rng() * footprint.length)];
          const x = middle.x + (corner.x - middle.x) * t;
          const y = middle.y + (corner.y - middle.y) * t;
          const size = between(rng, 0.9, 1.9);
          const unitBox = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([dx, dy]) => ({ x: x + dx * size, y: y + dy * size }));
          builder.box(unitBox, top, top + size * 1.3, MAT.stone, MAT.stone, [0.16, 0.17, 0.18], [0.2, 0.2, 0.21], {});
        }
      }
    }
  }

  // Streets: paint, lamps, bridges, stalls.
  for (const street of city.streets) {
    const a = nodes[street.a];
    const b = nodes[street.b];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const dx = (b.x - a.x) / length;
    const dy = (b.y - a.y) / length;
    const width = ROAD_WIDTH[street.kind];
    const at = (along, across) => ({ x: a.x + dx * along - dy * across, y: a.y + dy * along + dx * across });
    if (street.bridge >= 0) {
      const half = width / 2;
      const deck = [at(0, -half), at(length, -half), at(length, half), at(0, half)];
      builder.box(deck, -2.4, 0.05, MAT.stone, MAT.asphalt, stone, asphalt, {});
      for (const side of [-1, 1]) {
        const rail = [at(6, side * half), at(length - 6, side * half), at(length - 6, side * (half - 1.1)), at(6, side * (half - 1.1))];
        builder.box(rail, -2.4, 2.4, MAT.stone, MAT.stone, stone, [0.34, 0.32, 0.29], {});
        for (let along = 9; along < length - 6; along += 9) {
          const spot = at(along, side * (half - 0.5));
          lights.push(spot.x, spot.y, 5.5, 4.2, 1, 0.9, 0.72, 0);
          pools.push({ x: spot.x, y: spot.y, color: [1, 0.88, 0.68], reach: 15, power: 0.4 });
        }
      }
      for (const along of [length * 0.36, length * 0.64]) {
        const pier = [at(along - 3, -half - 1), at(along + 3, -half - 1), at(along + 3, half + 1), at(along - 3, half + 1)];
        builder.skirt(pier, -9, -2.4, MAT.stone, stone, {});
      }
    }
    if (street.kind === ROAD.avenue) {
      const step = 12;
      for (let along = 14; along + 5 < length - 12; along += step) {
        builder.quad(at(along, -0.35), at(along + 5, -0.35), at(along + 5, 0.35), at(along, 0.35), 0.12, MAT.paint, [0.55, 0.53, 0.48]);
      }
      if (street.bridge < 0 && length > 50) {
        for (const end of [15, length - 19]) {
          for (let across = -width / 2 + 1.6; across < width / 2 - 1.5; across += 2.7) {
            builder.quad(at(end, across), at(end + 4.4, across), at(end + 4.4, across + 1.3), at(end, across + 1.3), 0.12, MAT.paint, [0.5, 0.49, 0.46]);
          }
        }
      }
    }
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const look = DISTRICT_LOOK[city.districtAt(mx, my)];
    const gap = street.kind === ROAD.avenue ? 21 : 27;
    let side = rng() < 0.5 ? 1 : -1;
    for (let along = gap * 0.6; along < length; along += gap) {
      const spot = at(along, side * (width / 2 + 0.6));
      side = -side;
      const power = (street.kind === ROAD.avenue ? 1 : street.kind === ROAD.alley ? 0.4 : 0.66) * between(rng, 0.8, 1.15);
      const white = street.kind === ROAD.avenue ? [1, 0.72, 0.4] : look.lamp;
      const color = look.lamp.map((part, index) => part * 0.6 + white[index] * 0.4);
      if (street.kind !== ROAD.alley) lights.push(spot.x, spot.y, 6.5, 3.6, ...color, 0);
      pools.push({ x: spot.x, y: spot.y, color, reach: street.kind === ROAD.avenue ? 34 : 27, power });
      if (street.kind === ROAD.avenue && street.bridge < 0 && rng() < 0.42) {
        const plant = at(along + 8, side * (width / 2 + 1.4));
        tree(builder, rng, plant.x, plant.y, 0.7, between(rng, 2.4, 3.6));
      }
    }
    // Paper lanterns and stalls when the night market is open.
    const near = Math.hypot(mx - market.x, my - market.y);
    if (marketOpen && street.bridge < 0 && near < MARKET_RADIUS) {
      for (let along = 7; along < length - 4; along += 7) {
        const across = Math.sin(along * 1.7) * width * 0.4;
        const spot = at(along, across);
        const warm = rng() < 0.65;
        lights.push(spot.x, spot.y, 9 + rng() * 2, 5.4, 1, warm ? 0.22 : 0.62, warm ? 0.09 : 0.2, 0);
        if (rng() < 0.5) pools.push({ x: spot.x, y: spot.y, color: [1, 0.33, 0.13], reach: 20, power: 0.55 });
        if (rng() < 0.62) {
          const edgeSide = rng() < 0.5 ? 1 : -1;
          const from = edgeSide * (width / 2 - 3.4);
          const to = edgeSide * (width / 2 - 0.2);
          const stall = [at(along - 2.2, from), at(along + 2.2, from), at(along + 2.2, to), at(along - 2.2, to)];
          const cloth = [[0.62, 0.1, 0.07], [0.6, 0.45, 0.16], [0.12, 0.3, 0.32], [0.5, 0.48, 0.42]][Math.floor(rng() * 4)];
          builder.skirt(stall, 0, 2.8, MAT.glow, [1, 0.55, 0.2], { lit: 0.55 });
          builder.cap(stall, 2.8, MAT.leaf, cloth, { apex: 1 });
        }
      }
    }
  }

  // Forecourts: a lit apron joined to its street, so an address reads as a door and not a dot.
  for (const place of city.places) {
    const door = nodes[city.adjacency[place.node][0].to];
    const dx = place.x - door.x;
    const dy = place.y - door.y;
    const length = Math.hypot(dx, dy);
    const ux = dx / length;
    const uy = dy / length;
    const lane = [[-4.5, 1], [4.5, 1], [4.5, length], [-4.5, length]].map(([across, along]) => ({ x: door.x + ux * along - uy * across, y: door.y + uy * along + ux * across }));
    builder.quad(lane[0], lane[1], lane[2], lane[3], 0.82, MAT.asphalt, [0.09, 0.09, 0.095]);
    const ring = (radius) => Array.from({ length: 28 }, (_, index) => ({ x: place.x + Math.cos((index / 28) * Math.PI * 2) * radius, y: place.y + Math.sin((index / 28) * Math.PI * 2) * radius }));
    builder.cap(ring(9.5), 0.9, MAT.paint, [0.7, 0.7, 0.68]);
    builder.cap(ring(8.1), 0.95, MAT.asphalt, [0.1, 0.1, 0.105]);
    pools.push({ x: place.x, y: place.y, color: [1, 0.94, 0.82], reach: 34, power: 1.1 });
  }

  if (nightIndex === 4) {
    const shut = city.bridges[1];
    const ends = [nodes[shut.a], nodes[shut.b]];
    ends.forEach((end, index) => {
      const other = ends[1 - index];
      const length = Math.hypot(other.x - end.x, other.y - end.y);
      const dx = (other.x - end.x) / length;
      const dy = (other.y - end.y) / length;
      for (let across = -9; across <= 9; across += 4.5) {
        const x = end.x + dx * 14 - dy * across;
        const y = end.y + dy * 14 + dx * across;
        lights.push(x, y, 4, 7, 1, 0.16, 0.05, 2);
      }
      pools.push({ x: end.x + dx * 14, y: end.y + dy * 14, color: [1, 0.2, 0.06], reach: 30, power: 0.9 });
    });
  }
  return { vertices: builder.done(), lights: new Float32Array(lights), pools, lanes: buildLanes(city) };
}

export const LANE_SAMPLES = 64;
/** Long runs of street become lanes; every car is one number travelling along one of them. */
function buildLanes(city) {
  const { nodes, streets } = city;
  const wide = COLUMNS + APRON * 2 + 1;
  const id = (i, j) => (j + APRON) * wide + i + APRON;
  const kinds = new Map(streets.map((street) => [`${Math.min(street.a, street.b)}-${Math.max(street.a, street.b)}`, street]));
  const lanes = [];
  const run = (ids) => {
    let line = [];
    let kind = -1;
    let bridge = -1;
    const flush = () => {
      if (line.length > 2 && kind !== ROAD.alley) lanes.push({ points: line, kind, bridge });
      line = [];
      bridge = -1;
    };
    for (let index = 0; index + 1 < ids.length; index += 1) {
      const street = kinds.get(`${Math.min(ids[index], ids[index + 1])}-${Math.max(ids[index], ids[index + 1])}`);
      if (!street || (line.length && street.kind !== kind)) flush();
      if (!street) continue;
      if (!line.length) { line.push(nodes[ids[index]]); kind = street.kind; }
      if (street.bridge >= 0) bridge = street.bridge;
      line.push(nodes[ids[index + 1]]);
    }
    flush();
  };
  for (let j = -APRON; j <= ROWS + APRON; j += 1) run(Array.from({ length: wide }, (_, index) => id(index - APRON, j)));
  for (let i = -APRON; i <= COLUMNS + APRON; i += 1) run(Array.from({ length: ROWS + APRON * 2 + 1 }, (_, index) => id(i, index - APRON)));
  const samples = new Float32Array(lanes.length * 2 * LANE_SAMPLES * 4);
  const cars = [];
  const rng = createRng(`${city.seed}#cars`);
  lanes.forEach((lane, index) => {
    const lengths = [0];
    for (let at = 1; at < lane.points.length; at += 1) {
      lengths.push(lengths[at - 1] + Math.hypot(lane.points[at].x - lane.points[at - 1].x, lane.points[at].y - lane.points[at - 1].y));
    }
    const total = lengths[lengths.length - 1];
    for (const way of [0, 1]) {
      const row = index * 2 + way;
      const offset = ROAD_WIDTH[lane.kind] * 0.25;
      for (let sample = 0; sample < LANE_SAMPLES; sample += 1) {
        const t = sample / (LANE_SAMPLES - 1);
        const want = (way ? 1 - t : t) * total;
        let at = 1;
        while (at < lengths.length - 1 && lengths[at] < want) at += 1;
        const a = lane.points[at - 1];
        const b = lane.points[at];
        const span = lengths[at] - lengths[at - 1];
        const f = (want - lengths[at - 1]) / span;
        const sign = way ? -1 : 1;
        const dx = ((b.x - a.x) / span) * sign;
        const dy = ((b.y - a.y) / span) * sign;
        const base = (row * LANE_SAMPLES + sample) * 4;
        samples[base] = a.x + (b.x - a.x) * f - dy * offset;
        samples[base + 1] = a.y + (b.y - a.y) * f + dx * offset;
        samples[base + 2] = dx;
        samples[base + 3] = dy;
      }
      const count = Math.max(1, Math.round(total / (lane.kind === ROAD.avenue ? 42 : 120)));
      for (let car = 0; car < count; car += 1) {
        // lane row, phase, lane length, speed, rank (hidden when traffic is light), kind, paint, bridge
        cars.push(row, (car + rng() * 0.7) / count, total, between(rng, 17, 27), rng(), lane.kind === ROAD.avenue ? 1 : 0, rng(), lane.bridge);
      }
    }
  });
  return { samples, rows: lanes.length * 2, cars: new Float32Array(cars) };
}

/** The courier: bike, rider, hi-vis jacket and the box. Local space, x forward, one unit is about 30 cm of drama. */
export function buildCourierMesh() {
  const out = [];
  // part: 0 fixed, 1 left leg, 2 right leg, 3 bag, 4 wheel
  const push = (points, normal, color, part, glow) => {
    for (const index of [0, 1, 2, 0, 2, 3]) out.push(...points[index], ...normal, ...color, part, glow);
  };
  const box = (cx, cy, cz, sx, sy, sz, color, part = 0, glow = 0, tilt = 0) => {
    const turn = ([x, y, z]) => [cx + x * Math.cos(tilt) - z * Math.sin(tilt), cy + y, cz + x * Math.sin(tilt) + z * Math.cos(tilt)];
    const spin = ([x, y, z]) => [x * Math.cos(tilt) - z * Math.sin(tilt), y, x * Math.sin(tilt) + z * Math.cos(tilt)];
    const c = (x, y, z) => turn([x * sx / 2, y * sy / 2, z * sz / 2]);
    push([c(-1, -1, 1), c(1, -1, 1), c(1, 1, 1), c(-1, 1, 1)], spin([0, 0, 1]), color, part, glow);
    push([c(1, -1, -1), c(1, 1, -1), c(1, 1, 1), c(1, -1, 1)], spin([1, 0, 0]), color, part, glow);
    push([c(-1, -1, -1), c(-1, 1, -1), c(-1, 1, 1), c(-1, -1, 1)], spin([-1, 0, 0]), color, part, glow);
    push([c(-1, 1, -1), c(1, 1, -1), c(1, 1, 1), c(-1, 1, 1)], [0, 1, 0], color, part, glow);
    push([c(-1, -1, -1), c(1, -1, -1), c(1, -1, 1), c(-1, -1, 1)], [0, -1, 0], color, part, glow);
  };
  const wheel = (cx) => {
    const sides = 14;
    for (let index = 0; index < sides; index += 1) {
      const a = (index / sides) * Math.PI * 2;
      const b = ((index + 1) / sides) * Math.PI * 2;
      const p = (angle, radius, y) => [cx + Math.cos(angle) * radius, y, 2.5 + Math.sin(angle) * radius];
      for (const y of [-0.3, 0.3]) push([p(a, 2.5, y), p(b, 2.5, y), p(b, 1.9, y), p(a, 1.9, y)], [0, Math.sign(y), 0], [0.5, 0.52, 0.55], 4, 0.12);
      push([p(a, 2.5, -0.3), p(b, 2.5, -0.3), p(b, 2.5, 0.3), p(a, 2.5, 0.3)], [Math.cos(a), 0, Math.sin(a)], [0.3, 0.3, 0.32], 4, 0);
    }
  };
  const steel = [0.75, 0.16, 0.1];
  const cloth = [0.05, 0.06, 0.09];
  const vest = [0.82, 1, 0.08];
  wheel(4.3); wheel(-4.3);
  box(0.6, 0, 3.4, 5.6, 0.45, 0.45, steel, 0, 0, 0.5);
  box(-1.9, 0, 3.6, 5.2, 0.45, 0.45, steel, 0, 0, -0.42);
  box(0.8, 0, 5.4, 5, 0.45, 0.45, steel);
  box(3.7, 0, 4.6, 0.45, 0.45, 4.4, steel, 0, 0, 0.25);
  box(3.4, 0, 6.8, 0.5, 3.2, 0.4, cloth);
  box(-1.8, 0, 6.2, 2.4, 0.9, 0.5, cloth);
  box(-0.4, -0.75, 4.6, 0.9, 0.7, 4, cloth, 1);
  box(-0.4, 0.75, 4.6, 0.9, 0.7, 4, cloth, 2);
  box(0.2, 0, 8.4, 1.9, 2.2, 4.4, vest, 0, 0.34, -0.55);
  box(2.1, -1.1, 8.4, 3.4, 0.6, 0.6, vest, 0, 0.3, -0.45);
  box(2.1, 1.1, 8.4, 3.4, 0.6, 0.6, vest, 0, 0.3, -0.45);
  box(1.9, 0, 11.2, 1.7, 1.5, 1.6, [0.66, 0.42, 0.3]);
  box(1.75, 0, 12.1, 2.2, 1.9, 0.9, [0.95, 0.95, 0.92], 0, 0.2);
  box(-1.9, 0, 9.2, 2.6, 3, 3.4, [0.93, 0.3, 0.1], 3, 0.16, -0.3);
  box(5.5, 0, 5.6, 0.5, 0.9, 0.7, [1, 0.97, 0.85], 0, 5);
  box(-5.3, 0, 5.2, 0.4, 0.8, 0.6, [1, 0.05, 0.02], 0, 4);
  return new Float32Array(out);
}
export const COURIER_STRIDE = 11;
