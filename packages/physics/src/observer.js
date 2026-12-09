// packages/physics/src/observer.js
//
// The observer on the ground (docs/frontend/ground-view.md): where a body
// is in a place's sky, how far the air lifts it, how much air its light
// crosses, and when it rises, crosses the meridian and sets.
//
//   refractionDeg(h)                     -> lift of a true altitude h, deg
//   apparentAltDeg(h), trueAltDeg(a)     -> h + refractionDeg(h), its inverse
//   airmass(a)                           -> air crossed at apparent altitude a
//   extinctionMag(a, k = 0.2)            -> light it loses, k mag per airmass
//   topocentric(site, utcMs, r)          -> { azDeg, trueAltDeg, apparentAltDeg, rangeKm }
//   riseTransitSet(site, dayMs, posAt)   -> { rise, transit, set, maxAltDeg, always }
//   tonight(site, [t0, t1], items)       -> what is 10 deg up or more in a night
//
// A body is given by its geocentric position, ICRF (EQJ) km, or posAt(utcMs)
// that gives it. Subtracting the site from it gives the Moon's parallax from
// its true distance; a star passes its unit direction times 1e12 km.
//
// The direction is geometric: no light-time and no aberration (under 30"
// for the planets and 20.5" for the stars). The Earth turns by
// earthRotation.js with the day's Earth orientation parameters (eop.js),
// the same matrix that turns the drawn Earth (orientation.js
// earthFixedAxes); the site and its horizon are site.js's, on the WGS-84
// ellipsoid.
//
// Refraction is Saemundsson's formula (Sky and Telescope, 1986; Meeus,
// Astronomical Algorithms, ch. 16) for 1010 hPa and 10 deg C, with
// astronomy-engine's Refraction('normal') handling below the horizon: under
// -1 deg it is held at its value there and scaled down to 0 at the nadir.
// Airmass is Kasten and Young's formula (Applied Optics, 1989). Rise and
// set are when the true altitude of the centre is -0.5667 deg (34' of
// refraction at the horizon) less the semi-diameter, as almanacs and
// astronomy-engine take them; transit is the upper meridian crossing. Each
// is found by sampling every 10 minutes and bisecting to a second.
// docs/physics/frames-and-time.md#the-observer has the references.

import { earthFixedMatrix } from './earthRotation.js';
import { eopAt } from './eop.js';
import { ttSeconds } from './ephemeris.js';
import { J2000_UTC_MS } from './timescale.js';
import { lookAngles } from './site.js';
import { matVec } from './vec.js';

/** @typedef {import('./site.js').Site} Site */

const DEG = Math.PI / 180;
const HORIZON_DEG = -0.5667;            // refraction at the horizon, 34'
const STEP_MS = 600e3, TOL_MS = 1e3;    // sample every 10 minutes, bisect to 1 s

/**
 * Refraction (deg) at a true altitude h (deg): Saemundsson's
 * R = 1.02 / tan(h + 10.3 / (h + 5.11)) arcminutes, as astronomy-engine's
 * Refraction('normal', h) computes it: h held at -1 below it and the result
 * scaled by (h + 90) / 89 there, and 0 outside -90 to 90.
 */
export function refractionDeg(h) {
  if (h < -90 || h > 90) return 0;
  const hd = Math.max(h, -1);
  const r = 1.02 / Math.tan((hd + 10.3 / (hd + 5.11)) * DEG) / 60;
  return h < -1 ? r * ((h + 90) / 89) : r;
}

/** The apparent altitude (deg) of a true altitude h: h lifted by refraction. */
export function apparentAltDeg(h) {
  return h + refractionDeg(h);
}

/**
 * The true altitude (deg) of an apparent altitude a: apparentAltDeg's
 * inverse, by fixed-point iteration (refraction's slope is under 0.17, so
 * each step gains almost a digit) to 1e-12 deg. Held to -90 to 90.
 */
export function trueAltDeg(a) {
  let h = a;
  for (let k = 0; k < 60; k++) {
    const next = Math.min(90, Math.max(-90, a - refractionDeg(h)));
    if (Math.abs(next - h) < 1e-12) return next;
    h = next;
  }
  return h;
}

/**
 * The relative airmass at an apparent altitude a (deg), Kasten and Young:
 * X = 1 / (cos z + 0.50572 (96.07995 - z)^-1.6364), z = 90 - a in degrees.
 * Infinity below -1 deg.
 */
export function airmass(a) {
  if (a < -1) return Infinity;
  const z = 90 - a;
  return 1 / (Math.cos(z * DEG) + 0.50572 * (96.07995 - z) ** -1.6364);
}

/**
 * The light lost to the air at an apparent altitude a (deg), magnitudes:
 * k times the airmass, k in magnitudes per airmass. The default, 0.2, is a
 * typical V-band value for a clear site (docs/frontend/ground-view.md has
 * its source). Infinity below -1 deg.
 */
export function extinctionMag(a, k = 0.2) {
  return k * airmass(a);
}

// J2000 (EQJ) -> ITRF at a UTC instant, with the day's Earth orientation
// parameters: orientation.js earthFixedAxes's matrix, built the same way
// here so that the passes' worker need not load the moons that file does.
function eqjToItrf(utcMs) {
  const eop = eopAt(utcMs);
  const leapSeconds = ttSeconds(utcMs) - (utcMs - J2000_UTC_MS) / 1000 - 32.184;
  return earthFixedMatrix(utcMs, eop ? { leapSeconds, ...eop } : { leapSeconds }).M;
}

/**
 * Where a body is in a site's sky at a UTC instant, from its geocentric
 * position (ICRF/EQJ, km): azimuth clockwise from north, its true
 * (geometric) and apparent (refracted) altitude, degrees, and range, km.
 * @param {Site} site
 * @param {number} utcMs
 * @param {number[]} rIcrfGeoKm
 * @returns {{ azDeg: number, trueAltDeg: number, apparentAltDeg: number, rangeKm: number }}
 */
export function topocentric(site, utcMs, rIcrfGeoKm) {
  return seenFrom(site, eqjToItrf(utcMs), rIcrfGeoKm);
}

// topocentric's answer, with the Earth's turn (eqjToItrf) at the time given.
function seenFrom(site, M, rIcrfGeoKm) {
  const l = lookAngles(site, matVec(M, rIcrfGeoKm));
  return { azDeg: l.azDeg, trueAltDeg: l.elDeg, apparentAltDeg: apparentAltDeg(l.elDeg), rangeKm: l.rangeKm };
}

// eqjToItrf, each time's matrix worked out once and kept: tonight()'s items
// are all sampled at the same times, so they share the Earth's turn there
// (about two thirds of its sums). It is the same matrix, so every answer is
// the same bit for bit.
function sharedTurn() {
  const kept = new Map();
  return (utcMs) => {
    let M = kept.get(utcMs);
    if (!M) { M = eqjToItrf(utcMs); kept.set(utcMs, M); }
    return M;
  };
}

// Bisect f, which changes sign between a and b (fa = f(a)), to TOL_MS.
function bisect(f, a, b, fa) {
  const neg = fa < 0;
  while (b - a > TOL_MS) {
    const m = (a + b) / 2;
    if ((f(m) < 0) === neg) a = m; else b = m;
  }
  return (a + b) / 2;
}

// A body's events over [t0, t1] from a site: its first rise and set (the
// true altitude crossing h0) and its upper transit (the topocentric
// direction crossing the meridian from east to west), each or null, the
// true altitude at transit (else at the higher end of the span) and when,
// and whether it is up at t0. Sampled every STEP_MS, so a body up or down
// for under 10 minutes at a time is missed. turn: eqjToItrf, or a
// sharedTurn() that several bodies' events share.
function events(site, t0, t1, posAt, h0, turn = eqjToItrf) {
  const at = (t) => seenFrom(site, turn(t), posAt(t));
  const alt = (t) => at(t).trueAltDeg - h0;
  // The east component of the direction, sin(az) cos(alt): east of the
  // meridian before transit, west after.
  const east = (t) => { const p = at(t); return Math.sin(p.azDeg * DEG) * Math.cos(p.trueAltDeg * DEG); };
  const n = Math.max(1, Math.ceil((t1 - t0) / STEP_MS));
  const ts = [], hs = [], es = [];
  for (let k = 0; k <= n; k++) {
    const t = Math.min(t0 + k * STEP_MS, t1), p = at(t);
    ts.push(t);
    hs.push(p.trueAltDeg - h0);
    es.push(Math.sin(p.azDeg * DEG) * Math.cos(p.trueAltDeg * DEG));
  }
  let rise = null, set = null, transit = null;
  for (let k = 0; k < n; k++) {
    if (rise === null && hs[k] < 0 && hs[k + 1] >= 0) rise = bisect(alt, ts[k], ts[k + 1], hs[k]);
    if (set === null && hs[k] >= 0 && hs[k + 1] < 0) set = bisect(alt, ts[k], ts[k + 1], hs[k]);
    if (transit === null && es[k] > 0 && es[k + 1] <= 0) transit = bisect(east, ts[k], ts[k + 1], es[k]);
  }
  const maxAtMs = transit ?? (hs[n] > hs[0] ? t1 : t0);
  const maxAltDeg = transit === null ? Math.max(hs[0], hs[n]) + h0 : at(transit).trueAltDeg;
  return { rise, set, transit, maxAltDeg, maxAtMs, upAtStart: hs[0] >= 0 };
}

/**
 * A body's rise, upper transit and set over the 24 hours from dayStartUtcMs,
 * and its true altitude at transit. Rise and set are the first of each in
 * the day, when the centre's true altitude is -0.5667 deg less the
 * semi-diameter, so the upper limb on the refracted horizon; null when none
 * falls in the day. transit is null when no upper transit falls in the day
 * (the Moon, about one day a month), and maxAltDeg is then the higher of the
 * true altitudes at the day's two ends. always: 'up' or 'down' when it
 * neither rises nor sets.
 * @param {Site} site
 * @param {number} dayStartUtcMs
 * @param {(utcMs: number) => number[]} posAt  geocentric ICRF position, km
 * @param {number} [semiDiameterDeg]
 * @returns {{ rise: number | null, transit: number | null, set: number | null, maxAltDeg: number, always: 'up' | 'down' | null }}
 */
export function riseTransitSet(site, dayStartUtcMs, posAt, semiDiameterDeg = 0) {
  const e = events(site, dayStartUtcMs, dayStartUtcMs + 86400e3, posAt, HORIZON_DEG - semiDiameterDeg);
  const always = e.rise === null && e.set === null ? (e.upAtStart ? 'up' : 'down') : null;
  return { rise: e.rise, transit: e.transit, set: e.set, maxAltDeg: e.maxAltDeg, always };
}

/**
 * What is up in a night: of the items, those whose true altitude reaches
 * minAltDeg between nightUtcMs[0] and [1] (astronomical dusk and dawn, as
 * the caller finds them), each with its first rise and first set within the
 * night (null if none: up at dusk, or still up at dawn), and its highest
 * true altitude in the night and when (at transit, else at dusk or dawn),
 * in order of that time. An item's mag, if given, is carried through.
 * @param {Site} site
 * @param {[number, number]} nightUtcMs
 * @param {{ key: string, name: string, posAt: (utcMs: number) => number[], semiDiameterDeg?: number, mag?: number }[]} items
 * @returns {{ key: string, name: string, riseMs: number | null, setMs: number | null, maxAltDeg: number, maxAtMs: number, mag?: number }[]}
 */
export function tonight(site, nightUtcMs, items, minAltDeg = 10) {
  const [t0, t1] = nightUtcMs, out = [], turn = sharedTurn();
  for (const it of items) {
    const e = events(site, t0, t1, it.posAt, HORIZON_DEG - (it.semiDiameterDeg ?? 0), turn);
    if (e.maxAltDeg < minAltDeg) continue;
    out.push({ key: it.key, name: it.name, riseMs: e.rise, setMs: e.set, maxAltDeg: e.maxAltDeg, maxAtMs: e.maxAtMs, ...(it.mag === undefined ? {} : { mag: it.mag }) });
  }
  return out.sort((a, b) => a.maxAtMs - b.maxAtMs);
}
