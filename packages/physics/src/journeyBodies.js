// packages/physics/src/journeyBodies.js
//
// The bodies a journey visits (journey.js): each one's GM, radius and orbit,
// where it is on a date, its sphere of influence, and how a leg's two stops
// relate. Planets and the Moon from the ephemeris, the planets' major
// moons from moons.js, small bodies from their SBDB elements. km, km/s;
// dates in Unix ms; heliocentric ecliptic J2000.

import { helioStateEcl, ttSeconds, eqjToEcl } from './ephemeris.js';
import { MOON_KEYS, moonStateEqj } from './moons.js';
import { MOON_DATA } from './moons.data.js';
import { bodyConstants, MU_SUN } from './bodies.js';
import { PLANETS, AU_KM } from './constants.js';
import { sub, scale } from './vec.js';

const DAY = 86400;

const PLANET_KEYS = ['mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune'];
// An atmosphere deep enough to land through (entry, then parachutes or
// aerobraking, at no propulsive cost here) or to stop a landing on a giant.
const ATMOSPHERE = new Set(['venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'titan']);
export const MOON_A = 384400;                   // km, the Moon's mean distance (Curtis Table A.1)
const G_KM = 6.6743e-20;                 // km^3 / (kg s^2)
const SMALL = new Map();

// Small bodies from smallbodies.json's `named` list: { pdes, name, kind,
// a (au), e, i, node, peri, M (rad, ecliptic J2000, at epochJd), diameter
// (km) }. Their gravity is a guess: a sphere of the diameter (1 km if none)
// at 2,000 kg/m^3, tiny either way, so a capture is a rendezvous.
export function registerSmallBodies(named) {
  for (const b of named) if (b.e < 1 && b.a > 0) SMALL.set(`sb:${b.pdes}`, b);
}

export function bodyInfo(key) {
  if (key === 'sun') return { key, name: 'Sun', mu: MU_SUN, radius: PLANETS.sun.radius, parent: null };
  if (key === 'moon') {
    const c = bodyConstants('moon');
    return { key, name: 'Moon', mu: c.mu, radius: c.radius, parent: 'earth', a: MOON_A, atmosphere: false, kind: 'moon' };
  }
  // The planets' other major moons (moons.js, JPL's mean elements and
  // Horizons' GM and radius).
  const md = MOON_DATA[key];
  if (md) return { key, name: md.name, mu: md.gm, radius: md.radiusKm, parent: md.planet, a: md.a, atmosphere: ATMOSPHERE.has(key), kind: 'moon' };
  if (PLANET_KEYS.includes(key)) {
    const c = bodyConstants(key), p = PLANETS[key];
    return { key, name: p.name, mu: c.mu, radius: p.radius, parent: 'sun', a: p.semiMajorAxis * AU_KM, atmosphere: ATMOSPHERE.has(key), kind: 'planet' };
  }
  const s = SMALL.get(key);
  if (!s) throw new Error(`journey: unknown body '${key}'`);
  const R = (s.diameter || 2) / 2;
  return { key, name: s.name, mu: G_KM * 2e12 * (4 / 3) * Math.PI * R ** 3, radius: R, parent: 'sun', a: s.a * AU_KM, atmosphere: false, kind: 'small', elements: s };
}

// Every body a journey can visit.
export function journeyBodies() {
  return [
    ...PLANET_KEYS.map((key) => ({ key, name: PLANETS[key].name, group: 'Planets' })),
    { key: 'moon', name: 'Moon', group: 'Moons' },
    ...MOON_KEYS.filter((k) => PLANET_KEYS.includes(MOON_DATA[k].planet)).map((key) => ({ key, name: MOON_DATA[key].name, group: 'Moons' })),
    ...[...SMALL.entries()].map(([key, s]) => ({ key, name: s.name, group: 'Small bodies' })),
  ];
}

// The sphere of influence (Laplace), a (m / M)^(2/5) (Curtis 8.24, Example 8.3).
export function sphereOfInfluence(key) {
  const b = bodyInfo(key);
  if (!b.parent) return Infinity;
  return b.a * (b.mu / bodyInfo(b.parent).mu) ** 0.4;
}

// Heliocentric ecliptic state at a date. Small bodies by Kepler's equation
// from their SBDB elements (two-body about the Sun).
const K_GAUSS = 0.01720209895;          // rad/day, sqrt(GM_sun) in au^1.5/day
export function stateOf(key, ms) {
  if (key === 'sun') return { r: [0, 0, 0], v: [0, 0, 0] };
  if (key === 'moon' || PLANET_KEYS.includes(key)) return helioStateEcl(key, new Date(ms));
  if (MOON_DATA[key]) {
    // About its planet (the planet as the ephemeris gives it).
    const P = helioStateEcl(MOON_DATA[key].planet, new Date(ms)), m = moonStateEqj(key, new Date(ms));
    const r = eqjToEcl(m.r), v = eqjToEcl(m.v);
    return { r: [P.r[0] + r[0], P.r[1] + r[1], P.r[2] + r[2]], v: [P.v[0] + v[0], P.v[1] + v[1], P.v[2] + v[2]] };
  }
  const el = bodyInfo(key).elements, jd = 2451545.0 + ttSeconds(ms) / DAY;
  const n = K_GAUSS / el.a ** 1.5, M = el.M + n * (jd - el.epochJd), e = el.e;
  let E = e < 0.8 ? M : Math.PI;
  for (let k = 0; k < 50; k++) { const d = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E)); E -= d; if (Math.abs(d) < 1e-13) break; }
  const s1 = Math.sqrt(1 - e * e), cE = Math.cos(E), sE = Math.sin(E), f = el.a * n / (1 - e * cE);
  const p = [el.a * (cE - e), el.a * s1 * sE], q = [-f * sE, f * s1 * cE];
  const cw = Math.cos(el.peri), sw = Math.sin(el.peri), cn = Math.cos(el.node), sn = Math.sin(el.node), ci = Math.cos(el.i), si = Math.sin(el.i);
  const rot = ([x, y]) => { const xp = cw * x - sw * y, yp = sw * x + cw * y; return [cn * xp - sn * ci * yp, sn * xp + cn * ci * yp, si * yp]; };
  return { r: scale(rot(p), AU_KM), v: scale(rot(q), AU_KM / DAY) };
}
// About a central body.
export function relState(key, central, ms) {
  const s = stateOf(key, ms);
  if (central === 'sun') return s;
  const c = stateOf(central, ms);
  return { r: sub(s.r, c.r), v: sub(s.v, c.v) };
}

// How a leg's two bodies relate: 'local' (the same body: an orbit change),
// 'fromCentral' (a planet to its own moon), 'toCentral', or 'between' (two
// bodies orbiting one central body; viaA / viaB: a moon whose planet stands
// in for it about the Sun). resonant: the same body at both ends with a
// flyby at either, so a return to it round the central body (Galileo's two
// years from Earth back to Earth), not an orbit change.
export function legGeometry(aKey, bKey, resonant = false) {
  const A = bodyInfo(aKey), B = bodyInfo(bKey);
  if (aKey === bKey && resonant) return { kind: 'between', central: A.parent, A, B, endA: aKey, endB: bKey, resonant: true };
  if (aKey === bKey) return { kind: 'local', central: aKey, A, B };
  if (A.parent === bKey) return { kind: 'toCentral', central: bKey, A, B };
  if (B.parent === aKey) return { kind: 'fromCentral', central: aKey, A, B };
  if (A.parent === B.parent) return { kind: 'between', central: A.parent, A, B, endA: aKey, endB: bKey };
  const top = (b) => (b.parent === 'sun' ? b.key : b.parent);
  return { kind: 'between', central: 'sun', A, B, endA: top(A), endB: top(B), viaA: A.parent !== 'sun', viaB: B.parent !== 'sun' };
}

// A leg whose two stops are one body with a flyby at either is a return to
// it round the central body (legGeometry's resonant), not an orbit change.
export const isResonant = (P, Q) => P.body === Q.body && (P.kind === 'flyby' || Q.kind === 'flyby');
