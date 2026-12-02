// packages/physics/src/parkingPlane.test.mjs
//
// parkingPlane.js on its own: a parking orbit flown in a planet's zonal
// field, and where the craft is on it later. journey.test.mjs CASE 14 holds
// its node's rate against Curtis Ex. 4.8 and the kernel; here the orbit in
// the equator, the round trip from a state to the orbit's angles and back,
// the two ways the node's rate is measured, and the plane turned about the
// pole. Mars's J2 and radius as the kernel has them (bodies.js ZONAL).
// Curtis: Orbital Mechanics for Engineering Students, 4th ed.

import * as PP from './parkingPlane.js';
import { ZONAL } from './bodies.js';
import { dot, cross, norm, unit } from './vec.js';

let failures = 0;
function check(name, ok) { console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}`); if (!ok) failures++; }
const header = (s) => { console.log('='.repeat(60)); console.log(s); console.log('='.repeat(60)); };
const rel = (x, ref) => Math.abs(x / ref - 1);
const deg = Math.PI / 180, DAY = 86400;
const MU = 42828.37, z = ZONAL.mars, R = z.rJ2, rp = 3396 + 400;
// A pole off the frame's axes, as a planet's is in the ecliptic or EQJ.
const pole = unit([0.3, -0.4, 0.87]), e1 = unit(cross(pole, [0, 0, 1])), e2 = cross(pole, e1);
// A circular orbit at radius r, inclination inc, from u0 past the node (or
// in the equator from e1), at speed v.
const start = (r, inc, u0, v = Math.sqrt(MU / r)) => {
  const q = e2.map((x, i) => Math.cos(inc) * x + Math.sin(inc) * pole[i]), c = Math.cos(u0), s = Math.sin(u0);
  return { r: e1.map((x, i) => r * (c * x + s * q[i])), v: e1.map((x, i) => v * (-s * x + c * q[i])) };
};

header('CASE 1: an orbit in the equator (flownParking, equatorial)');
{
  // In the equator J2 pulls radially, mu/r^2 (1 + 3/2 J2 (R/r)^2) (zonal.js
  // addJ2 at z = 0, Curtis eq. (10.30)), so a circle there turns at
  // w = sqrt(mu (1 + 3/2 J2 (R/r)^2) / r^3) and keeps its shape.
  const w = Math.sqrt(MU * (1 + 1.5 * z.j2 * (R / rp) ** 2) / rp ** 3), s = start(rp, 0, 0.7, w * rp);
  const o = PP.flownParking({ mu: MU, j2: z.j2, R, pole, ...s });
  console.log(`  400 km over Mars in the equator: node rate ${o.nodeRate}, its angle round ${(o.uRate * DAY / deg).toFixed(6)} deg/d (circle in the field ${(w * DAY / deg).toFixed(6)}, ${rel(o.uRate, w).toExponential(2)} off), i ${o.i}`);
  check('equatorial: no node and no inclination, the angle round at the circle\'s rate in the field (to 1e-7, RK4 at 240 steps a turn)', o.equatorial && !o.retro && o.nodeRate === 0 && o.i === 0 && rel(o.uRate, w) < 1e-7);
  check('no node to measure its rate by crossings (flownNodeRate: null)', PP.flownNodeRate({ mu: MU, j2: z.j2, R, pole, ...s }) === null);
  // The other way round: retrograde, and its angle runs the same way in its
  // own frame.
  const b = PP.flownParking({ mu: MU, j2: z.j2, R, pole, r: s.r, v: s.v.map((x) => -x) });
  console.log(`  flown the other way: ${b.retro ? 'retrograde' : 'prograde'}, ${(b.uRate * DAY / deg).toFixed(6)} deg/d`);
  check('the same circle flown the other way: retrograde, the same rate (to 1e-7)', b.equatorial && b.retro && rel(b.uRate, w) < 1e-7);
}

header('CASE 2: from a state to the orbit and back (parkedAt)');
{
  let worst = 0;
  const cases = [[45, 30], [150.6, 200], [0, 75]].map(([i, u]) => {
    const s = start(rp, i * deg, u * deg), o = PP.flownParking({ mu: MU, j2: z.j2, R, pole, ...s }), p = PP.parkedAt(o, 0, rp, MU);
    const off = Math.max(norm(p.r.map((x, k) => x - s.r[k])) / rp, norm(p.v.map((x, k) => x - s.v[k])) / norm(s.v));
    worst = Math.max(worst, off);
    return `${i} deg from ${u} past the node ${off.toExponential(2)}`;
  });
  console.log(`  back at the start: ${cases.join(', ')}`);
  check('at dt = 0 the orbit gives back the state it was measured from, inclined, retrograde and equatorial (to 1e-14)', worst < 1e-14);
  // On the orbit later: the radius and speed of the circle, in the plane
  // turned rigidly (the inclination to the pole kept).
  const s = start(rp, 45 * deg, 0.5), o = PP.flownParking({ mu: MU, j2: z.j2, R, pole, ...s }), p = PP.parkedAt(o, 17 * DAY, rp, MU);
  const iLater = Math.acos(dot(unit(cross(p.r, p.v)), pole));
  console.log(`  17 d on: ${norm(p.r).toFixed(9)} km, ${norm(p.v).toFixed(9)} km/s, ${(iLater / deg).toFixed(9)} deg to the pole; the node ${((o.nodeRate * 17 * DAY) / deg).toFixed(3)} deg on`);
  check('17 days on: the circle\'s radius and speed (1e-9), its inclination kept (1e-9 deg)', rel(norm(p.r), rp) < 1e-9 && rel(norm(p.v), Math.sqrt(MU / rp)) < 1e-9 && Math.abs(iLater / deg - 45) < 1e-9);
}

header("CASE 3: the node's rate, two ways (flownParking, flownNodeRate, nodeRate)");
{
  // The same orbit flown ten turns: by its node at each step (flownParking)
  // and where it crosses the equator northward (flownNodeRate). Both are
  // the mean rate in the field, and near eq. (4.52)'s (Curtis Sec. 4.7) for
  // the circle at rp, within the J2 terms where it starts (journey.test.mjs
  // CASE 14: 0.15 to 0.6 % at 400 km over Mars).
  const rows = [[45, 0], [45, 90], [150.6, 30]].map(([i, u]) => {
    const s = start(rp, i * deg, u * deg), a = PP.flownParking({ mu: MU, j2: z.j2, R, pole, ...s }).nodeRate, b = PP.flownNodeRate({ mu: MU, j2: z.j2, R, pole, ...s }).rate;
    return { i, u, a, b, first: PP.nodeRate(MU, z.j2, R, rp, 0, i * deg) };
  });
  for (const q of rows) console.log(`  ${q.i} deg, from ${q.u} past the node: each step ${(q.a * DAY / deg).toFixed(4)} deg/d, by crossings ${(q.b * DAY / deg).toFixed(4)} (${(rel(q.a, q.b) * 100).toFixed(3)} % apart), eq. (4.52) ${(q.first * DAY / deg).toFixed(4)} (${(rel(q.b, q.first) * 100).toFixed(2)} % off)`);
  check('the two measures within 0.5 % of each other, and of eq. (4.52) within 1 %; westward when prograde, eastward when retrograde', rows.every((q) => rel(q.a, q.b) < 0.005 && rel(q.b, q.first) < 0.01 && Math.sign(q.b) === Math.sign(q.first) && (q.i < 90 ? q.b < 0 : q.b > 0)));
}

header('CASE 4: the plane turned about the pole (turnPlane, planeAngle)');
{
  const n = unit(cross(start(rp, 30 * deg, 0).r, start(rp, 30 * deg, 0).v)), m = PP.turnPlane(n, pole, 50 * deg);
  const nodeOf = (h) => { const q = cross(pole, h); return Math.atan2(dot(q, e2), dot(q, e1)); };
  let dn = nodeOf(m) - nodeOf(n);
  dn -= 2 * Math.PI * Math.round(dn / (2 * Math.PI));
  console.log(`  turned 50 deg: inclination ${(Math.acos(dot(n, pole)) / deg).toFixed(12)} to ${(Math.acos(dot(m, pole)) / deg).toFixed(12)} deg, node moved ${(dn / deg).toFixed(12)} deg`);
  check('the inclination kept and the node moved by the angle (1e-12)', Math.abs(dot(m, pole) - dot(n, pole)) < 1e-12 && Math.abs(dn - 50 * deg) < 1e-12);
  const inPlane = cross(n, pole), up = (a) => n.map((x, i) => Math.sin(a) * x + Math.cos(a) * unit(inPlane)[i]);
  const angles = [0, 30, 90].map((a) => PP.planeAngle(n, up(a * deg)) / deg);
  console.log(`  a direction 0, 30 and 90 deg out of the plane: ${angles.map((x) => x.toFixed(12)).join(', ')} deg`);
  check('planeAngle: 0 in the plane, the angle out of it, 90 along the normal (1e-9 deg)', [0, 30, 90].every((a, k) => Math.abs(angles[k] - a) < 1e-9));
}

console.log(failures ? `RESULT: ${failures} check(s) FAILED` : 'RESULT: all checks PASSED');
process.exit(failures ? 1 : 0);
