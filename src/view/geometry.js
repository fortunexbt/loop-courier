// Plain polygon helpers. Map space: x east, y south, z up.

/** Twice the signed area. */
export function area2(points) {
  let sum = 0;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index];
    const b = points[(index + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum;
}
export const areaOf = (points) => Math.abs(area2(points)) / 2;

export function centroid(points) {
  let x = 0;
  let y = 0;
  for (const point of points) { x += point.x; y += point.y; }
  return { x: x / points.length, y: y / points.length };
}

/** Move every side inward by its own amount. Returns null when the polygon collapses. */
export function inset(points, amounts) {
  const turn = Math.sign(area2(points)) || 1;
  const count = points.length;
  const lines = points.map((a, index) => {
    const b = points[(index + 1) % count];
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const dx = (b.x - a.x) / length;
    const dy = (b.y - a.y) / length;
    const amount = typeof amounts === "number" ? amounts : amounts[index];
    return { x: a.x - dy * turn * amount, y: a.y + dx * turn * amount, dx, dy };
  });
  const result = [];
  for (let index = 0; index < count; index += 1) {
    const before = lines[(index + count - 1) % count];
    const after = lines[index];
    const cross = before.dx * after.dy - before.dy * after.dx;
    if (Math.abs(cross) < 0.02) { result.push({ x: after.x, y: after.y }); continue; }
    const t = ((after.x - before.x) * after.dy - (after.y - before.y) * after.dx) / cross;
    result.push({ x: before.x + before.dx * t, y: before.y + before.dy * t });
  }
  const shrunk = area2(result) * turn;
  return shrunk > 0 && shrunk < Math.abs(area2(points)) + 1 ? result : null;
}

/** Cut a convex polygon by the line through `at` along `direction`. */
export function cut(points, at, direction) {
  const left = [];
  const right = [];
  const side = (point) => (point.x - at.x) * direction.y - (point.y - at.y) * direction.x;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index];
    const b = points[(index + 1) % points.length];
    const sa = side(a);
    const sb = side(b);
    if (sa >= 0) left.push(a);
    if (sa <= 0) right.push(a);
    if ((sa > 0 && sb < 0) || (sa < 0 && sb > 0)) {
      const t = sa / (sa - sb);
      const point = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      left.push(point);
      right.push(point);
    }
  }
  return [left, right];
}

export function contains(points, spot) {
  let sign = 0;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index];
    const b = points[(index + 1) % points.length];
    const cross = (b.x - a.x) * (spot.y - a.y) - (b.y - a.y) * (spot.x - a.x);
    if (cross === 0) continue;
    if (sign && Math.sign(cross) !== sign) return false;
    sign = Math.sign(cross);
  }
  return true;
}

export function distanceToSegment(point, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const squared = dx * dx + dy * dy;
  const t = squared ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / squared)) : 0;
  return Math.hypot(point.x - a.x - dx * t, point.y - a.y - dy * t);
}

/** Shift a polyline to its right-hand side, the side the courier rides on. */
export function offsetLine(points, amount) {
  return points.map((point, index) => {
    const before = points[Math.max(0, index - 1)];
    const after = points[Math.min(points.length - 1, index + 1)];
    const inX = point.x - before.x;
    const inY = point.y - before.y;
    const outX = after.x - point.x;
    const outY = after.y - point.y;
    const inLength = Math.hypot(inX, inY) || 1;
    const outLength = Math.hypot(outX, outY) || 1;
    let nx = -(inY / inLength) - outY / outLength;
    let ny = inX / inLength + outX / outLength;
    const length = Math.hypot(nx, ny);
    if (length < 0.35) return { x: point.x, y: point.y };
    nx /= length;
    ny /= length;
    const miter = Math.min(1.8, 2 / length);
    return { x: point.x + nx * amount * miter, y: point.y + ny * amount * miter };
  });
}

/** Round corners by cutting them `rounds` times. */
export function soften(points, rounds = 2, reach = 9) {
  let line = points;
  for (let round = 0; round < rounds; round += 1) {
    const next = [line[0]];
    for (let index = 0; index < line.length - 1; index += 1) {
      const a = line[index];
      const b = line[index + 1];
      const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const t = Math.min(0.3, reach / (round + 1) / length);
      if (index > 0) next.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      if (index < line.length - 2) next.push({ x: b.x - (b.x - a.x) * t, y: b.y - (b.y - a.y) * t });
    }
    next.push(line[line.length - 1]);
    line = next;
  }
  return line;
}
