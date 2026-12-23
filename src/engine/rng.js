// Seeded randomness. Only integer maths and + - * /, so every browser engine draws the same city.

/** @param {string} value */
export function hashString(value) {
  let hash = 1779033703 ^ value.length;
  for (let index = 0; index < value.length; index += 1) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 3432918353);
    hash = (hash << 13) | (hash >>> 19);
  }
  hash = Math.imul(hash ^ (hash >>> 16), 2246822507);
  hash = Math.imul(hash ^ (hash >>> 13), 3266489909);
  return (hash ^ (hash >>> 16)) >>> 0;
}

/** mulberry32, seeded from a string. @param {string} seed @returns {() => number} */
export function createRng(seed) {
  let value = hashString(seed);
  return function nextRandom() {
    value = (value + 0x6d2b79f5) | 0;
    let result = Math.imul(value ^ (value >>> 15), 1 | value);
    result = (result + Math.imul(result ^ (result >>> 7), 61 | result)) ^ result;
    return ((result ^ (result >>> 14)) >>> 0) / 4294967296;
  };
}

/** @param {() => number} rng @param {number} low @param {number} high */
export const between = (rng, low, high) => low + (high - low) * rng();

/** Integer in [low, high). @param {() => number} rng @param {number} low @param {number} high */
export const intBetween = (rng, low, high) => Math.floor(between(rng, low, high));

/** @template T @param {() => number} rng @param {readonly T[]} values @returns {T} */
export const pick = (rng, values) => values[intBetween(rng, 0, values.length)];

/** @template T @param {() => number} rng @param {readonly T[]} values @returns {T[]} */
export function shuffled(rng, values) {
  const result = values.slice();
  for (let index = result.length - 1; index > 0; index -= 1) {
    const other = intBetween(rng, 0, index + 1);
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

/**
 * Smooth 2D value noise in [-1, 1] with a fixed lattice.
 * @param {() => number} rng
 * @returns {(x: number, y: number) => number}
 */
export function createNoise(rng) {
  const size = 32;
  const lattice = Float64Array.from({ length: size * size }, () => rng() * 2 - 1);
  const at = (x, y) => lattice[(((y % size) + size) % size) * size + (((x % size) + size) % size)];
  const smooth = (t) => t * t * (3 - 2 * t);
  return (x, y) => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = smooth(x - x0);
    const fy = smooth(y - y0);
    const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * fx;
    const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * fx;
    return top + (bottom - top) * fy;
  };
}
