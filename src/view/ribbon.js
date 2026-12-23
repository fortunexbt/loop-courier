// Polylines to tape. Each point becomes a left and right vertex; joints share an averaged normal.
export const RIBBON_STRIDE = 8;
export const STYLE = { mine: 0, cut: 1, fresh: 2, rival: 3, trail: 4, quiet: 5 };

/**
 * @param {{points: {x: number, y: number, fade?: number}[], style: number, width?: number, from?: number}[]} lines
 * @returns {{data: Float32Array, count: number, length: number}}
 */
export function buildRibbons(lines) {
  const out = [];
  let longest = 0;
  for (const { points, style, width = 2.6, from = 0 } of lines) {
    if (points.length < 2) continue;
    let travelled = from;
    let previous = null;
    for (let index = 0; index < points.length; index += 1) {
      const point = points[index];
      const before = points[Math.max(0, index - 1)];
      const after = points[Math.min(points.length - 1, index + 1)];
      const dx = after.x - before.x;
      const dy = after.y - before.y;
      const length = Math.hypot(dx, dy) || 1;
      if (index) travelled += Math.hypot(point.x - before.x, point.y - before.y);
      const nx = (-dy / length) * width;
      const ny = (dx / length) * width;
      const fade = point.fade ?? 1;
      const pair = [
        [point.x, point.y, nx, ny, -1, travelled, style, fade],
        [point.x, point.y, nx, ny, 1, travelled, style, fade],
      ];
      if (previous) out.push(...previous[0], ...previous[1], ...pair[0], ...previous[1], ...pair[1], ...pair[0]);
      previous = pair;
    }
    longest = Math.max(longest, travelled);
  }
  return { data: new Float32Array(out), count: out.length / RIBBON_STRIDE, length: longest };
}
