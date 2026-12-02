// @ts-check
// packages/physics/src/journeyOrbit.js
//
// The two-body sums a journey's flight (journeyFlight.js) works its burns
// out with: the time to a periapsis or an apoapsis, a hyperbola's
// outgoing asymptote, and a 3 by 3 linear solve. km, km/s, s.

import { dot, cross, norm, unit, add, sub, scale, clampUnit } from './vec.js';

/** @import { Vec } from './vec.js' */

// Seconds to the periapsis of the two-body orbit through r, v (negative if
// past it): the hyperbolic or elliptic anomaly from the state.
/** @param {Vec} r @param {Vec} v @param {number} mu */
export function timeToPeriapsis(r, v, mu) {
  // e cos E = 1 - r/a, e sin E = r v_r / sqrt(mu a) on an ellipse;
  // e cosh F = 1 - r/a, e sinh F = r v_r / sqrt(-mu a) on a hyperbola.
  const rn = norm(r), vr = dot(r, v) / rn, a = 1 / (2 / rn - dot(v, v) / mu);
  const A = 1 - rn / a, Bs = rn * vr / Math.sqrt(mu * Math.abs(a));
  if (a < 0) {
    const e = Math.sqrt(Math.max(0, A * A - Bs * Bs)), F = Math.atanh(Bs / A);
    return -(e * Math.sinh(F) - F) * Math.sqrt((-a) ** 3 / mu);
  }
  const e = Math.hypot(A, Bs), E = Math.atan2(Bs, A);
  return -(E - e * Math.sin(E)) * Math.sqrt(a ** 3 / mu);
}

// The excess velocity of the two-body hyperbola through r, v about mu
// (along its outgoing asymptote), or null on an ellipse.
/** @param {Vec} r @param {Vec} v @param {number} mu */
export function asymptote(r, v, mu) {
  const en = dot(v, v) / 2 - mu / norm(r);
  if (!(en > 0)) return null;
  const h = cross(r, v), ev = sub(scale(cross(v, h), 1 / mu), unit(r)), ec = norm(ev), th = Math.acos(clampUnit(-1 / ec));   // clamped: near a parabola, rounding puts -1/ec just past 1
  const p = unit(ev), q = unit(cross(h, p));
  return scale(add(scale(p, Math.cos(th)), scale(q, Math.sin(th))), Math.sqrt(2 * en));
}
// x with A x = b (3 by 3, Cramer), or null if A is singular.
/** @param {number[][]} A @param {number[]} b */
export function solve3(A, b) {
  /** @param {number[][]} m */
  const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det(A);
  if (!(Math.abs(D) > 0)) return null;
  return [0, 1, 2].map((k) => det(A.map((row, i) => row.map((x, c) => (c === k ? b[i] : x)))) / D);
}

// Seconds to the apoapsis of the ellipse through r, v (half a period from
// the periapsis).
/** @param {Vec} r @param {Vec} v @param {number} mu */
export function timeToApoapsis(r, v, mu) {
  const a = 1 / (2 / norm(r) - dot(v, v) / mu);
  if (!(a > 0)) return NaN;
  const T = 2 * Math.PI * Math.sqrt(a ** 3 / mu);
  let dt = timeToPeriapsis(r, v, mu) - T / 2;
  while (dt < 0) dt += T;
  return dt % T;
}
