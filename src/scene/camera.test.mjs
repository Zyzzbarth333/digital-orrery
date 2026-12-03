// src/scene/camera.test.mjs: the camera's flight path (cameraRig.ts
// zoomPath) and the craft's drawn conic (craftPaths.ts).
//
// - zoomPath, van Wijk and Nuij's optimal zoom-and-pan path: its length S
//   against their logarithmic closed form, its ends at the two views, and
//   the pure zoom (u1 ~ 0) branch and its limit;
// - conicPoints: a circular orbit at one radius, an ellipse's apsides, a
//   hyperbola's periapsis and its ends at the drawn reach, and no conic
//   for a radial path; conicAround's points relative to the craft.
//
// They are TypeScript, so Vite's module runner loads them.
//
//   node src/scene/camera.test.mjs

import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';
import '@digital-orrery/physics/deNode.js';
import { eqjToEcl, helioStateEcl, helioStateEqj } from '@digital-orrery/physics/ephemeris.js';

const root = fileURLToPath(new URL('../..', import.meta.url));
const load = async (id) => (await runnerImport(id, { root, configFile: false, logLevel: 'error' })).module;
const { zoomPath } = await load('/src/scene/cameraRig.ts');
const { conicPoints, conicAround, eqjToEclFast } = await load('/src/scene/craftPaths.ts');

let passed = 0, failed = 0;
function check(name, fn) {
  let ok;
  try { ok = fn(); } catch (err) { ok = false; console.log(`        threw ${err}`); }
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (ok) passed++; else failed++;
}
const rel = (a, b) => Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), 1e-300);
const len = (p) => Math.hypot(p[0], p[1], p[2]);

// ---- zoomPath ----
const RHO = 1.42;
// Their closed form: S = (r1 - r0) / rho, r_i = ln(-b_i + sqrt(b_i^2 + 1)).
function vanWijkS(u1, w0, w1, rho = RHO) {
  const r2 = rho * rho, r4 = r2 * r2;
  const b0 = (w1 * w1 - w0 * w0 + r4 * u1 * u1) / (2 * w0 * r2 * u1);
  const b1 = (w1 * w1 - w0 * w0 - r4 * u1 * u1) / (2 * w1 * r2 * u1);
  return (Math.log(-b1 + Math.sqrt(b1 * b1 + 1)) - Math.log(-b0 + Math.sqrt(b0 * b0 + 1))) / rho;
}
const FLIGHTS = [
  ['Earth to Mars, framed at 20,000 and 27,000 km', 7.8e7, 2.0e4 * 0.83, 2.7e4 * 0.83],
  ['a moon to its planet, zooming out', 4.0e5, 2.0e4, 5.0e5],
  ['across the system, zooming in', 4.5e9, 1.3e9, 1.6e4],
];
for (const [name, u1, w0, w1] of FLIGHTS) {
  check(`zoomPath S is van Wijk and Nuij's (${name})`, () => rel(zoomPath(u1, w0, w1).S, vanWijkS(u1, w0, w1)) < 1e-9);
  check(`zoomPath starts at the first view and ends at the second (${name})`, () => {
    const p = zoomPath(u1, w0, w1), a = p.at(0), b = p.at(p.S);
    return Math.abs(a[0]) < 1e-9 && rel(a[1], w0) < 1e-12 && Math.abs(b[0] - 1) < 1e-9 && rel(b[1], w1) < 1e-9;
  });
  check(`zoomPath moves only forwards, and is no shorter than the zoom alone (${name})`, () => {
    const p = zoomPath(u1, w0, w1);
    let last = -1;
    for (let i = 0; i <= 50; i++) { const u = p.at((p.S * i) / 50)[0]; if (u < last - 1e-12 || u > 1 + 1e-9) return false; last = u; }
    return p.S >= Math.abs(Math.log(w1 / w0)) / RHO * (1 - 1e-12);
  });
}
check('zoomPath with no distance to cross is a pure zoom: S = |ln(w1/w0)| / rho', () => {
  const p = zoomPath(0, 1e4, 1e6);
  return rel(p.S, Math.log(100) / RHO) < 1e-15 && p.at(0)[0] === 0 && p.at(p.S)[0] === 1 && rel(p.at(p.S)[1], 1e6) < 1e-12;
});
check('zoomPath zooming in on the spot narrows the view', () => {
  const p = zoomPath(0, 1e6, 1e4);
  return rel(p.S, Math.log(100) / RHO) < 1e-15 && rel(p.at(p.S / 2)[1], 1e5) < 1e-12;
});
check('zoomPath at the same view is no path, and at its end', () => {
  const p = zoomPath(0, 5e4, 5e4);
  return p.S === 0 && p.at(0)[0] === 1 && p.at(0)[1] === 5e4;
});
check('zoomPath meets the pure zoom as the distance to cross shrinks to nothing', () => {
  const pure = Math.log(100) / RHO;
  return rel(zoomPath(1e-6 * 1e4, 1e4, 1e6).S, pure) < 1e-6 && rel(zoomPath(1e-3 * 1e4, 1e4, 1e6).S, pure) < 1e-3;
});

// ---- conicPoints ----
const MU = 398600.4418;
check('conicPoints of a circular orbit keep its radius, round and closed', () => {
  const r = 6778, pts = conicPoints([r, 0, 0], [0, Math.sqrt(MU / r), 0], MU, 1e6, 128);
  const first = pts[0], last = pts.at(-1);
  return pts.length === 129 && pts.every((p) => rel(len(p), r) < 1e-12) && len([first[0] - last[0], first[1] - last[1], first[2] - last[2]]) < 1e-6;
});
check('conicPoints of an ellipse run from periapsis, through apoapsis half-way', () => {
  // At periapsis with e = 0.5: v = sqrt(mu (1 + e) / rp).
  const rp = 7000, e = 0.5, a = rp / (1 - e), pts = conicPoints([rp, 0, 0], [0, 0, Math.sqrt((MU * (1 + e)) / rp)], MU, 1e6, 64);
  return rel(len(pts[0]), rp) < 1e-12 && rel(len(pts[32]), a * (1 + e)) < 1e-12 && pts.every((p) => len(p) >= rp * (1 - 1e-12) && len(p) <= a * (1 + e) * (1 + 1e-12));
});
check('conicPoints of a hyperbola pass periapsis and end at the drawn reach', () => {
  // At periapsis with e = 1.5: a = rp / (e - 1); drawn out to rMax or 30 rp.
  const rp = 7000, e = 1.5, rMax = 5e4, pts = conicPoints([rp, 0, 0], [0, Math.sqrt((MU * (1 + e)) / rp), 0], MU, rMax, 64);
  const radii = pts.map(len);
  return rel(radii[32], rp) < 1e-12 && rel(radii[0], rMax) < 1e-9 && rel(radii[64], rMax) < 1e-9 && Math.min(...radii) === radii[32];
});
check('conicPoints of a radial path (no angular momentum) draw nothing', () =>
  conicPoints([7000, 0, 0], [3, 0, 0], MU, 1e6).length === 0 && conicAround([7000, 0, 0], [3, 0, 0], MU, 1e6, null) === null);
check('conicAround puts the craft at the middle vertex, and the conic about it', () => {
  const r = [6778, 0, 0], v = [0, Math.sqrt(MU / 6778), 0], c = conicAround(r, v, MU, 1e6, null, 24);
  const mid = c.ahead[24];
  return c.ahead.length === 49 && len(mid) === 0 && c.ahead.every((p) => rel(len([p[0] + r[0], p[1] + r[1], p[2] + r[2]]), 6778) < 1e-9) && c.back.length === 0;
});

// ---- one ecliptic ----
// The scene draws everything in ecliptic J2000: the bodies through
// ephemeris.js's eqjToEcl, the craft through craftPaths.ts's eqjToEclFast,
// and both must turn by the same obliquity, the J2000 one SPICE's
// ECLIPJ2000 and JPL's ecliptic elements use, 84381.448" (frames-and-time.md).
// 0.042" between them puts a craft 30 km from where its planet is drawn.
const EPS = (84381.448 / 3600) * (Math.PI / 180);
const byEps = ([x, y, z]) => [x, Math.cos(EPS) * y + Math.sin(EPS) * z, -Math.sin(EPS) * y + Math.cos(EPS) * z];
const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const EARTH_EQJ = helioStateEqj('earth', new Date('2026-11-10T15:00:00Z')).r;
check('eqjToEcl turns by the J2000 obliquity of 84381.448" (within 1 mm at 1 au)', () => apart(eqjToEcl(EARTH_EQJ), byEps(EARTH_EQJ)) < 1e-6);
check('a craft at the Earth (eqjToEclFast) is drawn where the Earth is (helioStateEcl), within 1 mm', () =>
  apart(eqjToEclFast(EARTH_EQJ), helioStateEcl('earth', new Date('2026-11-10T15:00:00Z')).r) < 1e-6);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
