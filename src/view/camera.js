// A long lens over the model. Matrices are column-major Float32Arrays.
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

export function multiply(a, b) {
  const out = new Float32Array(16);
  for (let column = 0; column < 4; column += 1) {
    for (let row = 0; row < 4; row += 1) {
      out[column * 4 + row] = a[row] * b[column * 4] + a[4 + row] * b[column * 4 + 1]
        + a[8 + row] * b[column * 4 + 2] + a[12 + row] * b[column * 4 + 3];
    }
  }
  return out;
}

/** @typedef {{x: number, y: number, z: number, reach: number, pitch: number, yaw: number, lens: number}} Shot */

/** @param {Shot} shot @param {number} aspect */
export function matrixFor(shot, aspect) {
  const { x, y, z, reach, pitch, yaw, lens } = shot;
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const right = [cy, sy, 0];
  const up = [sy * sp, -cy * sp, cp];
  const back = [-sy * cp, cy * cp, sp];
  const eye = [x + back[0] * reach, y + back[1] * reach, z + back[2] * reach];
  const dot = (axis) => -(axis[0] * eye[0] + axis[1] * eye[1] + axis[2] * eye[2]);
  const view = new Float32Array([
    right[0], up[0], back[0], 0, right[1], up[1], back[1], 0, right[2], up[2], back[2], 0,
    dot(right), dot(up), dot(back), 1,
  ]);
  const near = Math.max(2, reach * 0.2);
  const far = reach * 3 + 1500;
  const f = 1 / Math.tan(lens / 2);
  const projection = new Float32Array([
    f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0,
  ]);
  return { matrix: multiply(projection, view), eye };
}

export function project(matrix, x, y, z) {
  const w = matrix[3] * x + matrix[7] * y + matrix[11] * z + matrix[15];
  return {
    x: (matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12]) / w,
    y: (matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13]) / w,
    w,
  };
}

/** Zoom and slide the finished picture so the city fills `frame` (in clip space). */
export function cropTo(matrix, corners, frame) {
  let [left, right, bottom, top] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const [x, y, z] of corners) {
    const point = project(matrix, x, y, z);
    left = Math.min(left, point.x); right = Math.max(right, point.x);
    bottom = Math.min(bottom, point.y); top = Math.max(top, point.y);
  }
  const zoom = Math.min((frame.right - frame.left) / (right - left), (frame.top - frame.bottom) / (top - bottom));
  return {
    zoom,
    x: (frame.left + frame.right) / 2 - (zoom * (left + right)) / 2,
    y: (frame.top + frame.bottom) / 2 - (zoom * (top + bottom)) / 2,
  };
}

export function applyCrop(matrix, crop) {
  const out = new Float32Array(matrix);
  for (let column = 0; column < 4; column += 1) {
    const w = matrix[column * 4 + 3];
    out[column * 4] = matrix[column * 4] * crop.zoom + crop.x * w;
    out[column * 4 + 1] = matrix[column * 4 + 1] * crop.zoom + crop.y * w;
  }
  return out;
}

/** The map point under a clip-space position, on the ground plane. */
export function groundAt(matrix, px, py) {
  const m = matrix;
  const a = m[0] - px * m[3];
  const b = m[4] - px * m[7];
  const c = px * m[15] - m[12];
  const d = m[1] - py * m[3];
  const e = m[5] - py * m[7];
  const f = py * m[15] - m[13];
  const det = a * e - b * d;
  return { x: (c * e - b * f) / det, y: (a * f - c * d) / det };
}

const mix = (a, b, t) => a + (b - a) * t;
/** Blend two shots; distances and zoom move geometrically so the flight feels even. */
export function blendShots(a, b, t) {
  const s = clamp(t, 0, 1);
  return {
    x: mix(a.x, b.x, s), y: mix(a.y, b.y, s), z: mix(a.z, b.z, s),
    reach: a.reach * (b.reach / a.reach) ** s,
    pitch: mix(a.pitch, b.pitch, s), yaw: mix(a.yaw, b.yaw, s), lens: mix(a.lens, b.lens, s),
  };
}
export function blendCrops(a, b, t) {
  return { zoom: a.zoom * (b.zoom / a.zoom) ** t, x: mix(a.x, b.x, t), y: mix(a.y, b.y, t) };
}
