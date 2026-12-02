// packages/physics/src/chebyshev.js
//
// The Chebyshev series the ephemeris tables hold (deTable.js, moonTables.js,
// sbTable.js): a series s = { t0, len, n, nc, c } covers n intervals of len
// seconds from t0, each with nc coefficients per axis, stored per interval
// as x, y, z. On an interval, with x in [-1, 1] across it,
//
//   r(x) = sum_j c_j T_j(x),   v = dr/dt = (2 / len) sum_j c_j j U_{j-1}(x),
//
// T and U the Chebyshev polynomials of the first and second kind. Each
// table keeps its own rule for which interval a time falls in.

const T = new Float64Array(128), U = new Float64Array(128);   // moon_cheb.c's NMAX is 120

// Position (km) and velocity (km/s) of series s on its interval i at time
// et, into r and v.
export function evalSeries(s, i, et, r, v) {
  const x = 2 * (et - (s.t0 + i * s.len)) / s.len - 1, nc = s.nc;
  // T_j(x) and dT_j/dx = j U_{j-1}(x).
  T[0] = 1; T[1] = x; U[0] = 1; U[1] = 2 * x;
  for (let j = 2; j < nc; j++) { T[j] = 2 * x * T[j - 1] - T[j - 2]; U[j] = 2 * x * U[j - 1] - U[j - 2]; }
  const base = i * 3 * nc, dxdt = 2 / s.len;
  for (let d = 0; d < 3; d++) {
    const o = base + d * nc;
    let p = 0, q = 0;
    for (let j = 0; j < nc; j++) p += s.c[o + j] * T[j];
    for (let j = 1; j < nc; j++) q += s.c[o + j] * j * U[j - 1];
    r[d] = p; v[d] = q * dxdt;
  }
}

// The same at et inside the series' span (its last instant included), or
// false outside it.
export function seriesAt(s, et, r, v) {
  let i = Math.floor((et - s.t0) / s.len);
  if (i < 0 || i > s.n) return false;
  if (i === s.n) { if (et > s.t0 + s.n * s.len) return false; i--; }
  evalSeries(s, i, et, r, v);
  return true;
}
