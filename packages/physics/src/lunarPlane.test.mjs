// packages/physics/src/lunarPlane.test.mjs
//
// lunarPlane.js on its own: the averaged plane and eccentricity of a low
// lunar orbit. journey.test.mjs CASE 15 and 16 hold them against the
// kernel's flights; here what the averaging must keep whatever the field:
// the normal stays a unit vector, the tides are traceless, J2 turns the
// eccentricity vector at Curtis's apsidal and nodal rates, and the plane's
// track has converged in its 12-hour steps (Curtis: Orbital Mechanics for
// Engineering Students, 4th ed.).

import './deNode.js';
import * as LP from './lunarPlane.js';
import { nodeRate } from './parkingPlane.js';
import { dot, cross, norm, unit } from './vec.js';

let failures = 0;
function check(name, ok) { console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}`); if (!ok) failures++; }
const header = (s) => { console.log('='.repeat(60)); console.log(s); console.log('='.repeat(60)); };
const deg = Math.PI / 180, DAY = 86400, DAY_MS = 86400e3;
const F = LP.GRAIL_FIELD, a = F.radius + 100, t0 = Date.parse('2027-03-01T00:00:00Z');
const normals = [[0.3, -0.5, 0.81], [0, 0, 1], [0.9, 0.1, -0.2], [-0.2, 0.97, 0.1]].map(unit);

header('CASE 1: the plane\'s rate keeps the normal a unit vector (moonPlaneRate, moonScene)');
{
  const sc = LP.moonScene(t0);
  const worst = Math.max(...normals.map((n) => { const d = LP.moonPlaneRate(n, a, sc); return Math.abs(dot(d, n)) / norm(d); }));
  const tr = sc.qt[0] + sc.qt[4] + sc.qt[8], size = Math.max(...sc.qt.map(Math.abs));
  console.log(`  100 km up, four planes: the rate along the normal ${worst.toExponential(2)} of its size; the tides' trace ${(tr / size).toExponential(2)} of their largest term`);
  check('dn/dt is across n (n x grad W: along it under 1e-12 of its size), and the tides\' quadrupole is traceless (under 1e-12)', worst < 1e-12 && Math.abs(tr / size) < 1e-12);
}

header('CASE 2: J2 turns the eccentricity vector (moonEccentricityRate)');
{
  // With the field's forcing off and the tides far away, de/dt is J2's
  // turn of e about the normal: the argument of periapsis' rate (Curtis eq.
  // (4.53)) plus the node's, cos i times eq. (4.52), at e = 0:
  //   (3/4) n J2 (R/a)^2 (3 cos^2 i - 1).
  const I = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], far = LP.makeScene(I, [1e12, 0, 0], [1e15, 0, 0]), none = { accel: () => [0, 0, 0] };
  const j2 = -F.C[2][0] * Math.sqrt(5), w = Math.sqrt(F.gm / a ** 3);
  const rows = [30, Math.acos(1 / Math.sqrt(3)) / deg, 63.4, 90, 140].map((iDeg) => {
    const i = iDeg * deg, n = [0, -Math.sin(i), Math.cos(i)], e = [0.01, 0, 0];
    const d = LP.moonEccentricityRate(e, n, a, far, { field: none, j2 });
    const apsis = -1.5 * w * j2 * (F.radius / a) ** 2 * (2.5 * Math.sin(i) ** 2 - 2), turn = apsis + Math.cos(i) * nodeRate(F.gm, j2, F.radius, a, 0, i);
    const want = cross(n, e).map((x) => turn * x);
    return { iDeg, got: dot(d, unit(cross(n, e))) / norm(e), turn, off: norm(d.map((x, k) => x - want[k])) / Math.max(norm(want), 1e-30) };
  });
  for (const q of rows) console.log(`  i ${q.iDeg.toFixed(2)} deg: e turns ${(q.got * DAY / deg).toFixed(6)} deg/d about the normal; eqs. (4.53) + cos i (4.52) ${(q.turn * DAY / deg).toFixed(6)} (${(Math.abs(q.got - q.turn) * DAY / deg).toExponential(2)} deg/d apart)`);
  check('J2\'s turn of e is Curtis\'s apsidal and nodal rates at every inclination, none at 54.74 deg, where 3 cos^2 i = 1 (to 1e-9 of it, or 1e-12 deg/d there)', rows.every((q) => q.off < 1e-9 || Math.abs(q.got - q.turn) * DAY / deg < 1e-12));
}

header('CASE 3: the plane\'s track (moonPlaneTrack)');
{
  // The doc's claim (lunarPlane.js): 12-hour steps give the 3-hour steps'
  // normal to 0.001 degrees over 90 days. 100 km up, at 60 degrees to the
  // Moon's equator, the whole field to degree 30.
  const n0 = unit([0.2, -0.85, 0.5]), to = t0 + 90 * DAY_MS;
  const coarse = LP.moonPlaneTrack({ n0, a, fromMs: t0, toMs: to }), fine = LP.moonPlaneTrack({ n0, a, fromMs: t0, toMs: to, stepH: 3 });
  let worst = 0, unitOff = 0;
  for (let d = 0; d <= 90; d += 5) { const p = coarse(t0 + d * DAY_MS), q = fine(t0 + d * DAY_MS); worst = Math.max(worst, Math.asin(Math.min(1, norm(cross(p, q))))); unitOff = Math.max(unitOff, Math.abs(norm(p) - 1)); }
  const moved = Math.acos(dot(coarse(to), n0)) / deg;
  console.log(`  over 90 days the plane moved ${moved.toFixed(3)} deg; 12-hour against 3-hour steps at most ${(worst / deg).toExponential(2)} deg apart; normals unit to ${unitOff.toExponential(2)}`);
  check('the 12-hour track within 0.001 deg of the 3-hour one over 90 days, its normals unit (1e-15), and it starts at n0', worst / deg < 1e-3 && unitOff < 1e-15 && norm(coarse(t0).map((x, k) => x - n0[k])) < 1e-15 && moved > 1);
}

header('CASE 4: the eccentricity over a stay (moonEccentricityTrack)');
{
  // From circular, 100 km up, near the equator (the Earth-to-Moon
  // arrivals' plane): the field's odd degrees raise e (journey.js: about
  // 0.004 a day there), and the mean periapsis comes down.
  const pole = LP.moonScene(t0).M[2], n0 = unit(pole.map((x, k) => x + [0.03, -0.04, 0][k])), to = t0 + 30 * DAY_MS, track = LP.moonPlaneTrack({ n0, a, fromMs: t0, toMs: to });
  const et = LP.moonEccentricityTrack({ track, a, toMs: to, ground: F.radius }), perDay = et.es[2] / (2 * et.dt / DAY_MS);
  const lowest = Math.min(...et.es.map((x) => a * (1 - x) - F.radius));
  console.log(`  ${(Math.acos(dot(n0, pole)) / deg).toFixed(1)} deg to the Moon's equator: e after a day ${perDay.toFixed(4)}, largest ${Math.max(...et.es).toFixed(4)}; lowest mean periapsis ${et.low.km.toFixed(1)} km up${et.fall !== null ? `, down after ${((et.fall - t0) / DAY_MS).toFixed(1)} d` : ', not down in 30 d'}`);
  check('it starts circular; the lowest mean periapsis is the track\'s own lowest, and a fall comes after the start', et.es[0] === 0 && Math.abs(et.low.km - Math.min(lowest, a - F.radius)) < 1e-9 && (et.fall === null || et.fall > t0));
  check('near the equator 100 km up, e grows by 0.002 to 0.008 a day at first (journey.js: about 0.004)', perDay > 0.002 && perDay < 0.008);
}

console.log(failures ? `RESULT: ${failures} check(s) FAILED` : 'RESULT: all checks PASSED');
process.exit(failures ? 1 : 0);
