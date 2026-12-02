// @ts-check
// vec.js: the 3-vector and 3x3 matrix helpers shared across the physics,
// scene and app code. Vectors are plain arrays (or any array-like of three
// numbers); a matrix is an array of three rows.
//
// norm is a vector's length; unit is the vector scaled to length one. len
// (and len3, the same from three numbers) is the length as the square root
// of the dot product: several times faster than norm's Math.hypot in V8,
// for hot loops (the Lambert solver, Encke's steps). The two can differ in
// the last bit, so code keeps the one it was written with: swapping one for
// the other changes results.
// Every other helper is the expression a copy of it would write out, in
// the same order, so it gives the same bits (JavaScript never fuses a
// multiply and an add).

/** @typedef {[number, number, number]} V3 */
/** @typedef {ArrayLike<number>} Vec */
/** @typedef {ArrayLike<ArrayLike<number>>} Mat */

/** @param {Vec} a @param {Vec} b */
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** @param {Vec} a @param {Vec} b @returns {V3} */
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** @param {Vec} a */
export const norm = (a) => Math.hypot(a[0], a[1], a[2]);

/** @param {Vec} a */
export const len = (a) => Math.sqrt(dot(a, a));

/** len of a vector's components, for a hot loop that holds them in locals
 *  (no array to allocate). @param {number} x @param {number} y @param {number} z */
export const len3 = (x, y, z) => Math.sqrt(x * x + y * y + z * z);

/** @param {Vec} a @returns {V3} */
export const unit = (a) => { const n = norm(a); return [a[0] / n, a[1] / n, a[2] / n]; };

/** @param {Vec} a @param {Vec} b @returns {V3} */
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

/** @param {Vec} a @param {Vec} b @returns {V3} */
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/** @param {Vec} a @param {number} k @returns {V3} */
export const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];

/** x held to [-1, 1], as an acos or asin wants it (NaN stays NaN). @param {number} x */
export const clampUnit = (x) => Math.max(-1, Math.min(1, x));

/** An angle wrapped to [-pi, pi] (rad). @param {number} d */
export const wrapPi = (d) => d - 2 * Math.PI * Math.round(d / (2 * Math.PI));

/** m v. @param {Mat} m @param {Vec} v @returns {V3} */
export const matVec = (m, v) => [
  m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
  m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
  m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
];

/** m^T v. @param {Mat} m @param {Vec} v @returns {V3} */
export const matTVec = (m, v) => [
  m[0][0] * v[0] + m[1][0] * v[1] + m[2][0] * v[2],
  m[0][1] * v[0] + m[1][1] * v[1] + m[2][1] * v[2],
  m[0][2] * v[0] + m[1][2] * v[1] + m[2][2] * v[2],
];

/** a b. @param {ArrayLike<number>[]} a @param {Mat} b @returns {number[][]} */
export const matMul = (a, b) => a.map((row) => [0, 1, 2].map((j) => row[0] * b[0][j] + row[1] * b[1][j] + row[2] * b[2][j]));

/** m^T. @param {Mat} m @returns {number[][]} */
export const transpose = (m) => [0, 1, 2].map((i) => [m[0][i], m[1][i], m[2][i]]);
