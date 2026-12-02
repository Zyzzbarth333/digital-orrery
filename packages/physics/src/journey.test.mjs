// packages/physics/src/journey.test.mjs
//
// The journey planner's physics against textbook worked examples, then the
// journey itself: legs chained, flybys joined, options compared, and a
// journey flown by the n-body kernel reaching each waypoint.
//
// Reference: Curtis, Orbital Mechanics for Engineering Students, 4th ed.
// (Butterworth-Heinemann, 2020). Its chapter 4 (the node's J2 regression,
// Sec. 4.7), 6 (orbital manoeuvres), 8
// (interplanetary trajectories) and 13 (rocket vehicle dynamics: staging,
// chapter 11 in the 1st and 2nd editions). Examples are cited by that
// edition's numbers; the book rounds to four or five figures, so checks
// allow its last figure.

import './deNode.js';
import fs from 'node:fs';
import * as X from './transfers.js';
import { restrictedStaging, restrictedPayloadRatio, sizeLauncher, launchBudget, launcherFor, STAGE_TECH } from './staging.js';
import { LAUNCHERS } from './launchers.js';
import * as J from './journey.js';
import { propagate, lambert } from './orbital.js';
import { planFlight, flyJourney, flightTrouble, JOURNEY_CRAFT, JOURNEY_ENV } from './journeyFlight.js';
import * as F from './feasibility.js';
import * as PP from './parkingPlane.js';
import { withStop } from './remedies.js';
import * as LP from './lunarPlane.js';
import { ZONAL } from './bodies.js';
import { geopotential } from './geopotential.js';
import { bodyAxesEqj } from './orientation.js';
import { stepCraft } from './kernelHost.js';
import { nelderMead } from './trajsearch.js';
import { solarSystemBodies } from './bodies.js';
import { KERNEL_EPOCH_MS, createKernelHost, kernelSeconds } from './kernelHost.js';
import * as LD from './landing.js';
import { Craft } from './craft.js';
import { dot, cross, norm, unit } from './vec.js';

let failures = 0;
function check(name, ok) { console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}`); if (!ok) failures++; }
// node packages/physics/src/journey.test.mjs [case ...]: just those cases (5, 3b),
// or with --except all but those; every case by default. npm test runs it
// in parts side by side (scripts/test.mjs). header() says whether to run
// its case.
const args = process.argv.slice(2), except = args[0] === '--except', named = except ? args.slice(1) : args, seen = new Set();
const header = (s) => {
  const n = /^CASE (\w+):/.exec(s)[1];
  seen.add(n);
  if (named.length && named.includes(n) === except) return false;
  console.log('='.repeat(60)); console.log(s); console.log('='.repeat(60));
  return true;
};
const near = (x, ref, tol) => Math.abs(x - ref) <= tol;
const rel = (x, ref) => Math.abs(x / ref - 1);
const deg = Math.PI / 180, DAY = 86400, DAY_MS = 86400e3;
const MU_E = 398600;                                   // Curtis Table A.2

if (header('CASE 1: orbit changes about one body (Curtis chapter 6)')) {
  // Example 6.1: 480 by 800 km orbit, from perigee to a 16,000 km circle.
  const h = X.hohmannApse({ mu: MU_E, from: { rp: 6858, ra: 7178 }, rA: 6858, to: { rp: 22378, ra: 22378 }, rB: 22378 });
  const prop = 2000 * (1 - Math.exp(-h.total / (300 * 9.807e-3)));
  console.log(`  Ex 6.1: dvA ${h.dv1.toFixed(4)} (1.7225), dvB ${h.dv2.toFixed(4)} (1.3297), total ${h.total.toFixed(4)} km/s (3.0522), propellant ${prop.toFixed(1)} kg (1291.3)`);
  check('Ex 6.1: Hohmann from an elliptical orbit\'s perigee, both burns and the propellant', near(h.dv1, 1.7225, 1e-4) && near(h.dv2, 1.3297, 1e-4) && near(prop, 1291.3, 0.1));

  // Example 6.3: bi-elliptic 7,000 to 105,000 km via 210,000 km.
  const b = X.biElliptic(MU_E, 7000, 210000, 105000), hh = X.hohmannCircular(MU_E, 7000, 105000);
  console.log(`  Ex 6.3: bi-elliptic ${b.total.toFixed(4)} km/s in ${(b.tof / DAY).toFixed(2)} d (4.0285, 5.66); Hohmann ${hh.total.toFixed(4)} km/s in ${hh.tof.toFixed(0)} s (4.0463, 65,942)`);
  check('Ex 6.3: bi-elliptic and Hohmann delta-v and times', near(b.total, 4.0285, 1e-4) && near(b.tof / DAY, 5.66, 0.005) && near(hh.total, 4.0463, 1e-4) && near(hh.tof, 65942, 1));
  check('Ex 6.3: bi-elliptic beats Hohmann there', b.total < hh.total);
  // Fig. 6.8: below rC/rA = 11.94 Hohmann always wins; above 15.58 any rB beyond rC wins.
  const be11 = X.biEllipticBreakEven(MU_E, 7000, 7000 * 11.5), be16 = X.biEllipticBreakEven(MU_E, 7000, 7000 * 16), be13 = X.biEllipticBreakEven(MU_E, 7000, 7000 * 13);
  check('Fig. 6.8: no break-even below 11.94, rC itself above 15.58, a finite rB between', be11 === null && be16 === 7000 * 16 && be13 > 7000 * 13 && Number.isFinite(be13));

  // Example 6.4: chaser at perigee of a 6,800 by 13,600 km orbit, target 90 degrees ahead.
  const lead = X.timeSincePeriapsis(MU_E, 10200, 1 / 3, Math.PI / 2), p = X.phasing({ mu: MU_E, rp: 6800, ra: 13600, lead });
  console.log(`  Ex 6.4: t_AB ${lead.toFixed(1)} s (1495.7), T2 ${p.T2.toFixed(1)} s (8756.3), apogee ${p.rOther.toFixed(0)} km (11,564), total ${p.total.toFixed(4)} km/s (0.4970)`);
  check('Ex 6.4: phasing orbit period, apogee and total delta-v', near(lead, 1495.7, 0.1) && near(p.T2, 8756.3, 0.1) && near(p.rOther, 11564, 1) && near(p.total, 0.4970, 1e-4));

  // Example 6.5: GEO satellite 12 degrees west in three revolutions.
  const g = X.phasing({ mu: MU_E, rp: 42164, ra: 42164, lead: -(12 * deg) / 72.922e-6, revs: 3 });
  console.log(`  Ex 6.5: T2 ${g.T2.toFixed(0)} s (87,121), apogee ${g.rOther.toFixed(0)} km (42,788), total ${(g.total * 1000).toFixed(2)} m/s (22.52)`);
  check('Ex 6.5: GEO drift orbit and total delta-v', near(g.T2, 87121, 1) && near(g.rOther, 42788, 1) && near(g.total, 0.02252, 1e-5));

  // Examples 6.11 and 6.12: 300 km LEO at 28 degrees to GEO.
  const pc = X.hohmannPlaneChange(MU_E, 6678, 42164, 28 * deg);
  console.log(`  Ex 6.11: plane change at GEO ${pc.atEnd.total.toFixed(4)} (4.2449), in LEO ${pc.atStart.total.toFixed(4)} (6.3910); Ex 6.12: best split ${(pc.split / deg).toFixed(4)} deg (2.1751), ${pc.total.toFixed(4)} km/s (4.2207)`);
  check('Ex 6.11: the plane change done at either end', near(pc.atEnd.total, 4.2449, 3e-4) && near(pc.atStart.total, 6.3910, 3e-4));
  check('Ex 6.12: the best split of the plane change and its total', near(pc.split / deg, 2.1751, 2e-3) && near(pc.total, 4.2207, 2e-4));
  check('a pure plane change is 2 v sin(di/2), and combined with no turn it is the speed change', near(X.planeChangeDv(7.5, 60 * deg), 7.5, 1e-12) && near(X.combinedDv(3, 4, 0), 1, 1e-12));
}

if (header('CASE 2: between planets (Curtis chapter 8)')) {
  const muS = 132.71e9, RE = 149.6e6, RM = 227.9e6, nE = 2 * Math.PI / 365.26, nM = 2 * Math.PI / 687.99;
  // Ex 8.1 prints 777.9 d, but its own periods give 778.65 d, the figure
  // Ex 8.2 then uses (its wait time is 778.65 N - 324.85 d).
  console.log(`  Ex 8.1: synodic period of Mars ${X.synodicPeriod(365.26, 687.99).toFixed(2)} d (778.65, as Ex 8.2 uses it)`);
  check('Ex 8.1: synodic period', near(X.synodicPeriod(365.26, 687.99), 778.65, 0.005));
  const w = X.hohmannWindow(muS, RE, RM, { n1: nE / DAY, n2: nM / DAY }), back = X.hohmannWindow(muS, RM, RE, { n1: nM / DAY, n2: nE / DAY });
  const atArrival = nE * w.tof / DAY - Math.PI;                           // Earth ahead of Mars when it arrives
  const wait = X.windowWait(atArrival, back.phase0, back.n1, back.n2) / DAY;
  console.log(`  Ex 8.2: flight ${(w.tof / DAY).toFixed(2)} d (258.8), departure phase ${(w.phase0 / deg).toFixed(2)} deg (44.57), wait at Mars ${wait.toFixed(1)} d (453.8)`);
  check('Ex 8.2: Hohmann flight time, phase angle and the wait for the way home', near(w.tof / DAY, 258.8, 0.05) && near(w.phase0 / deg, 44.57, 0.02) && near(wait, 453.8, 0.2));

  // Example 8.4: Earth to Mars from a 300 km parking orbit.
  const vinf = Math.sqrt(1.327e11 / RE) * (Math.sqrt(2 * RM / (RE + RM)) - 1), dv = X.departureDv(vinf, 398600, 6678);
  console.log(`  Ex 8.4: v_inf ${vinf.toFixed(3)} (2.943), dv ${dv.toFixed(3)} km/s (3.590), beta ${(X.departureBeta(vinf, 398600, 6678) / deg).toFixed(2)} deg (29.16)`);
  check('Ex 8.4: departure excess speed, burn and periapsis angle', near(vinf, 2.943, 5e-4) && near(dv, 3.590, 5e-4) && near(X.departureBeta(vinf, 398600, 6678) / deg, 29.16, 0.01));

  // Example 8.5: the cheapest capture at Mars into a 7-hour orbit.
  const va = Math.sqrt(1.327e11 / RM) * (1 - Math.sqrt(2 * RE / (RE + RM))), a7 = Math.cbrt(42830 * (7 * 3600 / (2 * Math.PI)) ** 2), e7 = 2 * 42830 / (a7 * va * va) - 1;
  const oc = X.optimalCapture(va, 42830, e7), aim = X.aimingRadius(oc.rp, va, 42830);
  console.log(`  Ex 8.5: v_inf ${va.toFixed(3)} (2.648), e ${e7.toFixed(4)} (0.3833), dv ${oc.dv.toFixed(3)} km/s (1.470), rp ${oc.rp.toFixed(0)} km (5447), aiming radius ${aim.toFixed(0)} km (9809)`);
  check('Ex 8.5: optimal capture delta-v, periapsis and aiming radius', near(va, 2.648, 5e-4) && near(e7, 0.3833, 2e-4) && near(oc.dv, 1.470, 5e-4) && near(oc.rp, 5447, 2) && near(aim, 9809, 2));

  // Example 8.6: a Venus flyby, 300 km periapsis; the dark-side and sunlit approaches.
  const vin = [37.51 - 35.02, 2.782, 0], muV = 324900, rp = 6352;
  const dark = X.flyby({ vinfIn: vin, mu: muV, rp, normal: [0, 0, 1] }), lit = X.flyby({ vinfIn: vin, mu: muV, rp, normal: [0, 0, -1] });
  const V2d = norm([35.02 + dark.vinfOut[0], dark.vinfOut[1], 0]), V2l = norm([35.02 + lit.vinfOut[0], lit.vinfOut[1], 0]);
  console.log(`  Ex 8.6: v_inf ${norm(vin).toFixed(3)} (3.733), turn ${(dark.delta / deg).toFixed(1)} deg (103.6), aiming radius ${dark.aim.toFixed(0)} km (18,340), speed after ${V2d.toFixed(2)} km/s dark side (31.78), ${V2l.toFixed(2)} sunlit (37.27)`);
  check('Ex 8.6: turn angle, aiming radius and the speed after, dark side and sunlit', near(dark.delta / deg, 103.6, 0.05) && rel(dark.aim, 18340) < 5e-4 && near(V2d, 31.78, 0.01) && near(V2l, Math.hypot(37.14, 3.074), 0.01));

  // Examples 8.9 and 8.10: departure from 180 km and a 48-hour capture at Mars.
  const a48 = Math.cbrt(42830 * (48 * 3600 / (2 * Math.PI)) ** 2), cap = X.captureDv(2.8852, 42830, 3680, 1 - 3680 / a48);
  console.log(`  Ex 8.9: departure ${X.departureDv(3.1651, 398600, 6558).toFixed(3)} km/s (3.674); Ex 8.10: capture ${cap.toFixed(4)} km/s (0.9382)`);
  check('Ex 8.9 and 8.10: departure and capture burns', near(X.departureDv(3.1651, 398600, 6558), 3.674, 1e-3) && near(cap, 0.9382, 1e-4));

  // Example 8.8: Earth (7 Nov 1996) to Mars (12 Sep 1997). Curtis takes the
  // planets from his Algorithm 8.1 (mean elements); this uses DE442 and
  // astronomy-engine, so the excess speeds agree to his ephemeris's accuracy.
  const L = J.solveLeg({ body: 'earth', kind: 'orbit', altKm: 180 }, { body: 'mars', kind: 'orbit', altKm: 300 }, Date.parse('1996-11-07T00:00:00Z'), Date.parse('1997-09-12T00:00:00Z'));
  console.log(`  Ex 8.8: v_inf departure ${norm(L.vinfDep).toFixed(4)} (3.1656), arrival ${norm(L.vinfArr).toFixed(4)} km/s (2.8852)`);
  check('Ex 8.8: the Lambert leg\'s excess speeds within 0.5 % of the book', rel(norm(L.vinfDep), 3.1656) < 5e-3 && rel(norm(L.vinfArr), 2.8852) < 5e-3);

  // B-plane: the aim point that bPlane gives turns the flyby back into the same hyperbola.
  const vi = [3, -8, 1.1], ax = [0.3, 0.2, 0.93], k = [vi[1] * ax[2] - vi[2] * ax[1], vi[2] * ax[0] - vi[0] * ax[2], vi[0] * ax[1] - vi[1] * ax[0]];
  const vo = X.rotate(vi, k.map((x) => x / norm(k)), 0.6), muE = 398600.4;
  const rpW = (muE / norm(vi) ** 2) * (1 / Math.sin(0.3) - 1);         // the periapsis whose turn is 0.6 rad (Curtis 8.75)
  const bp = X.bPlane(vi, vo, rpW, muE), back2 = X.flybyFromB({ vinfIn: vi, mu: muE, bT: bp.bT, bR: bp.bR });
  const dirErr = Math.acos(Math.min(1, (back2.vinfOut[0] * vo[0] + back2.vinfOut[1] * vo[1] + back2.vinfOut[2] * vo[2]) / (norm(vo) * norm(back2.vinfOut))));
  check('B-plane: the aim point gives back the periapsis and the outgoing direction', rel(back2.rp, rpW) < 1e-9 && dirErr < 1e-9);
  const pf = X.poweredFlyby({ vinfIn: vi, vinfOut: vo, mu: muE, rpMin: 6378 });
  check('a flyby needing no burn: equal speeds and a turn its periapsis gives cost nothing', rel(pf.rp, rpW) < 1e-6 && pf.dv < 1e-9 && !pf.tooTight);
}

if (header('CASE 3: staging (Curtis chapter 13)')) {
  const c = { isp: 350, eps: 0.15, g0: 9.81 };
  const v1 = restrictedStaging({ n: 1, ...c, payloadRatio: 0.05 }), v2 = restrictedStaging({ n: 2, ...c, payloadRatio: 0.05 }), v3 = restrictedStaging({ n: 3, ...c, payloadRatio: 0.05 });
  console.log(`  Ex 13.4 and 13.5: burnout ${(v1 / 1000).toFixed(3)}, ${(v2 / 1000).toFixed(3)}, ${(v3 / 1000).toFixed(3)} km/s for 1, 2, 3 stages (5.657, 7.407, 7.928)`);
  check('Ex 13.4 and 13.5: restricted staging, burnout speed for 1, 2 and 3 stages', near(v1, 5657, 1) && near(v2, 7407, 1) && near(v3, 7928, 1));
  check('the payload ratio that a burnout speed allows inverts it', rel(restrictedPayloadRatio({ n: 3, ...c, dv: v3 }), 0.05) < 1e-12);
  // The Lagrange multiplier optimum for identical stages is the restricted
  // vehicle: the same 200,000 kg and stage masses as the book's.
  const s2 = sizeLauncher({ dv: v2, payload: 10000, booster: c, maxStages: 2, g0: 9.81 }).options[1];
  const s3 = sizeLauncher({ dv: v3, payload: 10000, booster: c, maxStages: 3, g0: 9.81 }).options[2];
  console.log(`  Ex 13.4(b): liftoff ${s2.liftoff.toFixed(0)} kg (200,000), dry ${s2.stages.map((s) => s.dry.toFixed(0)).join(', ')} (23,292, 5208), propellant ${s2.stages.map((s) => s.prop.toFixed(0)).join(', ')} (131,990, 29,513)`);
  console.log(`  Ex 13.5: dry ${s3.stages.map((s) => s.dry.toFixed(0)).join(', ')} (18,948, 6980, 2572), propellant ${s3.stages.map((s) => s.prop.toFixed(0)).join(', ')} (107,370, 39,556, 14,573)`);
  check('Ex 13.4(b): the optimum two-stage stack is the book\'s restricted one (to its five figures)', rel(s2.liftoff, 200000) < 1e-6 && [23292, 5208].every((x, i) => near(s2.stages[i].dry, x, 1)) && [131990, 29513].every((x, i) => near(s2.stages[i].prop, x, 5)));
  check('Ex 13.5: and the three-stage one', [18948, 6980, 2572].every((x, i) => near(s3.stages[i].dry, x, 1)) && [107370, 39556, 14573].every((x, i) => near(s3.stages[i].prop, x, 5)));
  // Picking a stage count: a job beyond one stage's limit, the lightest
  // within 10 % chosen with the fewest stages.
  const L = sizeLauncher({ dv: 13000, payload: 5000, booster: STAGE_TECH.storable, upper: STAGE_TECH.hydrolox, maxStages: 4 });
  const ok = L.options.filter((o) => o.feasible), light = Math.min(...ok.map((o) => o.liftoff));
  console.log(`  13 km/s, 5 t payload: ${L.options.map((o) => (o.feasible ? `${o.n} stages ${(o.liftoff / 1000).toFixed(0)} t` : `${o.n} stage cannot`)).join('; ')}; pick ${L.pick.n}`);
  check('a single stage cannot do 13 km/s with these; the pick is within 10 % of the lightest with the fewest stages', !L.options[0].feasible && L.pick.liftoff <= light * 1.1 && ok.every((o) => o.n >= L.pick.n || o.liftoff > light * 1.1));
  check('each stage\'s delta-v adds up to the job', ok.every((o) => near(o.stages.reduce((a, s) => a + s.dv, 0), 13000, 1e-6)));
  const B = launchBudget({ journeyDv: 3600, h: 200e3, lat: 28.5, az: 90, losses: 1500 });
  // To a 200 km orbit due east from 28.5 deg: 7,784 m/s circular, less the
  // Earth's 408 m/s, plus 1,500 m/s of losses.
  console.log(`  launch budget: ${B.toOrbit.toFixed(0)} m/s to orbit (8,876) + 3,600 = ${B.total.toFixed(0)} m/s`);
  check('the launch budget is the climb to orbit plus the journey', near(B.total, B.toOrbit + 3600, 1e-9) && near(B.toOrbit, 8876, 2));
}

if (header('CASE 3b: real launchers against a job (launchers.js)')) {
  // Each launcher's own published job, as a delta-v budget (the climb with
  // 1.5 km/s of losses, then any departure), against its stack by the
  // rocket equation with vacuum Isp.
  const sv = LAUNCHERS.find((l) => l.key === 'saturn-v'), f9 = LAUNCHERS.find((l) => l.key === 'falcon-9'), el = LAUNCHERS.find((l) => l.key === 'electron');
  const apollo = launchBudget({ journeyDv: 3130, h: 185e3, lat: 28.6, az: 72 });
  const a = launcherFor(sv, { payload: sv.payload * 1000, dv: apollo.total });
  console.log(`  Saturn V, Apollo 11's ${sv.payload} t to a 185 km orbit and on to the Moon (TLI 3.13 km/s): needs ${(apollo.total / 1000).toFixed(2)}, gives ${(a.dv / 1000).toFixed(2)} km/s; at most ${(a.maxPayload / 1000).toFixed(1)} t`);
  check('Saturn V can fly Apollo 11\'s job with its payload, and not by a wide margin (under 1.5 km/s spare)', a.can && a.margin < 1500);
  const leo = launchBudget({ journeyDv: 0, h: 200e3, lat: 28.5, az: 90 }), b = launcherFor(f9, { payload: f9.payload * 1000, dv: leo.total });
  console.log(`  Falcon 9 expendable, its ${f9.payload} t to 200 km: needs ${(leo.total / 1000).toFixed(2)}, gives ${(b.dv / 1000).toFixed(2)} km/s`);
  check('Falcon 9 expendable reaches low orbit with its published payload, within 1 km/s', b.can && b.margin < 1000);
  const sso = launchBudget({ journeyDv: 0, h: 500e3, lat: -39.3, az: 190 }), c = launcherFor(el, { payload: el.payload * 1000, dv: sso.total });
  // Electron's 0.3 t in launchers.js includes its Curie kick stage, which
  // in fact burns to finish the orbit; here it rides as payload, so the
  // stack comes out just short (the ROCKET tab's ascent reaches 181 km).
  console.log(`  Electron, 300 kg (kick stage included) to 500 km from Mahia: needs ${(sso.total / 1000).toFixed(2)}, gives ${(c.dv / 1000).toFixed(2)} km/s`);
  check('Electron comes within 0.1 km/s of its job with the kick stage carried as payload', Math.abs(c.margin) < 100);
  check('the most payload for a job is where the delta-v just meets it', Math.abs(launcherFor(sv, { payload: a.maxPayload, dv: apollo.total }).margin) < 1);
  check('no payload at all when even an empty stack falls short (Electron to Mars and back)', launcherFor(el, { payload: 1000, dv: 16556 }).maxPayload === 0);
}

J.registerSmallBodies(JSON.parse(fs.readFileSync(new URL('../../../public/data/smallbodies.json', import.meta.url))).named);
const D = (s) => Date.parse(s);
// Mariner 10's journey (NASA's mission dates): Earth to Venus to Mercury.
const MARINER10 = { start: { body: 'earth', kind: 'orbit', altKm: 200, dateMs: D('1973-11-03T17:45:00Z') }, waypoints: [
  { id: 1, body: 'venus', kind: 'flyby', altKm: 5768, dateMs: D('1974-02-05T17:01:00Z') },
  { id: 2, body: 'mercury', kind: 'flyby', altKm: 703, dateMs: D('1974-03-29T20:47:00Z') }] };
const MOON_TRIP = { start: { body: 'earth', kind: 'orbit', altKm: 200, dateMs: D('2026-12-01T00:00:00Z') }, waypoints: [
  { id: 1, body: 'moon', kind: 'orbit', altKm: 100, stayDays: 3, dateMs: D('2026-12-05T00:00:00Z') },
  { id: 2, body: 'earth', kind: 'land', altKm: 120, dateMs: D('2026-12-12T00:00:00Z') }] };
if (header('CASE 4: a journey of several legs, chained')) {
  const s = J.solveJourney(MARINER10), fb = s.flybys[0];
  console.log(`  Mariner 10: leave Earth ${s.legs[0].depDv.toFixed(3)} km/s, at Venus v_inf in ${norm(s.legs[0].vinfArr).toFixed(3)}, out ${norm(s.legs[1].vinfDep).toFixed(3)} km/s, turn ${(fb.delta / deg).toFixed(1)} deg, powered ${(fb.dv * 1000).toFixed(1)} m/s`);
  check('each leg leaves where and when the last arrived (a flyby: at once)', s.legs[1].depMs === s.legs[0].arrMs && s.legs[1].from === s.legs[0].to);
  check('the flyby joins the legs: in and out excess speeds within 1 % (a real assist)', rel(norm(s.legs[1].vinfDep), norm(s.legs[0].vinfArr)) < 0.01);
  check('the assist turns the excess velocity for under 50 m/s of burn', fb.dv < 0.05 && fb.delta > 20 * deg);
  const t = J.solveJourney(MOON_TRIP);
  console.log(`  Earth orbit, Moon orbit 3 days, home: ${t.burns.map((b) => `${b.label} ${b.dv.toFixed(3)}`).join('; ')}; total ${t.totalDv.toFixed(3)} km/s over ${t.durationDays.toFixed(1)} d`);
  check('a stay: the next leg leaves 3 days after the arrival', t.legs[1].depMs === t.legs[0].arrMs + 3 * DAY_MS);
  check('the total is the sum of every burn; home through the air costs nothing', near(t.totalDv, t.burns.reduce((a, b) => a + b.dv, 0), 1e-12) && t.legs[1].arrDv === 0);
  // An orbit change sets its own arrival; later dates keep their spacing.
  const geo = J.solveJourney({ start: { body: 'earth', kind: 'orbit', altKm: 300, dateMs: D('2026-12-01T00:00:00Z') }, waypoints: [
    { id: 1, body: 'earth', kind: 'orbit', altKm: 35786, stayDays: 1, dateMs: D('2026-12-01T00:00:00Z') },
    { id: 2, body: 'moon', kind: 'orbit', altKm: 100, dateMs: D('2026-12-08T00:00:00Z') }] });
  const hz = X.hohmannCircular(J.bodyInfo('earth').mu, J.bodyInfo('earth').radius + 300, J.bodyInfo('earth').radius + 35786);
  check('an orbit change is a Hohmann transfer, arriving after its own flight time', near(geo.legs[0].depDv + geo.legs[0].arrDv, hz.total, 1e-12) && near((geo.legs[0].arrMs - geo.legs[0].depMs) / 1000, hz.tof, 1e-3));
  check('and the waypoints after it move with it', near(geo.stops[2].arrMs - D('2026-12-08T00:00:00Z'), geo.legs[0].arrMs - D('2026-12-01T00:00:00Z'), 1));
  // The options for a leg, compared.
  const em = { start: { body: 'earth', kind: 'orbit', altKm: 200, dateMs: D('2026-11-01T00:00:00Z') }, waypoints: [{ id: 1, body: 'mars', kind: 'orbit', altKm: 400, dateMs: D('2027-08-20T00:00:00Z') }] };
  const o = J.legOptions(em, 0), by = (t) => o.options.find((x) => x.type === t);
  console.log(`  Earth to Mars: ${o.options.map((x) => `${x.type} ${x.dv.toFixed(3)} km/s ${x.tofDays.toFixed(0)} d`).join('; ')}`);
  check('every option for a Mars leg is there: Lambert, Hohmann, bi-elliptic, plane change, porkchop', ['lambert', 'hohmann', 'bielliptic', 'planechange', 'porkchop'].every((t) => by(t)));
  check('the porkchop optimum costs no more than the leg as scheduled', by('porkchop').dv <= by('lambert').dv + 1e-9);
  check('bi-elliptic is not flagged for Mars (ratio 1.5)', by('bielliptic').beatsHohmann === false);
  check('the plane change costs more than the coplanar Hohmann transfer', by('planechange').dv > by('hohmann').dv);
  const em2 = J.applyOption(em, 0, by('porkchop')), s2 = J.solveJourney(em2);
  check('choosing the porkchop optimum re-times the leg to it', near(s2.legs[0].depMs, by('porkchop').depMs, 1) && near(s2.legs[0].depDv + s2.legs[0].arrDv, by('porkchop').dv, 1e-6));
  const far = J.legOptions({ start: { body: 'earth', kind: 'orbit', altKm: 629, dateMs: D('2026-12-01T00:00:00Z') }, waypoints: [{ id: 1, body: 'earth', kind: 'orbit', altKm: 98629, dateMs: D('2026-12-01T00:00:00Z') }] }, 0);
  check('bi-elliptic flagged where it beats Hohmann (Earth orbits 7,000 to 105,000 km)', far.options.find((x) => x.type === 'bielliptic').beatsHohmann === true);
  // The planets' moons (moons.js): a planet's orbit to its moon, and one
  // moon to another, about Jupiter.
  const jov = J.solveJourney({ start: { body: 'earth', kind: 'orbit', altKm: 200, dateMs: D('2030-01-01T00:00:00Z') }, waypoints: [
    { id: 1, body: 'jupiter', kind: 'orbit', altKm: 500000, stayDays: 10, dateMs: D('2032-09-01T00:00:00Z') },
    { id: 2, body: 'europa', kind: 'orbit', altKm: 200, stayDays: 5, dateMs: D('2032-09-14T00:00:00Z') },
    { id: 3, body: 'ganymede', kind: 'orbit', altKm: 200, dateMs: D('2032-09-22T00:00:00Z') }] });
  console.log(`  Jupiter orbit to Europa, then Ganymede: ${jov.legs.slice(1).map((l) => `${l.geometry} about ${l.central}, ${(l.depDv + l.arrDv).toFixed(3)} km/s`).join('; ')}`);
  check('Jupiter\'s moons as waypoints: legs about Jupiter, from its orbit and between its moons', jov.ok && jov.legs[1].geometry === 'fromCentral' && jov.legs[2].geometry === 'between' && jov.legs.slice(1).every((l) => l.central === 'jupiter'));
  const eu = J.relState('europa', 'jupiter', D('2032-09-14T00:00:00Z'));
  check('Europa about Jupiter: at its distance and speed (671,000 km, 13.7 km/s)', Math.abs(norm(eu.r) / 671100 - 1) < 0.01 && Math.abs(norm(eu.v) / 13.74 - 1) < 0.02);
  const sb = J.solveJourney({ start: { body: 'earth', kind: 'orbit', altKm: 200, dateMs: D('2027-01-01T00:00:00Z') }, waypoints: [{ id: 1, body: 'sb:433', kind: 'orbit', altKm: 20, dateMs: D('2027-09-01T00:00:00Z') }] });
  check('a small body as a waypoint (433 Eros): solved, its capture a rendezvous', sb.ok && rel(sb.legs[0].arrDv, norm(sb.legs[0].vinfArr)) < 1e-3);
}

if (header('CASE 5: journeys flown by the n-body kernel')) {
  // The capture burn (landing.js designCapture, planCapture), two-body: from
  // the periapsis of a 2,026 m/s capture 400 km over Mars at 20 m/s^2.
  // Impulsive, it is vp - sqrt(mu / rp) (Curtis Eq. 8.58); held retrograde
  // from the periapsis for its 101 s it ends eccentric; steered in two
  // halves it ends circular, never below the periapsis (no braking before
  // it lowers the path).
  {
    const mu = J.bodyInfo('mars').mu, R = J.bodyInfo('mars').radius, rp = R + 400, vc = Math.sqrt(mu / rp), vp = vc + 2.026, r = [rp, 0, 0], v = [0, vp, 0];
    const quick = LD.designCapture({ r, v, mu, R, rc: rp, accel: 2, dt: 0.001 });
    console.log(`  at 2 km/s^2 (1 s): ${(quick.dv * 1000).toFixed(2)} m/s against the impulse ${(quick.impulsive * 1000).toFixed(2)}`);
    check('a near-impulsive capture costs Curtis Eq. 8.58\'s vp - sqrt(mu / rp), to 0.01 %', rel(quick.dv, vp - vc) < 1e-4 && near(quick.impulsive, vp - vc, 1e-12));
    const st = LD.designCapture({ r, v, mu, R, rc: rp, accel: 0.02 }), pc = LD.planCapture({ r, v, mu, R, rc: rp, accel: 0.02 });
    let x = { r, v }; for (let t = 0; t < 101.3; t += 0.1) { const h = Math.min(0.1, 101.3 - t), rn = Math.hypot(...x.r), vn = Math.hypot(...x.v), a = x.r.map((q, i) => -mu * q / rn ** 3 - 0.02 * x.v[i] / vn); x = { r: x.r.map((q, i) => q + h * x.v[i] + 0.5 * h * h * a[i]), v: x.v.map((q, i) => q + h * a[i]) }; }
    const rr = Math.hypot(...x.r), v2 = x.v.reduce((q, y) => q + y * y, 0), rv = x.r.reduce((q, y, i) => q + y * x.v[i], 0), eRetro = Math.hypot(...x.r.map((q, i) => ((v2 - mu / rr) * q - rv * x.v[i]) / mu));
    console.log(`  held retrograde from the periapsis: e ${eRetro.toFixed(3)}; steered into ${rp.toFixed(1)} km: ${(st.dv * 1000).toFixed(1)} m/s, pitch ${st.pitch.map((q) => (q / deg).toFixed(1)).join(' then ')} deg, e ${st.e.toExponential(1)}, lowest ${(st.rMin - rp).toFixed(2)} km; the cheapest way in (planCapture): into ${pc.rs.toFixed(1)} km for ${(pc.dv * 1000).toFixed(1)}, Hohmann ${(pc.hohmann.total * 1000).toFixed(2)}, ${(pc.total * 1000).toFixed(1)} m/s`);
    check('held retrograde from the periapsis, the orbit ends eccentric (e over 0.03); steered, circular at the radius (e under 1e-6, a to 10 m), never more than 200 m below the periapsis, for under 1 % over the impulse', eRetro > 0.03 && st.e < 1e-6 && near(st.a, rp, 0.01) && st.rMin > rp - 0.2 && st.dv < 1.01 * (vp - vc));
    check('the cheapest way in: a circular orbit near the periapsis and the Hohmann transfer to it (Curtis 6.2), cheaper than holding the radius in the burn, under 0.6 % over the impulse', near(pc.total, pc.dv + X.hohmannCircular(mu, pc.rs, rp).total, 1e-12) && pc.total < st.dv && pc.total < 1.006 * (vp - vc));
  }
  const sys = solarSystemBodies({ epochMs: KERNEL_EPOCH_MS });
  const fly = (name, j) => {
    const f = flyJourney(sys, planFlight(J.solveJourney(j)));
    for (const a of f.arrivals) console.log(`  ${name}: ${J.bodyInfo(a.body).name} ${a.central ? `${a.missKm.toFixed(1)} km from the aimed point` : `closest ${a.closest.toFixed(0)} km from its centre, planned ${a.plannedRp.toFixed(0)}: ${a.missKm.toFixed(1)} km off`}`);
    for (const c of f.captures) console.log(`  ${name}: captured at ${J.bodyInfo(c.body).name} for ${(c.dv * 1000).toFixed(0)} m/s (impulsive ${(c.impulsive * 1000).toFixed(0)}), mean a ${c.a?.toFixed(1)} km for ${c.rc.toFixed(1)}, e ${c.e?.toFixed(4)}`);
    return f;
  };
  // Tolerances: a planet's periapsis within 20 km of plan; the Moon's, whose
  // approach Earth's pull bends, within 50 km; home to Earth within 10 km of
  // the aimed point. Patched conics are the plan, the kernel the truth: the
  // aimed corrections and the periapsis trims close the gap.
  const m = fly('Mariner 10', MARINER10);
  check('Mariner 10: Venus and Mercury periapses within 20 km of plan, no impact', !m.impact && m.arrivals.length === 2 && m.arrivals.every((a) => a.missKm < 20));
  const em = fly('Earth to Mars', { start: { body: 'earth', kind: 'orbit', altKm: 200, dateMs: D('2026-11-01T00:00:00Z') }, waypoints: [{ id: 1, body: 'mars', kind: 'orbit', altKm: 400, dateMs: D('2027-08-20T00:00:00Z') }] });
  check('Earth to Mars: captured within 20 km of the planned periapsis, and stays up', !em.impact && em.arrivals[0].missKm < 20);
  const fr = fly('Free return', { start: { body: 'earth', kind: 'orbit', altKm: 200, dateMs: D('2026-12-01T00:00:00Z') }, waypoints: [
    { id: 1, body: 'moon', kind: 'flyby', altKm: 250, dateMs: D('2026-12-05T00:00:00Z') }, { id: 2, body: 'earth', kind: 'land', altKm: 120, dateMs: D('2026-12-09T00:00:00Z') }] });
  check('round the Moon and home: the flyby within 50 km, home within 10 km', fr.arrivals[0].missKm < 50 && fr.arrivals[1].missKm < 10);
  const mt = fly('Moon and back', MOON_TRIP);
  check('Earth orbit, Moon orbit for 3 days, home: the Moon within 50 km, home within 10 km, no impact on the way', mt.arrivals[0].missKm < 50 && mt.arrivals[1].missKm < 10 && (!mt.impact || mt.impact.body === 'earth'));
  // A year in Mars orbit, then home: Mars's J2 turns the parking orbit's
  // plane (about 10 degrees a day at 400 km), so the departure waits for it
  // to hold the way out, re-solving that way for the later date.
  const rt = { start: { body: 'earth', kind: 'orbit', altKm: 200, dateMs: D('2026-11-01T00:00:00Z') }, waypoints: [
    { id: 1, body: 'mars', kind: 'orbit', altKm: 400, stayDays: 364, dateMs: D('2027-09-07T00:00:00Z') },
    { id: 2, body: 'earth', kind: 'land', altKm: 120, dateMs: D('2029-08-10T00:00:00Z') }] };
  const rts = J.solveJourney(rt), rtf = fly('Mars and back', rt);
  const dep = rtf.log.find((l) => l.startsWith('depart mars'));
  console.log(`  Mars and back: ${dep}; corrections ${(rtf.correctionsDv * 1000).toFixed(0)} m/s (the plan's leave-Mars burn ${(rts.legs[1].depDv * 1000).toFixed(0)} m/s)`);
  check('a year at Mars, then home: Mars within 20 km, Earth within 50 km, corrections under 250 m/s', rtf.arrivals[0].missKm < 20 && rtf.arrivals[1].missKm < 50 && rtf.correctionsDv < 0.25);
  // The capture ends circular at the planned radius, as the plan prices it
  // (journeyFlight.js: steered, then a Hohmann transfer on the mean radius),
  // within 1.5 % of the impulse; held retrograde it left e 0.046, and the
  // departure a year on cost 3.8 % over the plan.
  const cap = rtf.captures[0];
  check('the capture at Mars: e under 0.005 over the orbit, the mean radius within 1 km of the planned 3,790, for within 1.5 % of the impulse', cap && cap.e < 0.005 && Math.abs(cap.a - cap.rc) < 1 && cap.dv < 1.015 * cap.impulsive);
  check('and the departure from the turned orbit within 2 % of the plan\'s burn in the plane', (() => { const m = /mars: (\d+) m\/s/.exec(dep ?? ''); return m && Number(m[1]) < 1.02 * rts.legs[1].plane.inPlaneDv * 1000; })());
  // The plan prices the plane (journeyPlane.js planeAt; docs/physics/journey.md#the-parking-orbits-plane):
  // on the planned day, out of the plane; and what the flight does, waiting
  // for it (planeOption's flight), against what it flew. The capture leaves
  // the orbit circular at the planned mean radius, the plan's trial orbit is
  // at that mean radius too, and the trims at the approach aim the node for
  // the planned day (the plane through the kernel's way in and the way out
  // was 0.5 degrees steeper than the plan's, its node 0.3 % faster, 11
  // degrees over the year, and these were 3.5 % and 4.3 %). Tolerances: the
  // node aimed to 0.01 degree for under 1 m/s; the wait within half a day
  // and its burn within 1 %; the planned day's burn within 1 %.
  const pl = rts.legs[1].plane, po = J.planeOption(rt, 1, { sol: rts });
  const flown = /mars: (\d+) m\/s, ([\d.]+) h after the planned time(?: \((\d+) m\/s on the planned day\))?/.exec(dep ?? '');
  const flownDv = Number(flown?.[1]) / 1000, flownWait = Number(flown?.[2]) / 24, flownOnDay = Number(flown?.[3]) / 1000;
  const trims = rtf.log.filter((l) => l.startsWith('trim at mars')), trimDv = trims.reduce((q, l) => q + Number(/: ([\d.]+) m\/s/.exec(l)[1]), 0) / 1000;
  const nodeOff = Number(/node on the planned day [-\d.]+ to ([-\d.]+) deg/.exec(trims.at(-1) ?? '')?.[1] ?? NaN);
  console.log(`  the trims at Mars: ${(trimDv * 1000).toFixed(2)} m/s, the node on the planned day ${nodeOff.toFixed(3)} deg off the plan's`);
  check('the trims at Mars aim the node for the planned day: within 0.01 deg of the plan\'s, for under 1 m/s', Math.abs(nodeOff) < 0.01 && trimDv < 0.001);
  console.log(`  the plan: on the planned day the plane ${pl.angleDeg.toFixed(1)} deg off the way out (i ${pl.iDeg.toFixed(1)} deg, node ${pl.rateDegDay.toFixed(3)} deg/d, eq. (4.52) ${pl.firstOrderDegDay.toFixed(3)}), ${(pl.dv * 1000).toFixed(0)} m/s for ${(pl.inPlaneDv * 1000).toFixed(0)} in the plane; flown ${(flownOnDay * 1000).toFixed(0)}`);
  console.log(`  the flight's wait: planned ${po.flight.waitDays.toFixed(2)} d, ${(po.flight.dv * 1000).toFixed(0)} m/s; flown ${flownWait.toFixed(2)} d, ${(flownDv * 1000).toFixed(0)} m/s (within half a day and 1 %)`);
  check('the plan prices the year\'s turn of the plane: the planned day dear by more than 500 m/s, its burn within 1 % of the flight\'s on that day', !pl.aimed && pl.extraDv > 0.5 && rel(pl.dv, flownOnDay) < 0.01);
  check('and the flight\'s wait for the plane as the plan has it: the day within half a day, the burn within 1 %', Math.abs(po.flight.waitDays - flownWait) < 0.5 && rel(po.flight.dv, flownDv) < 0.01);
  // The day the plan suggests, flown: it leaves on time, for what the plan
  // prices (within 1 %; before the node was aimed, 4.3 %).
  const rt2 = J.applyOption(rt, 1, po), rts2 = J.solveJourney(rt2), rtf2 = flyJourney(sys, planFlight(rts2));
  const dep2 = rtf2.log.find((l) => l.startsWith('depart mars')), m2 = /mars: (\d+) m\/s, ([\d.]+) h after/.exec(dep2 ?? '');
  console.log(`  re-timed ${po.waitDays} d (a ${rt2.waypoints[0].stayDays.toFixed(1)} d stay): the plan ${(rts2.legs[1].depDv * 1000).toFixed(0)} m/s, the plane ${rts2.legs[1].plane.angleDeg.toFixed(1)} deg off; flown ${dep2}; Mars ${rtf2.arrivals[0].missKm.toFixed(1)} km off (tolerance 20), Earth ${rtf2.arrivals[1].missKm.toFixed(1)} (tolerance 50); corrections ${(rtf2.correctionsDv * 1000).toFixed(0)} m/s`);
  check('leaving on the plan\'s day for the plane: the flight leaves within a day of it, its burn within 1 % of the plan\'s, and both arrivals reached', m2 && Number(m2[2]) < 24 && rel(Number(m2[1]) / 1000, rts2.legs[1].depDv) < 0.01 && rtf2.arrivals[0].missKm < 20 && rtf2.arrivals[1].missKm < 50);
}

if (header('CASE 6: shaping a journey by hand: burn nodes and an aimed flyby')) {
  const em = { start: { body: 'earth', kind: 'orbit', altKm: 200, dateMs: D('2026-11-01T00:00:00Z') }, waypoints: [{ id: 1, body: 'mars', kind: 'orbit', altKm: 400, dateMs: D('2027-08-20T00:00:00Z') }] };
  const base = J.solveJourney(em), mid = (em.start.dateMs + em.waypoints[0].dateMs) / 2;
  const withNode = (n) => ({ ...em, waypoints: [{ ...em.waypoints[0], nodes: [{ id: 7, ms: mid, pro: 0, nor: 0, rad: 0, ...n }] }] });
  const zero = J.solveJourney(withNode({}));
  check('a node with no burn leaves the leg as Lambert\'s arc: on target to 1 m, the same delta-v', zero.legs[0].missKm < 1e-3 && Math.abs(zero.totalDv - base.totalDv) < 1e-9 && zero.legs[0].reaches);
  const F = J.nodeFrame([1.2e8, 3e7, 1e5], [-5, 28, 0.4]), d = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  check('a node\'s frame: prograde, normal and radial unit and square to each other, radial outward', [F.T, F.N, F.R].every((x) => Math.abs(norm(x) - 1) < 1e-12) && Math.abs(d(F.T, F.N)) < 1e-12 && Math.abs(d(F.T, F.R)) < 1e-12 && d(F.R, [1.2e8, 3e7, 1e5]) > 0);
  const pushed = J.solveJourney(withNode({ pro: 0.2 }));
  console.log(`  a 200 m/s prograde node halfway: misses Mars by ${(pushed.legs[0].missKm / 1e6).toFixed(2)} million km`);
  check('a prograde push at a node misses the target, and its burn is counted', !pushed.legs[0].reaches && pushed.legs[0].missKm > 1e5 && pushed.burns.some((b) => b.kind === 'node' && Math.abs(b.dv - 0.2) < 1e-12));
  const fixed = J.solveJourney(J.aimNode(withNode({ pro: 0.2 }), 0, 7));
  check('aiming the node (Lambert from its place) brings the leg back to Mars to 1 m', fixed.legs[0].missKm < 1e-3 && Math.abs(fixed.totalDv - base.totalDv) < 1e-6);
  const raised = J.solveJourney(J.aimNode(withNode({ nor: 0.5 }), 0, 7));
  check('aiming a node with a sideways burn keeps the leg on target', raised.legs[0].missKm < 1e-3);
  // The flyby's aim set by hand to the planner's own B-plane point: the same
  // pass, now unpowered, and the next leg flown free from it.
  const s0 = J.solveJourney(MARINER10), f0 = s0.flybys[0];
  const s1 = J.solveJourney({ ...MARINER10, waypoints: [{ ...MARINER10.waypoints[0], aim: { bT: f0.bT, bR: f0.bR } }, MARINER10.waypoints[1]] });
  console.log(`  Mariner 10, Venus aimed by hand at the planner's point: periapsis ${s1.flybys[0].rp.toFixed(1)} km (planned ${f0.rp.toFixed(1)}), Mercury missed by ${(s1.legs[1].missKm / 1000).toFixed(0)} thousand km without the ${(f0.dv * 1000).toFixed(0)} m/s`);
  check('a flyby aimed by hand at the planned B-plane point passes at the planned periapsis, unpowered', s1.flybys[0].byHand && Math.abs(s1.flybys[0].rp - f0.rp) < 1 && s1.flybys[0].dv === 0 && s1.legs[1].shaped);
  check('and the leg after it is flown from it: the planned 29 m/s left out shows as a miss at Mercury', s1.legs[1].missKm > 1e4 && s1.legs[1].missKm < 1e6);
  // A node and an aimed flyby, flown by the kernel: the node as planned,
  // the aims after it still reach the waypoint.
  const sys = solarSystemBodies({ epochMs: KERNEL_EPOCH_MS });
  const fl = flyJourney(sys, planFlight(J.solveJourney(J.aimNode(withNode({ pro: 0.05, rad: 0.03 }), 0, 7))));
  console.log(`  Earth to Mars with an aimed node, flown: ${fl.arrivals[0].missKm.toFixed(1)} km off the planned periapsis, corrections ${(fl.correctionsDv * 1000).toFixed(1)} m/s`);
  check('a leg with a burn node, flown by the kernel: the node flown, Mars within 20 km of plan', !fl.impact && fl.arrivals[0].missKm < 20 && fl.burns.length >= 3);
}

if (header('CASE 7: can it be flown, and when: window profiles and the lamps')) {
  // Mars and back: arrive 7 Sep 2027, leave 30 days later.
  const rt = { start: { body: 'earth', kind: 'orbit', altKm: 200, dateMs: D('2026-11-01T00:00:00Z') }, waypoints: [
    { id: 1, body: 'mars', kind: 'orbit', altKm: 400, stayDays: 30, dateMs: D('2027-09-07T00:00:00Z') },
    { id: 2, body: 'earth', kind: 'land', altKm: 120, dateMs: D('2028-08-10T00:00:00Z') }] };
  const sol = J.solveJourney(rt);
  const p1 = F.legProfile(rt, 1, { sol });
  const waitD = (p1.best.ms - sol.stops[1].arrMs) / DAY_MS;
  console.log(`  leave Mars: from ${new Date(p1.fromMs).toISOString().slice(0, 10)}, best ${new Date(p1.best.ms).toISOString().slice(0, 10)} (${waitD.toFixed(0)} d after arriving) at ${p1.best.dv.toFixed(2)} km/s; ${p1.points.length} dates`);
  check('the return window: about a year after arriving (Curtis Ex 8.2 waits 454 d on circular orbits), near 2 km/s', waitD > 300 && waitD < 460 && p1.best.dv < 2.5);
  check('each date\'s profile point is a real leg: its delta-v matches the leg solved at that date and flight time, with its parking orbit\'s plane', (() => { const q = p1.points[5], L = J.solveLeg(sol.stops[1], sol.stops[2], q.ms, q.ms + q.tofDays * DAY_MS); return Math.abs(L.depDv + L.arrDv + J.planePricer(sol, 1)(L) - q.dv) < 1e-9; })());
  const lamps = F.assess(rt, sol, { budget: 8, profiles: [F.legProfile(rt, 0, { sol }), p1] });
  const lamp = (k) => lamps.find((x) => x.key === k);
  console.log(`  lamps leaving after 30 days: ${lamps.map((x) => `${x.key}=${x.level}`).join(', ')}; ${lamp('window')?.text}`);
  check('leaving Mars after 30 days lights the window lamp, pointing at the return window', lamp('window')?.level === 'caution' && lamp('window').leg === 1 && Math.abs(lamp('window').bestMs - p1.best.ms) < 1);
  check('and the delta-v lamp: over an 8 km/s budget', lamp('dv')?.level === 'warn');
  const tight = F.assess(rt, sol, { budget: 5, profiles: [p1] });
  check('with 5 km/s, no date home fits after the outbound legs: the no-window lamp', tight.some((x) => x.key === 'nowindow' && x.level === 'warn'));
  // At the window: the lamps go out or green.
  const atWin = { ...rt, waypoints: [{ ...rt.waypoints[0], stayDays: (p1.best.ms - sol.stops[1].arrMs) / DAY_MS }, { ...rt.waypoints[1], dateMs: p1.best.ms + p1.best.tofDays * DAY_MS }] };
  const s2 = J.solveJourney(atWin), l2 = F.assess(atWin, s2, { budget: 8, profiles: [F.legProfile(atWin, 1, { sol: s2 })] });
  console.log(`  at the window: total ${s2.totalDv.toFixed(2)} km/s; ${l2.map((x) => `${x.key}=${x.level}`).join(', ')}`);
  check('leaving at the window: window and delta-v lamps green, the year at Mars shown as a wait', l2.find((x) => x.key === 'window')?.level === 'go' && l2.find((x) => x.key === 'dv')?.level === 'go' && l2.find((x) => x.key === 'wait')?.level === 'caution');
  check('a leg after a flyby has no profile (its departure is fixed)', F.legProfile(MARINER10, 1) === null);
}

if (header('CASE 8: resonant returns to the same body (Galileo, 1989-95)')) {
  // The cone: 2:1 at 8.9 km/s about a circular 1 AU orbit.
  const muS = 1.32712440041e11, r = 1.496e8, vb = Math.sqrt(muS / r), TB = 2 * Math.PI * Math.sqrt(r ** 3 / muS);
  const c = X.resonantCone({ r, vB: [0, vb, 0], mu: muS, vinf: 8.9, N: 2, M: 1, TB });
  console.log(`  2:1 cone at 8.9 km/s: a ${(c.a / r).toFixed(4)} AU (2^(2/3) = 1.5874), half-angle ${(c.theta / deg).toFixed(2)} deg, back in ${(c.tof / DAY).toFixed(1)} d`);
  check('the 2:1 orbit\'s size is 2^(2/3) of the body\'s, its return two of the body\'s years', Math.abs(c.a / r - 2 ** (2 / 3)) < 1e-9 && Math.abs(c.tof - 2 * TB) < 1e-6);
  let onCone = true, back = true;
  for (const phi of [0, 1, 2.5, 4, 5.5]) {
    const v = X.resonantVinf({ rB: [r, 0, 0], vB: [0, vb, 0], vinf: 8.9, theta: c.theta, phi });
    onCone &&= Math.abs(norm(v) - 8.9) < 1e-9 && Math.abs(Math.acos(v[1] / 8.9) - c.theta) < 1e-9;
    const end = propagate([r, 0, 0], [v[0], vb + v[1], v[2]], c.tof, muS);
    back &&= norm([end.r[0] - r, end.r[1], end.r[2]]) < 1e-3;
  }
  check('every clock angle\'s excess velocity lies on the cone, and comes back to the same point in two years (two-body)', onCone && back);

  // Galileo's route, on NASA's dates (PDS mission catalogue; NASA Galileo
  // page): launch 18 Oct 1989; Venus 10 Feb 1990 at 16,123 km; Earth 8 Dec
  // 1990 at 960 km and 8 Dec 1992 at 303 km; Jupiter 7 Dec 1995.
  const G = { start: { body: 'earth', kind: 'orbit', altKm: 200, dateMs: D('1989-10-18T16:53:00Z') }, waypoints: [
    { id: 1, body: 'venus', kind: 'flyby', altKm: 16123, dateMs: D('1990-02-10T05:58:48Z') },
    { id: 2, body: 'earth', kind: 'flyby', altKm: 960, dateMs: D('1990-12-08T20:34:34Z') },
    { id: 3, body: 'earth', kind: 'flyby', altKm: 303, dateMs: D('1992-12-08T12:00:00Z') },
    { id: 4, body: 'jupiter', kind: 'orbit', altKm: 200000, dateMs: D('1995-12-07T12:00:00Z') }] };
  const g = J.solveJourney(G), R = g.legs[2];
  console.log(`  Galileo: Earth to Earth resonant ${R.resonance.N}:${R.resonance.M}, ${new Date(R.depMs).toISOString().slice(0, 16)} to ${new Date(R.arrMs).toISOString().slice(0, 16)} (${R.tofDays.toFixed(1)} d), v_inf ${norm(R.vinfDep).toFixed(3)} out, ${norm(R.vinfArr).toFixed(3)} back; flybys ${g.flybys.map((f) => f && `${J.bodyInfo(f.body).name} ${(f.dv * 1000).toFixed(0)}`).filter(Boolean).join(', ')} m/s`);
  check('the resonance chosen is 2:1, as Galileo flew, and the return falls within a day of 8 Dec 1992', R.resonance.N === 2 && R.resonance.M === 1 && Math.abs(R.arrMs - D('1992-12-08T12:00:00Z')) < DAY_MS);
  check('it leaves and returns with the same excess speed (1 %), the craft back within 20,000 km of the Earth (two-body)', rel(norm(R.vinfArr), norm(R.vinfDep)) < 0.01 && R.resonance.missKm < 20000);
  check('both Earth flybys nearly free, under 150 m/s each (Lambert between the dates needs kilometres a second)', g.flybys[1].dv < 0.15 && g.flybys[2].dv < 0.15);
  const old = J.solveLeg(g.stops[2], { ...g.stops[3], kind: 'orbit' }, R.depMs, R.arrMs, { maxRevs: 2 });
  console.log(`  (Lambert between the same two dates: v_inf ${norm(old.vinfDep).toFixed(2)} km/s, in the ecliptic, against the 8.9 the flyby brings)`);
  const opts = J.legOptions(G, 2).options.filter((o) => o.type === 'resonance');
  check('the leg\'s options list the resonances, the cheapest being 2:1', opts.length > 3 && opts.reduce((a, b) => (b.dv < a.dv ? b : a)).resonance.join(':') === '2:1');
  // Flown by the kernel: every waypoint reached.
  const sys = solarSystemBodies({ epochMs: KERNEL_EPOCH_MS });
  const f = flyJourney(sys, planFlight(g));
  for (const a of f.arrivals) console.log(`  Galileo flown: ${J.bodyInfo(a.body).name} closest ${a.closest.toFixed(0)} km, planned ${a.plannedRp.toFixed(0)}: ${a.missKm.toFixed(1)} km off`);
  console.log(`  corrections ${(f.correctionsDv * 1000).toFixed(0)} m/s over six years`);
  check('Galileo flown: Venus and both Earth flybys within 20 km of plan, Jupiter within 2 %, no impact', !f.impact && f.arrivals.length === 4 && f.arrivals.slice(0, 3).every((a) => a.missKm < 20) && f.arrivals[3].missKm < 0.02 * f.arrivals[3].plannedRp);
  check('and its corrections under a tenth of the plan\'s delta-v', f.correctionsDv < 0.1 * g.totalDv);
}

if (header('CASE 9: landings, flown: down to the Moon, a stay, up and home; and a moon left for a planet')) {
  // The pieces, against closed forms. A descent orbit from 100 km down to
  // 15 km over the Moon is the first burn of a Hohmann transfer between the
  // two (Curtis Eq. 6.2 by vis-viva).
  const muM = J.bodyInfo('moon').mu, RM = J.bodyInfo('moon').radius, r0 = RM + 100, rp = RM + 15;
  check('the descent orbit burn is a Hohmann transfer\'s first burn, down to 15 km', near(LD.deorbitDv(muM, r0, rp), X.hohmannCircular(muM, r0, rp).dv1, 1e-12));
  // The entry: the drag-free hyperbola with that periapsis crosses the
  // surface at the chosen angle (h = R v_R cos gamma, energy kept).
  const muE = J.bodyInfo('mars').mu, RE = J.bodyInfo('mars').radius, vinf = 3;
  const rpE = LD.entryPeriapsis({ mu: muE, R: RE, vinf, gammaDeg: 12 }), e = 1 + rpE * vinf * vinf / muE;
  const hE = Math.sqrt(muE * rpE * (1 + e)), vR = Math.sqrt(vinf * vinf + 2 * muE / RE);
  check('an entry periapsis: the hyperbola through it meets the ground 12 degrees below the horizontal', near(Math.acos(hE / (RE * vR)) / deg, 12, 1e-9) && rpE < RE);
  // Braking from the descent orbit's periapsis, two-body: it stops where
  // asked, and costs more than the speed it takes off (gravity losses).
  const a = (r0 + rp) / 2, vp = Math.sqrt(muM * (2 / rp - 1 / a));
  const br = LD.designBraking({ r: [rp, 0, 0], v: [0, vp, 0], mu: muM, R: RM, hEnd: 1.5 });
  console.log(`  braking from 15 km at ${(vp * 1000).toFixed(0)} m/s: ${(br.accel * 1000).toFixed(2)} m/s^2 for ${br.dur.toFixed(0)} s, ${(br.dv * 1000).toFixed(0)} m/s, stopped ${((norm(br.end.r) - RM) * 1000).toFixed(0)} m up`);
  check('the braking burn stops 1.5 km up (to 20 m), for more than the periapsis speed it takes off', near(norm(br.end.r) - RM, 1.5, 0.02) && br.dv > vp && br.dv < 1.1 * vp);
  const asc = LD.designAscent({ r: [RM, 0, 0], v: [0, 0, 0], mu: muM, R: RM, rOrbit: r0, normal: [0, 0, 1], accel: 5 * muM / RM / RM });
  console.log(`  ascent to 100 km: tilt ${(asc.kick / deg).toFixed(1)} deg, ${(asc.dv * 1000).toFixed(0)} m/s against the ideal ${(Math.sqrt(muM / r0) * 1000).toFixed(0)} (the orbit's speed)`);
  check('the ascent reaches the 100 km orbit (to 1 km) for under 10 % over its circular speed', asc && near(asc.apo, r0, 1) && asc.dv > Math.sqrt(muM / r0) && asc.dv < 1.1 * Math.sqrt(muM / r0));

  // Flown: Earth orbit, down to the Moon for three days, up, and home
  // through the air.
  const sys = solarSystemBodies({ epochMs: KERNEL_EPOCH_MS });
  const trip = { start: { body: 'earth', kind: 'orbit', altKm: 200, dateMs: D('2026-12-01T00:00:00Z') }, waypoints: [
    { id: 1, body: 'moon', kind: 'land', altKm: 100, stayDays: 3, dateMs: D('2026-12-05T00:00:00Z') },
    { id: 2, body: 'earth', kind: 'land', altKm: 120, dateMs: D('2026-12-12T00:00:00Z') }] };
  const ts = J.solveJourney(trip), plan = planFlight(ts), f = flyJourney(sys, plan);
  const [down, home] = f.landings;
  for (const l of f.log.filter((x) => /^(landed|liftoff|entry|depart)/.test(x))) console.log(`  ${l}`);
  console.log(`  planned: ${ts.burns.map((b) => `${b.label} ${b.dv.toFixed(3)}`).join('; ')} km/s`);
  check('nothing left unflown: no unsupported notes for a Moon landing', plan.unsupported.length === 0);
  check('down on the Moon under 3 m/s across the ground, held there for the stay', down?.body === 'moon' && down.how === 'descent' && down.speed < 0.003 && down.until - down.t > 2.5 * DAY);
  check('the descent flown costs more than the plan\'s ideal (the orbit\'s speed), by under 15 %', (() => { const ideal = Math.sqrt(muM / (RM + 100)); return down.dv > ideal && down.dv < 1.15 * ideal; })());
  const site = f.path.filter((p) => p.t > down.t + DAY && p.t < down.until - DAY);
  check('on the ground the path follows the site: a steady distance from the Moon\'s centre', site.length > 3 && site.every((p) => near(norm(p.r.map((x, i) => x - sys.bodiesAt(p.t).find((b) => b.key === 'moon').r[i])), RM, 0.01)));
  check('up into orbit for under 10 % over its speed, then home: through the air at Earth, no impact', down.ascentDv < 1.1 * Math.sqrt(muM / (RM + 100)) && home?.body === 'earth' && home.how === 'entry' && !f.impact);
  check('the way home within 10 km of the aimed point, the entry perigee within 5 km of the planned 120 km', f.arrivals[1].missKm < 10 && near(home.entryKm, 120, 5));

  check('flown in the full model (the Moon\'s GRAIL field to degree 50, mascons and all; the Earth\'s field, drag and sunlight), with no trouble: no fallback to the bare model', f.model === 'full' && flightTrouble(plan, f).length === 0);

  // The same journey flown live by the app's Craft, in the full model as
  // the app now flies a journey (not bare): the planned burns and landings,
  // ten-minute frames through the kernel host. It comes down on the site
  // the headless flight landed on.
  const host = createKernelHost();
  const live = (burnsFrom, landingsFrom) => {
    const c = new Craft({ name: 'lander', r: plan.start.r, v: plan.start.v, t: kernelSeconds(new Date(plan.start.ms)), sys, ...JOURNEY_CRAFT });
    c.addPlanned(burnsFrom); c.addLandings(landingsFrom);
    const seen = { ground: false, up: false, site: null };
    for (let t = c.clockT + 600; t <= home.t + 3600 && !c.crashed; t += 600) {
      c.advanceClock(t);
      const req = c.buildRequest();
      if (req) c.applyResult(host.handle({ type: 'step', crafts: [req] }).crafts[0]);
      if (c.landed?.key === 'moon' && !seen.site) seen.site = [...c.landed.local];
      if (c.landed?.key === 'moon' && t > down.t + DAY && t < down.until - DAY) seen.ground = norm(c.displayState().r.map((x, i) => x - sys.bodiesAt(t).find((b) => b.key === 'moon').r[i])) < RM + 0.01;
      if (!c.landed && t > down.until + 2 * 3600 && t < down.until + 3 * 3600) seen.up = norm(c.kState.r.map((x, i) => x - sys.bodiesAt(c.kState.t).find((b) => b.key === 'moon').r[i])) > RM + 80;
    }
    return { c, seen };
  };
  const { c, seen } = live(f.burns, f.landings);
  const siteKm = seen.site ? norm(seen.site.map((x, i) => x / norm(seen.site) - down.local[i] / norm(down.local))) * RM : Infinity;
  console.log(`  flown live in the full model: ${c.log.filter((l) => /landed|lift off|impact/.test(l.text)).map((l) => l.text).join('; ')}; down ${(siteKm * 1000).toFixed(0)} m from the headless flight's site`);
  check('flown live by the Craft in the full model: down on the Moon within 100 m of the headless site and held, up into orbit after the stay, down at Earth, never crashed', !c.bare && siteKm < 0.1 && seen.ground && seen.up && c.landed?.key === 'earth' && !c.crashed);
  // As it was: burns worked out in the bare model, flown live with the
  // mascons on. The descent, flown open loop in a field it was not designed
  // in, does not come down on its site.
  const fb = flyJourney(sys, plan, { model: 'bare' }), old = live(fb.burns, fb.landings);
  const oldKm = old.seen.site ? norm(old.seen.site.map((x, i) => x / norm(old.seen.site) - fb.landings[0].local[i] / norm(fb.landings[0].local))) * RM : null;
  console.log(`  the bare model's burns flown live in the full one: ${old.c.log.filter((l) => /landed|lift off|impact|came down/.test(l.text)).map((l) => l.text).join('; ')}${oldKm !== null ? `; ${oldKm.toFixed(1)} km from its site` : ''}`);
  check('the bare model\'s burns, flown live with the mascons on, miss their site (a crash, or kilometres off): why the craft no longer flies bare', old.c.crashed || (oldKm !== null && oldKm > 1));

  // A planned landing is a landing only if the craft meets the ground
  // slowly: one falling onto the Moon at 1 km/s within the hour of a
  // planned touchdown crashes, and one still in orbit when the time comes
  // misses it and flies on.
  const T9 = kernelSeconds(new Date('2026-12-05T00:00:00Z')), M9 = sys.bodiesAt(T9).find((b) => b.key === 'moon'), vM9 = [0, 0, 0];
  M9.eph.velocity(T9, vM9);
  const up9 = [0.6, 0.8, 0], site9 = up9.map((x) => x * RM);
  const crafty = (r, v) => { const k = new Craft({ name: 'test', r, v, t: T9, sys, bare: true }); k.addLandings([{ body: 'moon', t: T9 + 60, local: site9, until: null, how: 'descent' }]); return k; };
  const runFrames = (k) => { for (let t = T9 + 60; t <= T9 + 1800; t += 60) { k.advanceClock(t); const q = k.buildRequest(); if (q) k.applyResult(host.handle({ type: 'step', crafts: [q] }).crafts[0]); } };
  const fast = crafty(M9.r.map((x, i) => x + up9[i] * (RM + 50)), vM9.map((x, i) => x - up9[i] * 1.0));
  runFrames(fast);
  console.log(`  falling on the Moon at 1 km/s: ${fast.log.filter((l) => /landing|landed|impact|came down/.test(l.text)).map((l) => l.text).join('; ')}`);
  check('a craft meeting the ground at 1 km/s near a planned touchdown is a crash, not a landing', fast.crashed && !fast.landed && !fast.splashed);
  const vc9 = Math.sqrt(muM / (RM + 100)), orbiter = crafty(M9.r.map((x, i) => x + up9[i] * (RM + 100)), vM9.map((x, i) => x + [-0.8, 0.6, 0][i] * vc9));
  runFrames(orbiter);
  check('one still in orbit when its landing comes misses it and flies on, neither landed nor crashed', !orbiter.landed && !orbiter.crashed && orbiter.log.some((l) => /missed/.test(l.text)));

  // A moon left for another planet: Earth orbit, a week in lunar orbit,
  // then Mars, its excess speed about the Earth turned into the Moon's.
  const mm = { start: { body: 'earth', kind: 'orbit', altKm: 200, dateMs: D('2026-10-20T00:00:00Z') }, waypoints: [
    { id: 1, body: 'moon', kind: 'orbit', altKm: 100, stayDays: 7, dateMs: D('2026-10-24T00:00:00Z') },
    { id: 2, body: 'mars', kind: 'orbit', altKm: 400, dateMs: D('2027-08-20T00:00:00Z') }] };
  const ms = J.solveJourney(mm), mp = planFlight(ms), mf = flyJourney(sys, mp);
  const dep = mf.log.find((l) => l.startsWith('depart moon'));
  console.log(`  Moon orbit to Mars: ${dep}, the plan's ${(ms.legs[1].depDv * 1000).toFixed(0)}; Mars ${mf.arrivals[1].missKm.toFixed(1)} km off the planned periapsis, corrections ${(mf.correctionsDv * 1000).toFixed(0)} m/s`);
  check('leaving the Moon for Mars is flown (no unsupported note), Mars captured within 20 km of plan, no impact', mp.unsupported.length === 0 && mf.arrivals[1].missKm < 20 && !mf.impact);
  const flownDep = Number(/moon: (\d+) m\/s/.exec(dep ?? '')?.[1] ?? NaN) / 1000, best = ms.legs[1].moonDep;
  console.log(`  priced by where the Moon is: ${(ms.legs[1].depDv * 1000).toFixed(0)} m/s for ${best.speed.toFixed(3)} km/s about the Moon, its velocity ${best.angleDeg.toFixed(0)} deg off the way out (as if it moved the way out: ${(X.departureDv(best.bestSpeed, muM, RM + 100) * 1000).toFixed(0)} m/s); flown ${(flownDep * 1000).toFixed(0)}, ${(100 * (flownDep / ms.legs[1].depDv - 1)).toFixed(1)} % more`);
  check('leaving the Moon for Mars: the plan\'s price, by the Moon\'s real place and velocity, within 3 % of what the kernel flies in the full model', Math.abs(flownDep / ms.legs[1].depDv - 1) < 0.03);
  check('and the corrections under 250 m/s', mf.correctionsDv < 0.25);
}

if (header('CASE 10: leaving a moon by where it is: the phase, the strips and the best day')) {
  // The hyperbola about the planet from the moon's place: both velocities
  // that leave on a given excess velocity, against the asymptote of the
  // orbit they start (from its eccentricity vector), over random states.
  const asym = (r, v, mu) => {
    const rn = norm(r), v2 = v[0] ** 2 + v[1] ** 2 + v[2] ** 2, en = v2 / 2 - mu / rn, rv = r[0] * v[0] + r[1] * v[1] + r[2] * v[2];
    const h = [r[1] * v[2] - r[2] * v[1], r[2] * v[0] - r[0] * v[2], r[0] * v[1] - r[1] * v[0]];
    const ev = r.map((x, i) => ((v2 - mu / rn) * x - rv * v[i]) / mu), e = norm(ev), P = ev.map((x) => x / e);
    const Q0 = [h[1] * P[2] - h[2] * P[1], h[2] * P[0] - h[0] * P[2], h[0] * P[1] - h[1] * P[0]], Q = Q0.map((x) => x / norm(Q0)), th = Math.acos(-1 / e);
    return P.map((x, i) => (x * Math.cos(th) + Q[i] * Math.sin(th)) * Math.sqrt(2 * en));
  };
  let worst = 0, seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  for (let i = 0; i < 500; i++) {
    const r = [rnd(), rnd(), rnd()].map((x) => x * 800000), w = [rnd(), rnd(), rnd()].map((x) => x * 8);
    for (const v of X.asymptoteVelocities(r, w, MU_E)) worst = Math.max(worst, norm(asym(r, v, MU_E).map((x, k) => x - w[k])) / norm(w));
  }
  console.log(`  asymptoteVelocities over 500 random states: worst ${worst.toExponential(1)} of the excess velocity`);
  check('the two hyperbolas from a point onto a given excess velocity leave along it (to 1e-9)', worst < 1e-9);

  // Earth orbit, a week in lunar orbit, then Mars: the price of leaving the
  // Moon by the day, over a month of stays (the leg's arrival held).
  const mm = (stay) => ({ start: { body: 'earth', kind: 'orbit', altKm: 200, dateMs: D('2026-10-20T00:00:00Z') }, waypoints: [
    { id: 1, body: 'moon', kind: 'orbit', altKm: 100, stayDays: stay, dateMs: D('2026-10-24T00:00:00Z') },
    { id: 2, body: 'mars', kind: 'orbit', altKm: 400, dateMs: D('2027-08-20T00:00:00Z') }] });
  const j7 = mm(7), s7 = J.solveJourney(j7);
  const p = F.legProfile(j7, 1, { sol: s7 }), month = p.points.slice(0, 35).map((q) => q.dv);
  const lowest = (a, b) => { let k = a; for (let i = a; i < b; i++) if (month[i] < month[k]) k = i; return k; };
  const mins = [lowest(0, 15), lowest(15, 35)];
  console.log(`  the strip leaving the Moon, a day a step: ${month.slice(0, 32).map((x) => x.toFixed(2)).join(' ')} km/s; lowest on days ${mins.join(' and ')}`);
  check('the window strip shows the Moon\'s phase: a point a day, the price swinging by more than 1 km/s over a month, its lows a month apart', p.stepDays === 1 && Math.max(...month) - Math.min(...month) > 1 && mins[1] - mins[0] >= 25 && mins[1] - mins[0] <= 32);
  const o = J.phaseOption(j7, 1, { sol: s7 }), asIs = s7.legs[1].depDv + s7.legs[1].arrDv;
  console.log(`  best day in the stay: ${new Date(o.depMs).toISOString().slice(0, 16)}, ${o.dv.toFixed(3)} km/s for the leg against ${asIs.toFixed(3)} as scheduled (${o.note})`);
  check('the planner suggests the best day in the stay: within it, cheaper than leaving as scheduled by over 0.5 km/s, listed with the leg\'s options', o.depMs >= s7.stops[1].arrMs && o.depMs <= s7.stops[1].depMs && asIs - o.dv > 0.5 && J.legOptions(j7, 1).options.some((x) => x.type === 'phase'));
  const lamps = F.assess(j7, s7, { profiles: [null, p] });
  check('and the phase lamp says so', lamps.some((l) => l.key === 'phase' && l.level === 'caution' && Math.abs(l.bestMs - o.depMs) < 1));
  // Taking it: the journey re-timed to that day, priced, and flown.
  const jb = J.applyOption(j7, 1, o), sb = J.solveJourney(jb), pb = planFlight(sb);
  const sys = solarSystemBodies({ epochMs: KERNEL_EPOCH_MS }), fb = flyJourney(sys, pb);
  const depB = Number(/moon: (\d+) m\/s/.exec(fb.log.find((l) => l.startsWith('depart moon')) ?? '')?.[1] ?? NaN) / 1000;
  console.log(`  leaving on that day: planned ${(sb.legs[1].depDv * 1000).toFixed(0)} m/s, flown ${(depB * 1000).toFixed(0)}; Mars ${fb.arrivals[1].missKm.toFixed(1)} km off, corrections ${(fb.correctionsDv * 1000).toFixed(0)} m/s`);
  check('flown on the suggested day: the departure within 3 % of its price, Mars within 20 km of plan', Math.abs(depB / sb.legs[1].depDv - 1) < 0.03 && fb.arrivals[1].missKm < 20 && !fb.impact);
  // Of the two hyperbolas the cheaper is taken, and one that swings past
  // the planet on the way out pays a margin as its periapsis comes under
  // two of the planet's radii, without bound at the surface
  // (transfers.js swingbyMargin): it is given up smoothly.
  const RE = J.bodyInfo('earth').radius, M = X.swingbyMargin;
  const slope = (M(2 * RE - 1, RE) - M(2 * RE - 2, RE));
  console.log(`  the margin: ${M(2 * RE, RE)} from two radii out, slope ${(slope * 1000).toExponential(1)} m/s a km just under; ${(M(1.5 * RE, RE) * 1000).toFixed(0)} m/s at half a radius up, ${(M(1.1 * RE, RE) * 1000).toFixed(0)} at a tenth, ${M(RE, RE)} at the surface`);
  check('the swing-by margin: none from two planet radii out, flat there (under 1e-7 km/s a km), growing without bound to the surface', M(2 * RE, RE) === 0 && M(3 * RE, RE) === 0 && Math.abs(slope) < 1e-7 && M(1.5 * RE, RE) > 0 && M(1.1 * RE, RE) > M(1.5 * RE, RE) && M(RE, RE) === Infinity && M(0.5 * RE, RE) === Infinity);
  // Ten days in: the cheaper hyperbola dives to a perigee inside the Earth
  // on its way out, and the other is taken.
  const L10 = J.solveJourney(mm(10)).legs[1], m10 = J.relState('moon', 'earth', L10.depMs), muE = J.bodyInfo('earth').mu;
  const any = X.moonExcess({ rm: m10.r, vm: m10.v, vinf: L10.vinfDep, mu: muE }), kept = X.moonExcess({ rm: m10.r, vm: m10.v, vinf: L10.vinfDep, mu: muE, rPlanet: RE });
  console.log(`  ten days in: the cheaper hyperbola ${any.speed.toFixed(3)} km/s about the Moon, perigee ${any.rp.toFixed(0)} km; taken instead ${kept.speed.toFixed(3)} km/s, perigee behind it at ${kept.rp.toFixed(0)} km`);
  check('a way out that dives into the planet (falling inward, periapsis under its radius) is not taken; the other is, at its own price', any.ahead && any.rp < RE && !kept.ahead && kept.margin === 0 && kept.speed > any.speed && Math.abs(L10.moonDep.cost - kept.speed) < 1e-12);
  // Over stays of 18 to 30 days the dearer hyperbola's perigee comes under
  // half the Moon's distance on day 21, where the rule this replaced (no
  // swing-by under half the Moon's distance unless both were) jumped. With
  // the excess velocity held (the 21-day leg's) and the Moon moved an hour
  // at a time, the price now moves only as the Moon does; its steepest
  // stretch is near day 22, when the Moon passes nearly opposite the way
  // out and the two hyperbolas swap.
  const L21 = J.solveJourney(mm(21)).legs[1];
  const hourly = (rule) => { let worst = 0, at = 0, prev = null; for (let h = 0; h <= 12 * 24; h++) { const ms = D('2026-10-24T00:00:00Z') + (18 * 24 + h) * 3600e3, m = J.relState('moon', 'earth', ms); const c = rule(m); if (prev !== null && Math.abs(c - prev) > worst) { worst = Math.abs(c - prev); at = 18 + h / 24; } prev = c; } return { worst, at }; };
  const nowRule = hourly((m) => X.moonExcess({ rm: m.r, vm: m.v, vinf: L21.vinfDep, mu: muE, rPlanet: RE }).cost);
  // (The old rule, for comparison, on both roots.)
  const oldRule = hourly((m) => {
    const all = X.moonRoots({ rm: m.r, vm: m.v, vinf: L21.vinfDep, mu: muE });
    const ok = all.filter((x) => !(x.ahead && x.rp < 0.5 * norm(m.r)));
    return Math.min(...(ok.length ? ok : all).map((x) => x.speed));
  });
  console.log(`  the price an hour at a time over stays of 18 to 30 days: largest step ${(nowRule.worst * 1000).toFixed(0)} m/s (day ${nowRule.at.toFixed(1)}); by the old rule ${(oldRule.worst * 1000).toFixed(0)} m/s (day ${oldRule.at.toFixed(1)})`);
  check('the price moves only as the Moon does: its largest hourly step under 100 m/s over stays of 18 to 30 days, where the old rule jumped by over 500', nowRule.worst < 0.1 && oldRule.worst > 0.5);
}

if (header('CASE 11: the full model, or the bare one as a fallback')) {
  // flightTrouble: what keeps a flight from being taken in the full model.
  const plan = { events: [{ kind: 'land', body: 'moon', waypoint: 0 }] };
  const ok = flightTrouble(plan, { trouble: [], impact: null, landings: [{ waypoint: 0 }], arrivals: [{ body: 'moon', missKm: 3, plannedRp: 1838 }] });
  const bad = flightTrouble(plan, { trouble: ['the aim at Mars found no burn'], impact: { body: 'moon' }, landings: [], arrivals: [{ body: 'mars', missKm: 400, plannedRp: 3790 }] });
  console.log(`  trouble: ${bad.join('; ')}`);
  check('a flight with no trouble is taken in the full model; an aim with no burn, a crash, a landing not made and a 400 km miss are each reasons to fall back', ok.length === 0 && bad.length === 4);
}

if (header('CASE 12: near 180 degrees round the Sun, the broken plane (Abilleira 2007)')) {
  // Earth orbit, lunar orbit, then Mars arriving 20 Aug 2027: as the stay
  // at the Moon lengthens, the leg to Mars sweeps through 180 degrees round
  // the Sun. There a direct arc must tilt steeply to reach Mars out of the
  // ecliptic; a burn near halfway that breaks the plane keeps the transfer
  // low (Abilleira, ISSFD 2007, Sec. I and Figs. 1-2). The plane's turn is
  // a rotation of the horizontal velocity about the radius, 2 v_h sin(d/2)
  // (Curtis eq. (6.20), on the horizontal speed: transfers.js
  // planeChangeDv), and the turn that reaches a target an
  // angle phi on from the break at a height beta above the plane is
  // sin d = sin beta / sin phi (Napier's rules for the right spherical
  // triangle).
  const D = Date.parse;
  const sub = (a, b) => a.map((x, i) => x - b[i]);
  const scale3 = (a, k) => a.map((x) => x * k);
  const mm = (stay, via) => ({ start: { body: 'earth', kind: 'orbit', altKm: 200, dateMs: D('2026-10-20T00:00:00Z') }, waypoints: [
    { id: 1, body: 'moon', kind: 'orbit', altKm: 100, stayDays: stay, dateMs: D('2026-10-24T00:00:00Z') },
    { id: 2, body: 'mars', kind: 'orbit', altKm: 400, dateMs: D('2027-08-20T00:00:00Z'), ...(via ? { via } : {}) }] });
  // (The planner flies these legs with a deep-space burn, CASE 13; the
  // broken plane is chosen here by name.)
  const legDv = (x) => x.depDv + x.midDv + x.arrDv;
  const j23 = mm(23), s23 = J.solveJourney(j23), L = J.solveJourney(mm(23, 'brokenplane')).legs[1], bp = L.brokenPlane, ds = s23.legs[1].deepSpace;
  const dir = J.solveJourney(mm(23, 'direct')).legs[1];
  console.log(`  23 d at the Moon: ${bp.angleDeg.toFixed(2)} deg round the Sun; direct ${(dir.depDv + dir.arrDv).toFixed(2)} km/s on a plane tilted ${bp.directIncDeg.toFixed(1)} deg; broken plane ${legDv(L).toFixed(3)} km/s with ${(L.midDv * 1000).toFixed(1)} m/s at the break; the plan's deep-space burn ${legDv(s23.legs[1]).toFixed(3)}`);
  check('at 180.4 deg the direct arc tilts over 10 deg and costs over three times the broken plane; the planner takes a deep-space burn, cheaper still', Math.abs(bp.angleDeg - 180) < 1 && bp.directIncDeg > 10 && dir.depDv + dir.arrDv > 3 * legDv(L) && L.arcs.length === 2 && !!ds && legDv(s23.legs[1]) < legDv(L));
  const [a1, a2] = L.arcs, e = J.relState('earth', 'sun', L.depMs), m = J.relState('mars', 'sun', L.arrMs), nE = unit(cross(e.r, e.v));
  const tilt1 = Math.acos(Math.min(1, dot(nE, unit(cross(a1.r1, a1.v1))))) / deg;
  const B = propagate(a1.r1, a1.v1, (a1.t2 - a1.t1) / 1000, a1.mu), end = propagate(a2.r1, a2.v1, (a2.t2 - a2.t1) / 1000, a2.mu);
  const gapB = norm(sub(B.r, a2.r1)), gapM = norm(sub(end.r, m.r)), tau = (a1.t2 - a1.t1) / (a2.t2 - a1.t1);
  console.log(`  first arc ${tilt1.toExponential(1)} deg off the Earth's plane; the break at ${(100 * tau).toFixed(1)} % of the flight (${new Date(bp.ms).toISOString().slice(0, 10)}); two-body gaps at the break ${gapB.toExponential(1)} km and at Mars ${gapM.toExponential(1)} km`);
  check('the first arc lies in the Earth\'s orbit plane (to 1e-6 deg), the arcs join at the break and reach Mars (to 1 m, two-body), the break near halfway as Abilleira has it (40 to 60 %)', tilt1 < 1e-6 && gapB < 1e-3 && gapM < 1e-3 && tau > 0.4 && tau < 0.6);
  const vh = norm(sub(B.v, scale3(a2.r1, dot(B.v, a2.r1) / dot(a2.r1, a2.r1)))), turn = bp.turnDeg * deg, pure = X.planeChangeDv(vh, turn);
  const beta = Math.asin(dot(m.r, nE) / norm(m.r)), phi = Math.acos(dot(unit(a2.r1), unit(m.r))), napier = Math.asin(Math.sin(Math.abs(beta)) / Math.sin(phi));
  console.log(`  the break: ${(L.midDv * 1000).toFixed(3)} m/s against 2 v_h sin(d/2) = ${(pure * 1000).toFixed(3)} (v_h ${vh.toFixed(2)} km/s); the turn ${bp.turnDeg.toFixed(4)} deg, Mars ${(beta / deg).toFixed(4)} deg off the plane and ${(phi / deg).toFixed(2)} deg on: Napier ${(napier / deg).toFixed(4)} deg`);
  check('the burn at the break is the pure plane change (to 1e-3 of it), and its turn the one Napier\'s rule gives for Mars\'s height off the plane (to 1 %)', Math.abs(L.midDv / pure - 1) < 1e-3 && Math.abs(turn / napier - 1) < 0.01);

  // The price by the stay: the excess speed leaving the Earth's sphere
  // (the heliocentric part, before the Moon's phase is added) runs smoothly
  // through 180 degrees on the broken plane; the direct arc's leaps.
  const vd = [], vdDirect = [];
  for (let stay = 18; stay <= 30; stay++) { vd.push(norm(J.solveJourney(mm(stay, 'brokenplane')).legs[1].vinfDep)); vdDirect.push(norm(J.solveJourney(mm(stay, 'direct')).legs[1].vinfDep)); }
  // (Smooth: the change from one day's step to the next, the second
  // difference.)
  const bend = (a) => Math.max(...a.slice(2).map((x, i) => Math.abs(x - 2 * a[i + 1] + a[i])));
  console.log(`  excess speed from the Earth, stays of 18 to 30 d: ${vd.map((x) => x.toFixed(2)).join(' ')} km/s (largest second difference ${(bend(vd) * 1000).toFixed(1)} m/s); direct ${vdDirect.map((x) => x.toFixed(2)).join(' ')} (${(bend(vdDirect) * 1000).toFixed(0)} m/s)`);
  check('through 180 degrees the broken plane\'s excess speed runs smoothly (second difference under 20 m/s a day), where the direct arc\'s leaps by kilometres a second', bend(vd) < 0.02 && bend(vdDirect) > 1);

  // The lamp, the options, and the strip.
  const lamp = F.assess(j23, s23, {}).find((l) => l.key === 'plane'), lamp7 = F.assess(mm(7), J.solveJourney(mm(7)), {}).find((l) => l.key === 'plane');
  const opts = J.legOptions(j23, 1, { search: false }).options;
  console.log(`  the plane lamp: ${lamp?.text}; options ${opts.map((o) => `${o.name} ${o.dv.toFixed(3)}`).join(', ')}`);
  check('the plane lamp says where the deep-space burn is, and when; none at 196 deg; the broken plane and the direct arc are listed for comparison, both dearer', lamp?.level === 'caution' && Math.abs(lamp.bestMs - ds.ms) < 1 && !lamp7 && opts.find((o) => o.type === 'direct')?.dv > opts.find((o) => o.type === 'lambert').dv && opts.find((o) => o.type === 'brokenplane')?.dv > opts.find((o) => o.type === 'lambert').dv);

  // Flown in the full model, 21 days at the Moon (182.4 deg): the broken
  // plane's and the deep-space burn's corrections are their planned burn
  // and the usual trims, the direct arc's the cost of following a plane
  // that will not hold. (It flew 20 days, where the direct arc was 12 m/s
  // cheaper on paper, until the Moon's cheaper hyperbola was taken there,
  // a swing-by of the Earth: on it the broken plane's parking orbit, held
  // in the plane of the way out, decays onto the Moon in the stay.)
  const sys = solarSystemBodies({ epochMs: KERNEL_EPOCH_MS });
  const s21 = J.solveJourney(mm(21)), b21 = J.solveJourney(mm(21, 'brokenplane'));
  const f21 = flyJourney(sys, planFlight(s21)), g21 = flyJourney(sys, planFlight(b21)), d21 = flyJourney(sys, planFlight(J.solveJourney(mm(21, 'direct'))));
  console.log(`  21 d at the Moon, flown: deep-space burn ${(f21.correctionsDv * 1000).toFixed(0)} m/s of corrections (${(s21.legs[1].midDv * 1000).toFixed(0)} of them the planned burn), Mars ${f21.arrivals[1].missKm.toFixed(1)} km off; broken plane ${(g21.correctionsDv * 1000).toFixed(0)} (${(b21.legs[1].midDv * 1000).toFixed(0)} planned), Mars ${g21.arrivals[1].missKm.toFixed(1)} km off; direct ${(d21.correctionsDv * 1000).toFixed(0)} m/s, Mars ${d21.arrivals[1].missKm.toFixed(1)} km off`);
  check('inside 6 deg of 180 the planner takes the deep-space burn; flown, it and the broken plane each correct under 250 m/s and reach Mars within 20 km, against over 500 m/s for the direct arc', !!s21.legs[1].deepSpace && [f21, g21].every((f) => f.correctionsDv < 0.25 && f.arrivals[1].missKm < 20 && !f.impact) && d21.correctionsDv > 0.5);
}

if (header('CASE 13: the deep-space burn, against primer vector theory (Lawden 1963)')) {
  // Earth orbit (200 km) on 16 Nov 2026 to Mars orbit (400 km) on 20 Aug
  // 2027, 180.4 deg round the Sun. Lawden's necessary conditions for an
  // optimal impulsive trajectory [Lawden 1963; Prussing 2010, ch. 2]: the
  // primer vector p (the velocity adjoint) is the unit burn direction at
  // each interior burn, |p| <= 1 everywhere, and at a burn whose place and
  // time are free p-dot is continuous and p . p-dot = 0. The jump in p-dot
  // there is the gradient of the cost with B's place (Lion and Handelsman
  // 1968; Jezewski, NASA TR R-454, 1975). p obeys the same linear equation
  // as a small change in position, so along each arc it is fixed by its two
  // ends through the arc's state transition matrix (here by central
  // differences of propagate: an oracle apart from the planner's search).
  const D = Date.parse;
  const add = (a, b) => a.map((x, i) => x + b[i]), sub = (a, b) => a.map((x, i) => x - b[i]), sc = (a, k) => a.map((x) => x * k);
  const mv = (M, v) => M.map((r) => dot(r, v));
  const inv3 = (m) => { const [a, b, c] = m[0], [d, e, f] = m[1], [g, h, i] = m[2]; const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C;
    return [[A, -(b * i - c * h), b * f - c * e], [B, a * i - c * g, -(a * f - c * d)], [C, -(a * h - b * g), a * e - b * d]].map((r) => r.map((x) => x / det)); };
  const stm = (r0, v0, dt, mu) => {
    const cols = [];
    for (let k = 0; k < 6; k++) {
      const h = k < 3 ? 1 : 1e-6, e = [0, 0, 0]; e[k % 3] = h;
      const p = k < 3 ? propagate(add(r0, e), v0, dt, mu) : propagate(r0, add(v0, e), dt, mu), m = k < 3 ? propagate(sub(r0, e), v0, dt, mu) : propagate(r0, sub(v0, e), dt, mu);
      cols.push([...sc(sub(p.r, m.r), 1 / (2 * h)), ...sc(sub(p.v, m.v), 1 / (2 * h))]);
    }
    const blk = (i0, j0) => [0, 1, 2].map((i) => [0, 1, 2].map((j) => cols[j0 + j][i0 + i]));
    return { rr: blk(0, 0), rv: blk(0, 3), vr: blk(3, 0), vv: blk(3, 3) };
  };
  const E = J.bodyInfo('earth'), M = J.bodyInfo('mars'), rpE = E.radius + 200, rpM = M.radius + 400;
  const em = (dep, via) => ({ start: { body: 'earth', kind: 'orbit', altKm: 200, dateMs: D(dep) }, waypoints: [{ id: 1, body: 'mars', kind: 'orbit', altKm: 400, dateMs: D('2027-08-20T00:00:00Z'), ...(via ? { via } : {}) }] });
  // The primer at the ends: the gradient of each end burn with the excess
  // velocity (sqrt(v^2 + 2 mu / rp) less the circular speed: its slope is
  // v / sqrt(v^2 + 2 mu / rp), under 1, the Oberth effect).
  const primer = (L) => {
    const [A1, A2] = L.arcs, mu = A1.mu, T1 = (A1.t2 - A1.t1) / 1000, T2 = (A2.t2 - A2.t1) / 1000;
    const vB = propagate(A1.r1, A1.v1, T1, mu).v, vi = L.vinfDep, va = L.vinfArr;
    const p0 = sc(unit(vi), norm(vi) / Math.sqrt(dot(vi, vi) + 2 * E.mu / rpE)), pB = unit(sub(A2.v1, vB)), pf = sc(unit(va), -norm(va) / Math.sqrt(dot(va, va) + 2 * M.mu / rpM));
    const S1 = stm(A1.r1, A1.v1, T1, mu), S2 = stm(A2.r1, A2.v1, T2, mu);
    const pd0 = mv(inv3(S1.rv), sub(pB, mv(S1.rr, p0))), before = add(mv(S1.vr, p0), mv(S1.vv, pd0)), after = mv(inv3(S2.rv), sub(pf, mv(S2.rr, pB)));
    let pmax = 0;
    for (let i = 1; i < 40; i++) {
      const a = stm(A1.r1, A1.v1, T1 * i / 40, mu), b = stm(A2.r1, A2.v1, T2 * i / 40, mu);
      pmax = Math.max(pmax, norm(add(mv(a.rr, p0), mv(a.rv, pd0))), norm(add(mv(b.rr, pB), mv(b.rv, after))));
    }
    return { jump: sub(after, before), size: norm(before), along: dot(pB, before) / norm(before), pmax, rB: A2.r1 };
  };
  // The leg's price with B moved (both arcs re-solved), for the gradient.
  const price = (L, rB) => {
    const [A1, A2] = L.arcs, mu = A1.mu, a = J.relState('earth', 'sun', L.depMs), b = J.relState('mars', 'sun', L.arrMs);
    const s1 = lambert(A1.r1, rB, (A1.t2 - A1.t1) / 1000, mu, true), s2 = lambert(rB, b.r, (A2.t2 - A2.t1) / 1000, mu, true);
    return X.departureDv(norm(sub(s1.v1, a.v)), E.mu, rpE) + norm(sub(s2.v1, s1.v2)) + X.captureDv(norm(sub(s2.v2, b.v)), M.mu, rpM, 0);
  };
  const legDv = (x) => x.depDv + x.midDv + x.arrDv;
  const L = J.solveJourney(em('2026-11-16T00:00:00Z')).legs[0], BP = J.solveJourney(em('2026-11-16T00:00:00Z', 'brokenplane')).legs[0];
  const pd = primer(L), pb = primer(BP);
  const grad = (Lg, p) => [0, 1, 2].map((k) => { const e = [0, 0, 0]; e[k] = 2000; return (price(Lg, add(p.rB, e)) - price(Lg, sub(p.rB, e))) / 4000; });
  const gb = grad(BP, pb), gErr = norm(sub(gb, pb.jump)) / norm(pb.jump);
  console.log(`  ${L.transferDeg.toFixed(1)} deg: deep-space burn ${legDv(L).toFixed(4)} km/s, ${(L.midDv * 1000).toFixed(1)} m/s at B (${(100 * (L.mid.ms - L.depMs) / (L.arrMs - L.depMs)).toFixed(1)} % of the flight, ${L.deepSpace.heightDeg.toFixed(2)} deg off the ecliptic); broken plane ${legDv(BP).toFixed(4)}`);
  console.log(`  primer: deep-space burn, p-dot jumps ${(100 * norm(pd.jump) / pd.size).toFixed(1)} % of |p-dot| at B, p . p-dot ${(100 * pd.along).toFixed(1)} %, largest |p| ${pd.pmax.toFixed(5)}; broken plane ${(100 * norm(pb.jump) / pb.size).toFixed(0)} %, ${(100 * pb.along).toFixed(0)} %, ${pb.pmax.toFixed(5)}`);
  console.log(`  the broken plane's cost gradient with B's place, by finite differences, against the jump in p-dot: ${(100 * gErr).toFixed(2)} % apart (${(norm(gb) * 1.496e8 * 1000).toFixed(0)} m/s per au)`);
  check('the jump in p-dot at the broken plane\'s B is the gradient of the cost with its place (to 1 %), and it is large (over half |p-dot|): the broken plane is not optimal', gErr < 0.01 && norm(pb.jump) / pb.size > 0.5);
  check('the deep-space burn meets Lawden\'s conditions: p-dot continuous at B (jump under 10 % of |p-dot|), p . p-dot near 0 (under 15 %), |p| <= 1 (to 1e-3); the broken plane\'s |p| passes 1 (by over 0.005); the burn is cheaper', norm(pd.jump) / pd.size < 0.1 && Math.abs(pd.along) < 0.15 && pd.pmax < 1.001 && pb.pmax > 1.005 && legDv(L) < legDv(BP));

  // The search against a blind one: Nelder-Mead from twelve starts across
  // B's angle and the time, on the same price.
  const a = J.relState('earth', 'sun', L.depMs), mu = L.arcs[0].mu, n = unit([a.r[1] * a.v[2] - a.r[2] * a.v[1], a.r[2] * a.v[0] - a.r[0] * a.v[2], a.r[0] * a.v[1] - a.r[1] * a.v[0]]);
  const u1 = unit(a.r), u2 = [n[1] * u1[2] - n[2] * u1[1], n[2] * u1[0] - n[0] * u1[2], n[0] * u1[1] - n[1] * u1[0]], R = norm(a.r), T = (L.arrMs - L.depMs) / 1000;
  const free = ([th, rho, z, tau]) => {
    if (!(tau > 0.02 && tau < 0.98 && rho > 0.2)) return Infinity;
    const rB = sc(add(add(sc(u1, rho * Math.cos(th)), sc(u2, rho * Math.sin(th))), sc(n, z)), R);
    const b = J.relState('mars', 'sun', L.arrMs), s1 = lambert(a.r, rB, tau * T, mu, true), s2 = s1 && lambert(rB, b.r, (1 - tau) * T, mu, true);
    return s2 ? X.departureDv(norm(sub(s1.v1, a.v)), E.mu, rpE) + norm(sub(s2.v1, s1.v2)) + X.captureDv(norm(sub(s2.v2, b.v)), M.mu, rpM, 0) : Infinity;
  };
  let blind = Infinity;
  for (const th of [0.8, 1.3, 1.8, 2.3]) for (const tau of [0.25, 0.5, 0.75]) {
    let x = [th, 1 + 0.3 * th / 2, 0, tau];
    for (let k = 0; k < 4; k++) x = nelderMead(free, x, [0.1, 0.05, 0.005, 0.05].map((d) => d / (1 + 2 * k)), { iterations: 400 });
    blind = Math.min(blind, free(x));
  }
  console.log(`  a blind search from twelve starts: ${blind.toFixed(4)} km/s, the planner's ${legDv(L).toFixed(4)}`);
  check('no start of the blind search finds the leg more than 0.5 m/s cheaper than the planner\'s search does', legDv(L) - blind < 5e-4);

  // Across the band: never dearer than the direct arc or the broken plane,
  // and its price continuous where it joins the direct arc at the edges
  // (its burn there shrinks to nothing).
  const days = [];
  for (let d = 9; d <= 29; d++) {
    const dep = `2026-11-${String(d).padStart(2, '0')}T00:00:00Z`, x = J.solveJourney(em(dep)).legs[0];
    days.push({ d, x, dv: legDv(x), bp: legDv(J.solveJourney(em(dep, 'brokenplane')).legs[0]), dir: legDv(J.solveJourney(em(dep, 'direct')).legs[0]) });
  }
  const taken = days.filter((q) => q.x.deepSpace), jumps = days.slice(1).map((q, i) => Math.abs(q.dv - days[i].dv));
  console.log(`  leaving 9 to 29 Nov: a deep-space burn on ${taken.length} days (${taken[0]?.d} to ${taken.at(-1)?.d} Nov, its burn ${taken.map((q) => (q.x.midDv * 1000).toFixed(0)).join(' ')} m/s); largest step in price from day to day ${(Math.max(...jumps) * 1000).toFixed(0)} m/s`);
  check('leaving across the band the plan is never dearer than the direct arc or the broken plane (to 0.1 m/s), the burn is under 10 m/s where it takes over from the direct arc, and the price moves under 30 m/s a day', days.every((q) => q.dv <= Math.min(q.bp, q.dir) + 1e-4) && taken[0]?.x.midDv < 0.01 && Math.max(...jumps) < 0.03);

  // Leaving the Moon (CASE 12's stays): the burn's shape is priced with the
  // Moon at its mean phase, so the excess speed leaving the Earth runs as
  // smoothly as the broken plane's; on the day's phase it is cheaper on all
  // but one stay (22 d, where the Moon's phase prices it 23 m/s dearer).
  const mm = (stay) => ({ start: { body: 'earth', kind: 'orbit', altKm: 200, dateMs: D('2026-10-20T00:00:00Z') }, waypoints: [
    { id: 1, body: 'moon', kind: 'orbit', altKm: 100, stayDays: stay, dateMs: D('2026-10-24T00:00:00Z') },
    { id: 2, body: 'mars', kind: 'orbit', altKm: 400, dateMs: D('2027-08-20T00:00:00Z') }] });
  const vd = [], cheaper = [], meanSaved = [];
  for (let stay = 18; stay <= 30; stay++) {
    const x = J.solveJourney(mm(stay)).legs[1], y = J.solveJourney({ ...mm(stay), waypoints: mm(stay).waypoints.map((w, i) => (i === 1 ? { ...w, via: 'brokenplane' } : w)) }).legs[1];
    vd.push(norm(x.vinfDep)); cheaper.push(legDv(x) <= legDv(y)); meanSaved.push(x.deepSpace ? x.deepSpace.brokenMeanDv - x.deepSpace.meanDv : NaN);
  }
  const bend = (q) => Math.max(...q.slice(2).map((x, i) => Math.abs(x - 2 * q[i + 1] + q[i])));
  console.log(`  from the Moon, stays of 18 to 30 d: excess speed ${vd.map((x) => x.toFixed(3)).join(' ')} km/s (largest second difference ${(bend(vd) * 1000).toFixed(1)} m/s); saved at the mean phase ${meanSaved.map((x) => (x * 1000).toFixed(0)).join(' ')} m/s; cheaper on the day on ${cheaper.filter(Boolean).length} of 13`);
  check('from the Moon the plan\'s excess speed runs smoothly (second difference under 20 m/s a day) and the burn saves at the mean phase on every stay', bend(vd) < 0.02 && meanSaved.every((x) => x >= 0) && cheaper.filter(Boolean).length >= 12);
}

if (header("CASE 14: the parking orbit's plane over a stay (Curtis Sec. 4.7)")) {
  // Curtis Ex. 4.8: a 280 by 400 km orbit at 51.43 deg: eq. (4.52) gives
  // -1.0465e-6 rad/s, 5.181 deg a day westward (J2 = 0.0010826, R = 6378 km).
  const w48 = PP.nodeRate(398600, 0.0010826, 6378, 6718, 0.008931, 51.43 * deg);
  console.log(`  Ex 4.8: node ${(w48 * 1e6).toFixed(4)}e-6 rad/s (-1.0465), ${(w48 * DAY / deg).toFixed(3)} deg/d (-5.181)`);
  check('Ex 4.8: the node regresses at -1.0465e-6 rad/s, 5.181 deg a day (to the book\'s last figure)', near(w48 * 1e6, -1.0465, 1e-4) && near(w48 * DAY / deg, -5.181, 5e-4));
  check('eq. (4.52): a retrograde orbit\'s node advances as fast, a polar orbit\'s stands', near(PP.nodeRate(398600, 0.0010826, 6378, 6718, 0, 128.57 * deg), -PP.nodeRate(398600, 0.0010826, 6378, 6718, 0, 51.43 * deg), 1e-18) && Math.abs(PP.nodeRate(398600, 0.0010826, 6378, 6718, 0, 90 * deg)) < 1e-20);

  // The burn from a circular orbit onto an asymptote: in the plane, the
  // tangential burn at the hyperbola's periapsis (Curtis eq. (8.42)); out of
  // it, more, no more than burning at the line of the planes' nodes with
  // the periapsis there (the dihedral angle t from sin d = sin t sin
  // theta_inf), and the same as a scan of 7,200 points round the orbit.
  const mu = J.bodyInfo('mars').mu, rp = J.bodyInfo('mars').radius + 400, vinf = 2.48, n = [0, 0, 1];
  const vc = Math.sqrt(mu / rp), vp = Math.sqrt(vinf ** 2 + 2 * mu / rp), thInf = Math.acos(-1 / X.hyperbolaEccentricity(rp, vinf, mu));
  const brute = (w) => { let b = Infinity; for (let i = 0; i < 7200; i++) { const f = (2 * Math.PI * i) / 7200, r = [rp * Math.cos(f), rp * Math.sin(f), 0], v = [-vc * Math.sin(f), vc * Math.cos(f), 0]; for (const v1 of X.asymptoteVelocities(r, w, mu)) b = Math.min(b, norm([v1[0] - v[0], v1[1] - v[1], v1[2] - v[2]])); } return b; };
  const rows = [0, 5, 15, 25, 45].map((d) => { const w = [vinf * Math.cos(d * deg), 0, vinf * Math.sin(d * deg)], x = PP.leaveCircularDv(n, rp, mu, w).dv, t = Math.asin(Math.sin(d * deg) / Math.sin(thInf)); return { d, x, bound: Math.sqrt(vp * vp + vc * vc - 2 * vp * vc * Math.cos(t)), brute: brute(w) }; });
  console.log(`  leaving 400 km over Mars at 2.48 km/s: ${rows.map((q) => `${q.d} deg ${(q.x * 1000).toFixed(1)} m/s (node bound ${(q.bound * 1000).toFixed(1)}, scan ${(q.brute * 1000).toFixed(1)})`).join('; ')}`);
  check('in the plane, the cheapest burn is Curtis eq. (8.42) to 1 mm/s', near(rows[0].x, X.departureDv(vinf, mu, rp), 1e-6));
  check('out of it: dearer with the angle, never over the node bound, and the 7,200-point scan to 0.1 m/s', rows.every((q, i) => (i === 0 || q.x > rows[i - 1].x) && q.x <= q.bound + 1e-9 && near(q.x, q.brute, 1e-4)));

  // The node's rate in the J2 field (flownNodeRate) against the kernel: a
  // circular orbit 400 km over Mars at 150.6 deg to its equator, flown ten
  // days. Eq. (4.52) is the mean orbit's rate, and the circular orbit at
  // 3,790 km is not quite it: the kernel's node turns 0.15 to 0.6 % faster,
  // as where the orbit starts. The rate flown in the field, within 0.25 %
  // of the kernel's (its start and end points carry the J2 terms within a
  // turn, about 0.1 %).
  const sys = solarSystemBodies({ epochMs: KERNEL_EPOCH_MS, keys: ['mars'] }), ms = D('2027-09-08T00:00:00Z'), t0 = kernelSeconds(new Date(ms));
  const Mars = (t) => { const b = sys.bodiesAt(t).find((x) => x.key === 'mars'), v = [0, 0, 0]; b.eph.velocity(t, v); return { r: b.r.slice(), v }; };
  const cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], un = (a) => a.map((x) => x / norm(a)), dt = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const pole = bodyAxesEqj('mars', new Date(ms))[2], e1 = un(cr(pole, [0, 0, 1])), e2 = cr(pole, e1), inc = 150.6 * deg, z = ZONAL.mars;
  const nodeOf = (r, v) => { const q = cr(pole, cr(r, v)); return Math.atan2(dt(q, e2), dt(q, e1)); };
  const res = [0, 90].map((u0) => {
    const q = e2.map((x, i) => Math.cos(inc) * x + Math.sin(inc) * pole[i]), c = Math.cos(u0 * deg), s = Math.sin(u0 * deg);
    const r = e1.map((x, i) => rp * (c * x + s * q[i])), v = e1.map((x, i) => vc * (-s * x + c * q[i])), M0 = Mars(t0);
    const st = stepCraft(sys, { id: 0, version: 0, r: r.map((x, i) => x + M0.r[i]), v: v.map((x, i) => x + M0.v[i]), t: t0, tEnd: t0 + 10 * DAY, primary: null, burns: [], maxSteps: 5e6 }), M1 = Mars(st.t);
    let d = nodeOf(st.r.map((x, i) => x - M1.r[i]), st.v.map((x, i) => x - M1.v[i])) - nodeOf(r, v);
    const first = PP.nodeRate(mu, z.j2, z.rJ2, rp, 0, inc), turns = Math.round((first * 10 * DAY - d) / (2 * Math.PI));
    d += 2 * Math.PI * turns;
    return { u0, kernel: d / (10 * DAY), first, flown: PP.flownNodeRate({ mu, j2: z.j2, R: z.rJ2, pole, r, v }).rate };
  });
  for (const q of res) console.log(`  from ${q.u0} deg past the node: kernel ${(q.kernel * DAY / deg).toFixed(4)} deg/d, eq. (4.52) ${(q.first * DAY / deg).toFixed(4)} (${((q.kernel / q.first - 1) * 100).toFixed(2)} % off), flown in the J2 field ${(q.flown * DAY / deg).toFixed(4)} (${((q.flown / q.kernel - 1) * 100).toFixed(2)} % off)`);
  check('eq. (4.52) within 1 % of the kernel\'s node 400 km over Mars; the rate flown in the J2 field within 0.25 %', res.every((q) => rel(q.first, q.kernel) < 0.01 && rel(q.flown, q.kernel) < 0.0025));
  // Started circular, the orbit's mean semi-major axis (the osculating one
  // averaged over its turns) is off the starting radius by J2's terms
  // within a turn, as where it starts, and so is its node's rate. Started
  // at the radius moved by that (journeyPlane.js planeContext, as the flight's
  // capture ends at the mean radius), the mean semi-major axis is the
  // planned one, and the rate depends far less on where the orbit starts.
  // What is left is the inclination's own term within a turn, as cos 2u
  // like the radius's: the starts at the node and 90 degrees past it,
  // tilted 0.03 degrees each way, give the rate from 45 degrees.
  const startAt = (u0, di = 0) => {
    const ii = inc + di * deg, q = e2.map((x, i) => Math.cos(ii) * x + Math.sin(ii) * pole[i]), c = Math.cos(u0 * deg), s = Math.sin(u0 * deg);
    const go = (r0) => PP.flownNodeRate({ mu, j2: z.j2, R: z.rJ2, pole, r: e1.map((x, i) => r0 * (c * x + s * q[i])), v: e1.map((x, i) => Math.sqrt(mu / r0) * (-s * x + c * q[i])) });
    const a = go(rp);
    let r0 = rp, b = a;
    for (let it = 0; it < 2; it++) { r0 -= b.aMean - rp; b = go(r0); }
    return { u0, osc: a, mean: b };
  };
  const atMean = [0, 45, 90, 135].map((u0) => startAt(u0));
  const spread = (k) => (Math.max(...atMean.map((x) => x[k].rate)) - Math.min(...atMean.map((x) => x[k].rate))) / Math.abs(atMean[0][k].rate);
  const tilted = [startAt(0, -0.03).mean.rate, startAt(90, 0.03).mean.rate], at45 = atMean[1].mean.rate;
  console.log(`  started circular at ${rp.toFixed(0)} km, 0 to 135 deg past the node: mean a ${atMean.map((x) => x.osc.aMean.toFixed(2)).join(', ')} km, node rates ${(spread('osc') * 100).toFixed(3)} % apart; at the mean radius, ${(spread('mean') * 100).toFixed(3)} % apart; tilted 0.03 deg, the starts at 0 and 90 deg ${tilted.map((x) => ((x / at45 - 1) * 100).toFixed(4)).join(' and ')} % off the one at 45`);
  check('started at the mean radius, the orbit\'s mean semi-major axis is the planned one to 1 m, and its node\'s rates within 0.1 % wherever it starts (from a circular start, 0.3 % or more apart); the rest the inclination\'s term within a turn (tilted 0.03 deg, within 0.005 %)', atMean.every((x) => Math.abs(x.mean.aMean - rp) < 1e-3) && spread('mean') < 1e-3 && spread('osc') > 3e-3 && tilted.every((x) => rel(x, at45) < 5e-5));
  // At Jupiter the kernel's field goes on to J12 (bodies.js ZONAL jn), and
  // J4 and J6 turn the node too: 1.5 Jupiter radii out, 30 deg to its
  // equator, with its moons, flown three days. The kernel's node is
  // averaged over a whole turn at each end, so the terms within a turn
  // cancel. The plan's rate, flown in the same zonal field, within 0.25 %;
  // flown in J2 alone it is 2.5 % slow.
  {
    const jsys = solarSystemBodies({ epochMs: KERNEL_EPOCH_MS, keys: ['jupiter'] }), jms = D('2030-01-01T00:00:00Z'), jt0 = kernelSeconds(new Date(jms));
    const Jc = (t) => { const b = jsys.bodyAt('jupiter', t), v = [0, 0, 0]; b.eph.velocity(t, v); return { r: b.r.slice(), v, mu: b.mu }; };
    const zj = ZONAL.jupiter, J0 = Jc(jt0), jmu = J0.mu, ja = 1.5 * zj.rJ2, ji = 30 * deg, jvc = Math.sqrt(jmu / ja);
    const jp = bodyAxesEqj('jupiter', new Date(jms))[2], f1 = un(cr(jp, [0, 0, 1])), f2 = cr(jp, f1), fq = f2.map((x, i) => Math.cos(ji) * x + Math.sin(ji) * jp[i]);
    const jr = f1.map((x) => ja * x), jv = fq.map((x) => jvc * x);
    const jnode = (r, v) => { const q = cr(jp, cr(r, v)); return Math.atan2(dt(q, f2), dt(q, f1)); };
    const T = 2 * Math.PI * Math.sqrt(ja ** 3 / jmu), N = 24;
    let st = { r: jr.map((x, i) => x + J0.r[i]), v: jv.map((x, i) => x + J0.v[i]), t: jt0 };
    const go = (tEnd) => { const q = stepCraft(jsys, { id: 0, version: 0, r: st.r, v: st.v, t: st.t, tEnd, primary: null, burns: [], maxSteps: 5e6 }); st = { r: q.r, v: q.v, t: q.t }; };
    const turn = () => { const xs = []; for (let k = 0; k < N; k++) { const B = Jc(st.t); xs.push(jnode(st.r.map((x, i) => x - B.r[i]), st.v.map((x, i) => x - B.v[i]))); go(st.t + T / N); } for (let k = 1; k < N; k++) xs[k] -= 2 * Math.PI * Math.round((xs[k] - xs[k - 1]) / (2 * Math.PI)); return xs.reduce((a, b) => a + b, 0) / N; };
    const mA = turn(), tA = jt0 + (T * (N - 1)) / N / 2;
    go(jt0 + 3 * DAY);
    const tB = st.t + (T * (N - 1)) / N / 2;
    let mB = turn();
    const first = PP.nodeRate(jmu, zj.j2, zj.rJ2, ja, 0, ji);
    mB += 2 * Math.PI * Math.round((first * (tB - tA) - (mB - mA)) / (2 * Math.PI));
    const kernel = (mB - mA) / (tB - tA);
    const full = PP.flownNodeRate({ mu: jmu, j2: zj.j2, jn: zj.jn, R: zj.rJ2, pole: jp, r: jr, v: jv }).rate, j2only = PP.flownNodeRate({ mu: jmu, j2: zj.j2, R: zj.rJ2, pole: jp, r: jr, v: jv }).rate;
    console.log(`  Jupiter, 1.5 radii out at 30 deg: kernel ${(kernel * DAY / deg).toFixed(4)} deg/d; flown in its zonal field ${(full * DAY / deg).toFixed(4)} (${((full / kernel - 1) * 100).toFixed(2)} % off); in J2 alone ${(j2only * DAY / deg).toFixed(4)} (${((j2only / kernel - 1) * 100).toFixed(2)} %)`);
    check('at Jupiter the node\'s rate is flown in the kernel\'s zonal field (to J12): within 0.25 % of the kernel\'s, where J2 alone is more than 1.5 % off', rel(full, kernel) < 0.0025 && rel(j2only, kernel) > 0.015);
    // And the planner flies it in that field: a stay in a low Jupiter orbit
    // (36,000 km up) priced with ZONAL's terms beyond J2, and without them.
    const jt = { start: { body: 'earth', kind: 'orbit', altKm: 200, dateMs: D('2030-01-01T00:00:00Z') }, waypoints: [
      { id: 1, body: 'jupiter', kind: 'orbit', altKm: 36000, stayDays: 100, dateMs: D('2032-09-01T00:00:00Z') }, { id: 2, body: 'earth', kind: 'land', altKm: 120, dateMs: D('2035-09-01T00:00:00Z') }] };
    const withJn = J.solveJourney(jt).legs[1].plane, jn = zj.jn;
    let noJn;
    try { delete zj.jn; noJn = J.solveJourney(jt).legs[1].plane; } finally { zj.jn = jn; }
    const fr = (q) => q.rateDegDay / q.firstOrderDegDay;
    console.log(`  a stay 36,000 km over Jupiter, the plan's node against eq. (4.52): x${fr(withJn).toFixed(4)} in its zonal field, x${fr(noJn).toFixed(4)} in J2 alone`);
    check('the planner\'s node at Jupiter takes the field beyond J2 (more than 2 % faster than in J2 alone)', withJn.priced && fr(withJn) > fr(noJn) + 0.02);
  }

  // Where it is priced. A stay of up to 30 days: the capture is aimed for
  // it (journeyCraft.js stayTurned), no extra; at the Moon beyond that,
  // priced by the plane flown in the Moon's field (lunarPlane.js, CASE 20);
  // high over Mars, where the Sun's tide is more than 5 % of J2's pull, not
  // priced.
  const mk = (body, altKm, stayDays, home) => ({ start: { body: 'earth', kind: 'orbit', altKm: 200, dateMs: D(body === 'moon' ? '2026-12-01T00:00:00Z' : '2026-11-01T00:00:00Z') }, waypoints: [
    { id: 1, body, kind: 'orbit', altKm, stayDays, dateMs: D(body === 'moon' ? '2026-12-05T00:00:00Z' : '2027-09-07T00:00:00Z') }, { id: 2, body: 'earth', kind: 'land', altKm: 120, dateMs: D(home) }] });
  const short = J.solveJourney(mk('mars', 400, 30, '2028-08-10T00:00:00Z')).legs[1].plane, moonS = J.solveJourney(mk('moon', 100, 3, '2026-12-12T00:00:00Z')).legs[1].plane;
  const moonL = J.solveJourney(mk('moon', 100, 40, '2027-01-20T00:00:00Z')).legs[1].plane, high = J.solveJourney(mk('mars', 30000, 364, '2029-08-10T00:00:00Z')).legs[1].plane;
  console.log(`  a month at Mars: ${short.aimed ? 'aimed' : 'priced'}; 3 d at the Moon: ${moonS.aimed ? 'aimed' : '?'}; 40 d at the Moon: ${moonL.priced && !moonL.aimed ? `priced, ${moonL.angleDeg.toFixed(1)} deg off` : '?'} (${moonL.model}); 30,000 km over Mars: ${high.why}`);
  check('up to 30 days the capture is aimed for the plane (no extra); beyond, at the Moon priced by its field, and high over Mars not priced, and why', short.aimed && short.extraDv === 0 && moonS.aimed && moonL.priced && !moonL.aimed && moonL.model === 'moon' && !high.priced && /Sun/.test(high.why));

  // The window strip prices each date with the plane as a stay to that
  // date would turn it, and the lamp points at the day near the planned
  // one the plane holds the way out.
  const rt = mk('mars', 400, 364, '2029-08-10T00:00:00Z'), sol = J.solveJourney(rt), prof = F.legProfile(rt, 1, { sol }), price = J.planePricer(sol, 1);
  const q = prof.points.find((x) => x.ms - sol.stops[1].arrMs > 60 * DAY_MS), Lq = J.solveLeg(sol.stops[1], sol.stops[2], q.ms, q.ms + q.tofDays * DAY_MS);
  check('the strip leaving Mars: every 2 days (the plane comes round in 40), each point the leg solved then with its plane\'s extra', prof.stepDays === 2 && near(Lq.depDv + Lq.arrDv + price(Lq), q.dv, 1e-9) && price(Lq) > 0);
  const lamp = F.assess(rt, sol, { profiles: [null, prof] }).find((l) => l.key === 'parking');
  console.log(`  parking orbit lamp: ${lamp?.text}`);
  check('the parking orbit lamp: the day near the planned one, at under half the planned day\'s extra', lamp?.level === 'caution' && lamp.bestMs === prof.plane.ms && prof.plane.dv < sol.legs[1].depDv + sol.legs[1].arrDv - sol.legs[1].plane.extraDv / 2);
}

if (header('CASE 15: burn nodes on a leg of two arcs (a deep-space burn, a bi-elliptic leg)')) {
  // A node with no burn leaves a two-arc leg as planned (its arcs are
  // Lambert's, so on target to 1 m and the same delta-v, as CASE 6 for one
  // arc); the burn at the break is still flown, putting the craft on the
  // planned second arc's velocity.
  const mm = (nodes) => ({ start: { body: 'earth', kind: 'orbit', altKm: 200, dateMs: D('2026-10-20T00:00:00Z') }, waypoints: [
    { id: 1, body: 'moon', kind: 'orbit', altKm: 100, stayDays: 23, dateMs: D('2026-10-24T00:00:00Z') },
    { id: 2, body: 'mars', kind: 'orbit', altKm: 400, dateMs: D('2027-08-20T00:00:00Z'), ...(nodes ? { nodes } : {}) }] });
  const s0 = J.solveJourney(mm()), L0 = s0.legs[1], at = (f) => L0.depMs + f * (L0.arrMs - L0.depMs);
  const node = (f, n = {}) => [{ id: 7, ms: at(f), pro: 0, nor: 0, rad: 0, ...n }];
  const before = J.solveJourney(mm(node(0.25))), after = J.solveJourney(mm(node(0.75)));
  console.log(`  deep-space burn, a node with no burn before the break: misses Mars by ${(before.legs[1].missKm * 1000).toFixed(3)} m, break ${(before.legs[1].midDv * 1000).toFixed(3)} m/s (planned ${(L0.midDv * 1000).toFixed(3)}); after it: ${(after.legs[1].missKm * 1000).toFixed(3)} m`);
  check('a node with no burn before or after the break leaves the deep-space burn as planned: on target to 1 m, the same delta-v to 1e-9 km/s', [before, after].every((s) => s.legs[1].shaped && s.legs[1].missKm < 1e-3 && Math.abs(s.totalDv - s0.totalDv) < 1e-9 && Math.abs(s.legs[1].midDv - L0.midDv) < 1e-9));
  const pushed = J.solveJourney(mm(node(0.25, { pro: 0.05 }))), aimed = J.solveJourney(J.aimNode(mm(node(0.25, { pro: 0.05 })), 1, 7));
  console.log(`  a 50 m/s prograde node before the break: misses by ${(pushed.legs[1].missKm / 1e3).toFixed(0)} thousand km, the break ${(pushed.legs[1].midDv * 1000).toFixed(1)} m/s; aimed (at the break point): ${(aimed.legs[1].missKm * 1000).toFixed(3)} m off, total ${aimed.totalDv.toFixed(6)} km/s against ${s0.totalDv.toFixed(6)}`);
  check('a push before the break misses and the break burn pays for it; aiming the node at the break point brings it back on target to 1 m and to the plan\'s delta-v (1e-6 km/s)', pushed.legs[1].missKm > 1e5 && pushed.legs[1].midDv > L0.midDv && aimed.legs[1].missKm < 1e-3 && Math.abs(aimed.totalDv - s0.totalDv) < 1e-6);
  // Bi-elliptic, Earth to Mars: its apoapsis burn kept under a node.
  const em = { start: { body: 'earth', kind: 'orbit', altKm: 200, dateMs: D('2026-11-01T00:00:00Z') }, waypoints: [{ id: 1, body: 'mars', kind: 'orbit', altKm: 400, dateMs: D('2027-08-20T00:00:00Z') }] };
  const jb = J.applyOption(em, 0, J.legOptions(em, 0, { search: false }).options.find((o) => o.type === 'bielliptic')), sb = J.solveJourney(jb), Lb = sb.legs[0];
  const zb = J.solveJourney({ ...jb, waypoints: [{ ...jb.waypoints[0], nodes: [{ id: 3, ms: Lb.depMs + 0.3 * (Lb.mid.ms - Lb.depMs), pro: 0, nor: 0, rad: 0 }] }] });
  console.log(`  bi-elliptic to Mars, a node with no burn on the way out: misses by ${(zb.legs[0].missKm * 1000).toFixed(0)} m over ${Lb.tofDays.toFixed(0)} d, the apoapsis burn ${(zb.legs[0].midDv * 1000).toFixed(3)} m/s (planned ${(Lb.midDv * 1000).toFixed(3)})`);
  check('and on a bi-elliptic leg: on target to 1 km (its second arc is Lambert\'s with up to a revolution), the apoapsis burn the same to 1e-6 km/s', zb.legs[0].missKm < 1 && Math.abs(zb.legs[0].midDv - Lb.midDv) < 1e-6);

  // The flight: no aim at the break before nodes that shape the way to it;
  // a two-arc leg's departure, if it waits, re-aimed at its break point.
  const pb = planFlight(pushed), aimSun = pb.events.filter((e) => e.kind === 'aim' && e.body === 'sun');
  const rt = { start: { body: 'earth', kind: 'orbit', altKm: 200, dateMs: D('2026-11-01T00:00:00Z') }, waypoints: [
    { id: 1, body: 'mars', kind: 'orbit', altKm: 400, stayDays: 30, dateMs: D('2027-09-07T00:00:00Z') },
    { id: 2, body: 'earth', kind: 'orbit', altKm: 300, dateMs: D('2028-08-01T00:00:00Z') }] };
  const rb = J.solveJourney(J.applyOption(rt, 1, J.legOptions(rt, 1, { search: false }).options.find((o) => o.type === 'bielliptic')));
  const dep = planFlight(rb).events.find((e) => e.kind === 'depart' && e.body === 'mars');
  check('the flight: no aim at the break point ahead of a node before it; a bi-elliptic departure from Mars re-aimed, if it waits, at its apoapsis point', aimSun.length === 0 && dep?.reaim?.arrMs === rb.legs[1].mid.ms && !!dep.reaim.toEqj);
  const sys = solarSystemBodies({ epochMs: KERNEL_EPOCH_MS }), fl = flyJourney(sys, planFlight(J.solveJourney(mm(node(0.25, { pro: 0.02 })))));
  console.log(`  deep-space burn with a 20 m/s node before the break, flown: Mars ${fl.arrivals[1].missKm.toFixed(1)} km off the planned periapsis, corrections ${(fl.correctionsDv * 1000).toFixed(0)} m/s`);
  check('flown in the full model: the node as planned, Mars within 20 km of plan', !fl.impact && fl.arrivals[1].missKm < 20 && fl.burns.length >= 3);
}

if (header('CASE 16: reaching a moon via its planet: Mars orbit to the Moon, flown')) {
  // Mars orbit to lunar orbit, and to a landing, on the leg's porkchop
  // optimum. The leg is solved about the Sun to the Earth; the flight aims
  // at the Moon itself, with the B-plane point from the excess velocity
  // about the Moon where it is on the day (journeyLeg.js moonArr). Aimed at the
  // Earth's centre plus the Moon's periapsis offset, as it was, the craft
  // hit the Earth.
  const sys = solarSystemBodies({ epochMs: KERNEL_EPOCH_MS });
  const toMoon = (kind) => {
    let j = { start: { body: 'mars', kind: 'orbit', altKm: 400, dateMs: D('2028-06-01T00:00:00Z') }, waypoints: [{ id: 1, body: 'moon', kind, altKm: 100, stayDays: 3, dateMs: D('2029-02-06T00:00:00Z') }] };
    j = J.applyOption(j, 0, J.legOptions(j, 0).options.find((x) => x.type === 'porkchop'));
    const s = J.solveJourney(j), p = planFlight(s), f = flyJourney(sys, p);
    return { s, p, f };
  };
  const o = toMoon('orbit'), L = o.s.legs[0];
  const cap = Number(/capture at moon: (\d+) m\/s/.exec(o.f.log.join('\n'))?.[1] ?? NaN) / 1000;
  console.log(`  Mars ${new Date(L.depMs).toISOString().slice(0, 10)} to the Moon ${new Date(L.arrMs).toISOString().slice(0, 10)}: ${L.moonArr.speed.toFixed(3)} km/s about the Moon; Moon ${o.f.arrivals[0].missKm.toFixed(1)} km off the planned periapsis; capture ${(cap * 1000).toFixed(0)} m/s against the plan's ${(L.arrDv * 1000).toFixed(0)}; corrections ${(o.f.correctionsDv * 1000).toFixed(0)} m/s`);
  check('Mars orbit to lunar orbit, flown in the full model: aimed at the Moon, its periapsis within 20 km of plan, the capture within 5 % of its price, no trouble', o.p.events.filter((e) => e.kind === 'aim').every((e) => e.body === 'moon') && o.f.arrivals[0].missKm < 20 && Math.abs(cap / L.arrDv - 1) < 0.05 && flightTrouble(o.p, o.f).length === 0);
  // Landing: the long capture (2 km/s, against 0.8 from the Earth) leaves
  // the parking orbit eccentric, so the descent orbit burn is worked out
  // from the orbit the craft is in.
  const l = toMoon('land'), down = l.f.landings[0];
  console.log(`  and down on the Moon: ${l.f.log.find((x) => x.startsWith('landed')) ?? l.f.log.find((x) => x.startsWith('descent'))}`);
  check('Mars orbit to a Moon landing, flown: down under 3 m/s, no trouble', down?.body === 'moon' && down.speed < 0.003 && flightTrouble(l.p, l.f).length === 0);
}

if (header('CASE 17: the planets\' major moons, flown with their gravity: Europa, Titan')) {
  // The kernel pulls with the planets' major moons (bodies.js splits a
  // planet's system near it), so the flight treats them as it does the
  // Moon: aims without the moon's pull, approach trims, a capture, a
  // descent or an entry, and a departure onto the moon's own excess
  // velocity. Before, a moon had no gravity in the flight: one aim, a
  // rendezvous, and Earth orbit to Europa orbit came in 300 km low and hit
  // Europa. Each journey from Earth orbit on 1 January 2027, on the
  // planner's porkchop option (and the best phase, leaving Europa).
  const sys = solarSystemBodies({ epochMs: KERNEL_EPOCH_MS });
  const fly = (waypoints, phase = false) => {
    let j = { start: { body: 'earth', kind: 'orbit', altKm: 200, dateMs: D('2027-01-01T00:00:00Z') }, waypoints };
    j = J.applyOption(j, 0, J.legOptions(j, 0).options.find((x) => x.type === 'porkchop'));
    if (phase) j = J.applyOption(j, 1, J.legOptions(j, 1).options.find((x) => x.type === 'phase'));
    const s = J.solveJourney(j), p = planFlight(s), f = flyJourney(sys, p);
    return { s, p, f, trouble: flightTrouble(p, f) };
  };
  const num = (re, log) => Number(re.exec(log.join('\n'))?.[1] ?? NaN) / 1000;

  // Earth orbit to Europa orbit and home, leaving on the best day of a
  // 30-day stay.
  const rt = fly([{ id: 1, body: 'europa', kind: 'orbit', altKm: 300, stayDays: 30, dateMs: D('2030-01-01T00:00:00Z') },
    { id: 2, body: 'earth', kind: 'orbit', altKm: 300, dateMs: D('2034-01-01T00:00:00Z') }], true);
  const L0 = rt.s.legs[0], L1 = rt.s.legs[1], eu = rt.f.arrivals[0], home = rt.f.arrivals[1];
  const cap = num(/capture at europa: (\d+) m\/s/, rt.f.log), dep = num(/depart europa: (\d+) m\/s/, rt.f.log);
  // (A leg of two arcs, a deep-space burn's, aims first at its break point,
  // about the Sun.)
  const aimsIn = rt.p.events.filter((e) => e.kind === 'aim' && e.ms < L0.arrMs && e.body !== L0.central);
  console.log(`  Earth ${new Date(L0.depMs).toISOString().slice(0, 10)} to Europa ${new Date(L0.arrMs).toISOString().slice(0, 10)}: ${L0.moonArr.speed.toFixed(3)} km/s about Europa, ${aimsIn.length} aims; Europa ${eu.missKm.toFixed(1)} km off the planned periapsis (tolerance 5 km); capture ${(cap * 1000).toFixed(0)} m/s against the plan's ${(L0.arrDv * 1000).toFixed(0)}, ${(100 * (cap / L0.arrDv - 1)).toFixed(1)} % (tolerance 3 %)`);
  check('Earth orbit to Europa orbit, flown in the full model: every aim at Europa, its periapsis within 5 km of plan, the capture within 3 % of its price, the orbit held through the stay', aimsIn.every((e) => e.body === 'europa') && eu.missKm < 5 && Math.abs(cap / L0.arrDv - 1) < 0.03 && !rt.f.impact);
  const aimsOut = rt.f.log.slice(rt.f.log.findIndex((l) => l.startsWith('depart europa'))).filter((l) => l.startsWith('aim at')).map((l) => Number(/: ([\d.]+) m\/s/.exec(l)[1]));
  console.log(`  leaving Europa ${new Date(L1.depMs).toISOString().slice(0, 16)}: ${rt.f.log.find((l) => l.startsWith('depart europa'))}; the plan's ${(L1.depDv * 1000).toFixed(0)} for ${L1.moonDep.speed.toFixed(3)} km/s about Europa: ${(100 * (dep / L1.depDv - 1)).toFixed(1)} % (tolerance 3 %); the aims after it ${aimsOut.map((x) => x.toFixed(1)).join(', ')} m/s; Earth ${home.missKm.toFixed(1)} km off (tolerance 20 km)`);
  check('leaving Europa for Earth via Jupiter: the burn flown within 3 % of the plan\'s price (by Europa\'s real place), the first aim after it under 10 m/s, Earth within 20 km of plan, no trouble', Math.abs(dep / L1.depDv - 1) < 0.03 && aimsOut[0] < 10 && home.missKm < 20 && rt.trouble.length === 0);
  // The parking orbit's plane: set by the last aim down Jupiter's well, two
  // days out, to hold the way out as the six-day stay turns it (ten degrees:
  // left to the trims inside Europa's sphere, it stayed ten degrees off, and
  // the departure cost 0.9 % over its price).
  const planeOff = Number(/trim at europa: .*?the plane (-?[\d.]+) to (-?[\d.]+) deg off/.exec(rt.f.log.join('\n'))?.[2] ?? NaN);
  console.log(`  Europa's parking orbit: its plane ${planeOff.toFixed(2)} deg off the way out at the trims (tolerance 0.5 deg); the departure ${(100 * (dep / L1.depDv - 1)).toFixed(1)} % over its price (tolerance 1 %)`);
  check('the parking orbit at Europa holds the way out (as the stay turns it) to 0.5 deg, so leaving costs within 1 % of the price', Math.abs(planeOff) < 0.5 && Math.abs(dep / L1.depDv - 1) < 0.01);

  // Down on Europa, from the low orbit.
  const ld = fly([{ id: 1, body: 'europa', kind: 'land', altKm: 300, stayDays: 3, dateMs: D('2030-01-01T00:00:00Z') }]);
  const down = ld.f.landings[0];
  console.log(`  down on Europa: ${ld.f.log.find((x) => x.startsWith('landed')) ?? ld.f.log.find((x) => x.startsWith('descent'))} (tolerance 3 m/s)`);
  check('Earth orbit to a Europa landing, flown: a descent, down under 3 m/s, no trouble', down?.body === 'europa' && down.how === 'descent' && down.speed < 0.003 && ld.trouble.length === 0);

  // Titan: through its atmosphere, the entry at the planned height.
  const ti = fly([{ id: 1, body: 'titan', kind: 'land', altKm: 1000, stayDays: 3, dateMs: D('2030-01-01T00:00:00Z') }]);
  const entry = ti.f.landings[0];
  console.log(`  Titan entry ${new Date(ti.s.legs[0].arrMs).toISOString().slice(0, 10)}: ${ti.s.legs[0].moonArr.speed.toFixed(3)} km/s about Titan; perigee ${entry?.entryKm?.toFixed(2)} km up against 1000 planned (tolerance 5 km)`);
  check('Earth orbit to Titan, flown: aimed at Titan, an entry at the planned height within 5 km, no trouble', ti.p.events.filter((e) => e.kind === 'aim').every((e) => e.body === 'titan') && entry?.how === 'entry' && Math.abs(entry.entryKm - 1000) < 5 && ti.trouble.length === 0);

  // A flyby of Europa reached via Jupiter: aimed at Europa (by the excess
  // velocity about it, journeyLeg.js moonArr), not at Jupiter.
  const fb = fly([{ id: 1, body: 'europa', kind: 'flyby', altKm: 500, dateMs: D('2030-01-01T00:00:00Z') }]);
  console.log(`  Europa flyby: ${fb.p.events.filter((e) => e.kind === 'aim').map((e) => e.body).join(', ')}; closest ${fb.f.arrivals[0].closest.toFixed(1)} km from Europa's centre, planned ${fb.f.arrivals[0].plannedRp.toFixed(1)} (tolerance 5 km)`);
  // (The plan's way on past Europa falls to 3,098 km from Jupiter's centre,
  // so the flight is flown on and hits Jupiter, as the plan says: CASE 26.
  // It used to stop an hour past Europa, with no trouble.)
  check('a flyby of Europa via Jupiter is aimed at Europa and passes within 5 km of the planned periapsis; flown on, it falls into Jupiter as its plan does, and that is its only trouble', fb.p.events.filter((e) => e.kind === 'aim').every((e) => e.body === 'europa') && fb.f.arrivals[0].missKm < 5 && fb.s.legs[0].moonArr.rp < J.bodyInfo('jupiter').radius && fb.f.impact?.body === 'jupiter' && fb.trouble.join() === 'it hits Jupiter');
}

if (header("CASE 18: a craft's own first leg near 180 degrees round the Sun (Abilleira 2007; Lawden 1963)")) {
  // A craft in heliocentric orbit near the Earth (where the Earth was two
  // days before, its orbit tilted 1 deg about the radius) sent to Mars
  // orbit (400 km) on 20 Aug 2027, leaving 9 to 29 Nov 2026: about 180 deg
  // round the Sun. The direct arc's plane is ill-defined there (Abilleira,
  // ISSFD 2007, Sec. I), so the first leg, from the craft's own state, is
  // flown as CASE 12's and 13's legs between bodies are: a broken plane
  // whose first arc keeps the craft's own orbit plane, or a deep-space
  // burn from it (Lawden's optimal impulse, CASE 13), where it costs less.
  const D = Date.parse;
  const sub = (a, b) => a.map((x, i) => x - b[i]);
  // (Rodrigues' rotation of v about the unit axis k by t.)
  const rot = (v, k, t) => { const c = Math.cos(t), s = Math.sin(t), x = cross(k, v); return v.map((vi, i) => vi * c + x[i] * s + k[i] * dot(k, v) * (1 - c)); };
  const t0 = D('2026-11-16T00:00:00Z'), MU_S = J.bodyInfo('sun').mu;
  const e0 = J.relState('earth', 'sun', t0 - 2 * DAY_MS), s0 = { r: e0.r, v: rot(e0.v, unit(e0.r), 1 * deg) };
  const at = (ms) => { const p = propagate(s0.r, s0.v, (ms - t0) / 1000, MU_S); return { r: p.r, v: p.v }; };
  const cj = (dep, via) => ({ start: { body: 'earth', kind: 'craft', dateMs: dep, state: at(dep) }, waypoints: [{ id: 1, body: 'mars', kind: 'orbit', altKm: 400, dateMs: D('2027-08-20T00:00:00Z'), ...(via ? { via } : {}) }] });
  const legDv = (x) => x.depDv + x.midDv + x.arrDv;
  const dep18 = D('2026-11-18T00:00:00Z'), j18 = cj(dep18), s18 = J.solveJourney(j18), L = s18.legs[0], ds = L.deepSpace;
  const BP = J.solveJourney(cj(dep18, 'brokenplane')).legs[0], DIR = J.solveJourney(cj(dep18, 'direct')).legs[0];
  console.log(`  leaving 18 Nov: ${L.transferDeg.toFixed(2)} deg round the Sun; direct ${legDv(DIR).toFixed(3)} km/s on a plane tilted ${ds?.directIncDeg.toFixed(1)} deg to the craft's; broken plane ${legDv(BP).toFixed(3)}; the plan's deep-space burn ${legDv(L).toFixed(3)}, ${(L.midDv * 1000).toFixed(0)} m/s on ${new Date(L.mid.ms).toISOString().slice(0, 10)}`);
  check('at 180.4 deg from the craft the direct arc tilts over 10 deg and costs over twice the plan; the planner takes a deep-space burn, cheaper than the broken plane', Math.abs(L.transferDeg - 180) < 1 && ds?.directIncDeg > 10 && legDv(DIR) > 2 * legDv(L) && L.arcs.length === 2 && legDv(L) < legDv(BP) && L.geometry === 'craft');
  // The in-plane reference is the craft's own orbit plane, not the Earth's.
  const c = at(dep18), nC = unit(cross(c.r, c.v)), e = J.relState('earth', 'sun', dep18), nE = unit(cross(e.r, e.v)), a1 = BP.arcs[0];
  const tiltC = Math.acos(Math.min(1, dot(nC, unit(cross(a1.r1, a1.v1))))) / deg, tiltE = Math.acos(Math.min(1, dot(nE, unit(cross(a1.r1, a1.v1))))) / deg;
  const B = propagate(a1.r1, a1.v1, (a1.t2 - a1.t1) / 1000, a1.mu), a2 = BP.arcs[1], end = propagate(a2.r1, a2.v1, (a2.t2 - a2.t1) / 1000, a2.mu), m = J.relState('mars', 'sun', BP.arrMs);
  console.log(`  broken plane: its first arc ${tiltC.toExponential(1)} deg off the craft's orbit plane (${tiltE.toFixed(3)} deg off the Earth's); from the craft's place ${norm(sub(a1.r1, c.r)).toExponential(1)} km; two-body gaps at the break ${norm(sub(B.r, a2.r1)).toExponential(1)} km and at Mars ${norm(sub(end.r, m.r)).toExponential(1)} km`);
  check('the broken plane\'s first arc leaves from the craft (to 1 m) in the craft\'s own orbit plane (to 1e-6 deg; the Earth\'s is 0.5 deg or more off), and the arcs join and reach Mars (to 1 m, two-body)', norm(sub(a1.r1, c.r)) < 1e-3 && tiltC < 1e-6 && tiltE > 0.5 && norm(sub(B.r, a2.r1)) < 1e-3 && norm(sub(end.r, m.r)) < 1e-3);

  // Over neighbouring dates: never dearer than the direct arc or the
  // broken plane, and smooth, where the direct arc's price leaps.
  const days = [];
  for (let d = 9; d <= 29; d++) {
    const dep = D(`2026-11-${String(d).padStart(2, '0')}T00:00:00Z`), x = J.solveJourney(cj(dep)).legs[0];
    days.push({ d, x, dv: legDv(x), bp: legDv(J.solveJourney(cj(dep, 'brokenplane')).legs[0]), dir: legDv(J.solveJourney(cj(dep, 'direct')).legs[0]) });
  }
  const bend = (q) => Math.max(...q.slice(2).map((x, i) => Math.abs(x - 2 * q[i + 1] + q[i])));
  const taken = days.filter((q) => q.x.deepSpace), bPlan = bend(days.map((q) => q.dv)), bDir = bend(days.map((q) => q.dir));
  console.log(`  leaving 9 to 29 Nov: a deep-space burn on ${taken.length} days (${taken[0]?.d} to ${taken.at(-1)?.d} Nov, its burn ${taken.map((q) => (q.x.midDv * 1000).toFixed(0)).join(' ')} m/s); price ${days.map((q) => q.dv.toFixed(3)).join(' ')} km/s; largest second difference ${(bPlan * 1000).toFixed(1)} m/s, direct ${(bDir * 1000).toFixed(0)} m/s (tolerances 0.1 m/s, 10 m/s, 20 m/s)`);
  check('from the craft across the band the plan is never dearer than the direct arc or the broken plane (to 0.1 m/s), its burn under 10 m/s where it takes over from the direct arc, and its price smooth (second difference under 20 m/s a day) where the direct arc\'s leaps (over 1 km/s)', days.every((q) => q.dv <= Math.min(q.bp, q.dir) + 1e-4) && taken[0]?.x.midDv < 0.01 && bPlan < 0.02 && bDir > 1);

  // The lamp and the options see it too.
  const lamp = F.assess(j18, s18, {}).find((l) => l.key === 'plane'), opts = J.legOptions(j18, 0, { search: false }).options;
  console.log(`  the plane lamp: ${lamp?.text}; options ${opts.filter((o) => ['lambert', 'brokenplane', 'direct'].includes(o.type)).map((o) => `${o.name} ${o.dv.toFixed(3)}`).join(', ')}`);
  check('the plane lamp gives the deep-space burn\'s date; the options list the broken plane and the direct arc from the craft, both dearer', lamp?.level === 'caution' && Math.abs(lamp.bestMs - ds.ms) < 1 && Math.abs(opts.find((o) => o.type === 'brokenplane')?.dv - legDv(BP)) < 1e-9 && Math.abs(opts.find((o) => o.type === 'direct')?.dv - legDv(DIR)) < 1e-9 && legDv(BP) > legDv(L));

  // Flown in the full model: the craft's first burn is the impulse onto the
  // first arc, then an aim at B, the burn there, and the aims at Mars; the
  // direct arc's aims pay to follow a plane that will not hold.
  const sys = solarSystemBodies({ epochMs: KERNEL_EPOCH_MS });
  const p18 = planFlight(s18), imp = p18.events[0], aimB = p18.events.find((x) => x.kind === 'aim');
  const f18 = flyJourney(sys, p18), fB = flyJourney(sys, planFlight(J.solveJourney(cj(dep18, 'brokenplane')))), fD = flyJourney(sys, planFlight(J.solveJourney(cj(dep18, 'direct'))));
  console.log(`  planned: an impulse of ${(norm(imp.dvEqj) * 1000).toFixed(1)} m/s (the leg's ${(L.depDv * 1000).toFixed(1)}), then an aim ${((aimB.ms - L.depMs) / 3600e3).toFixed(1)} h out at B, for the burn's time (${((aimB.arrive - L.mid.ms) / 1000).toFixed(0)} s off it)`);
  console.log(`  flown: deep-space burn ${(f18.correctionsDv * 1000).toFixed(0)} m/s of corrections (${(L.midDv * 1000).toFixed(0)} planned), Mars ${f18.arrivals[0].missKm.toFixed(1)} km off; broken plane ${(fB.correctionsDv * 1000).toFixed(0)} m/s, ${fB.arrivals[0].missKm.toFixed(1)} km; direct ${(fD.correctionsDv * 1000).toFixed(0)} m/s, ${fD.arrivals[0].missKm.toFixed(1)} km (tolerances 250 m/s, 20 km)`);
  check('planFlight flies the craft\'s first leg: an impulse onto its first arc (the leg\'s burn, to 1 mm/s), then an aim at B; flown, the deep-space burn and the broken plane correct under 250 m/s and reach Mars within 20 km, against over 500 m/s for the direct arc', imp.kind === 'impulse' && Math.abs(norm(imp.dvEqj) - L.depDv) < 1e-6 && aimB.arrive === L.mid.ms && [f18, fB].every((f) => f.correctionsDv < 0.25 && f.arrivals[0].missKm < 20 && !f.impact && f.trouble.length === 0) && fD.correctionsDv > 0.5);
}

if (header('CASE 19: near 180 degrees, a choice by hand can be undone')) {
  // Each option's price is the leg the option gives (the solver's own,
  // to 1e-9 km/s), and the planner's choice stays in the list after the
  // direct arc or the broken plane is chosen by hand.
  const D = Date.parse;
  const mm = (via) => ({ start: { body: 'earth', kind: 'orbit', altKm: 200, dateMs: D('2026-10-20T00:00:00Z') }, waypoints: [
    { id: 1, body: 'moon', kind: 'orbit', altKm: 100, stayDays: 23, dateMs: D('2026-10-24T00:00:00Z') },
    { id: 2, body: 'mars', kind: 'orbit', altKm: 400, dateMs: D('2027-08-20T00:00:00Z'), ...(via ? { via } : {}) }] });
  const legCost = (j) => { const L = J.solveJourney(j).legs[1]; return L.depDv + L.arrDv + L.midDv; };
  const kind = (j) => { const L = J.solveJourney(j).legs[1]; return L.deepSpace ? 'deep-space burn' : L.brokenPlane ? 'broken plane' : 'direct'; };
  const own = legCost(mm());
  for (const via of [null, 'direct', 'brokenplane']) {
    const j = mm(via), opts = J.legOptions(j, 1, { search: false }).options.filter((o) => ['lambert', 'direct', 'brokenplane', 'deepspace'].includes(o.type));
    const used = opts.map((o) => ({ o, j2: J.applyOption(j, 1, o) })).map(({ o, j2 }) => ({ o, kind: kind(j2), err: Math.abs(legCost(j2) - o.dv) }));
    console.log(`  chosen ${via ?? 'by the planner'}: ${used.map((u) => `${u.o.name} ${u.o.dv.toFixed(3)} (gives the ${u.kind}, off by ${u.err.toExponential(0)})`).join('; ')}`);
    const back = used.find((u) => u.o.type === 'lambert');
    check(`chosen ${via ?? 'by the planner'}: the deep-space burn, the broken plane and the direct arc each listed once, each priced as the leg it gives (1e-9 km/s), and one of them hands the leg back to the planner at ${own.toFixed(3)} km/s`,
      used.length === 3 && new Set(used.map((u) => u.kind)).size === 3 && used.every((u) => u.err < 1e-9) && back?.kind === 'deep-space burn' && Math.abs(back.o.dv - own) < 1e-9);
  }
}

// The 75-day stay 200 km up, as CASE 20 flies it, for CASE 21 (so the two
// run together: scripts/test.mjs).
let moon200 = null;
if (header('CASE 20: a long stay in lunar orbit: the plane flown in the Moon\'s field (lunarPlane.js)')) {
  // The averaged model, by itself. With the field's J2 alone it is Curtis
  // eq. (4.52) [1]; with the Earth's tide alone, the quadrupole tide's
  // torque (Tremaine et al. 2009 [10], eq. (19) at e = 0), here by a
  // circular orbit flown with the tide's force and averaged by hand.
  const sys = solarSystemBodies({ epochMs: KERNEL_EPOCH_MS });
  const a = 1738 + 100, mu = LP.GRAIL_FIELD.gm, R = LP.GRAIL_FIELD.radius, w = Math.sqrt(mu / a ** 3), i0 = 60 * deg;
  const n = [Math.sin(i0), 0, Math.cos(i0)], I = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], far = [1e12, 0, 0];
  const C = LP.GRAIL_FIELD.C, j2 = -C[2][0] * Math.sqrt(5);
  const onlyJ2 = { ...LP.GRAIL_FIELD, C: LP.GRAIL_FIELD.C.map((r, k) => r.map((c, m) => (k === 2 && m === 0 ? c : 0))), S: LP.GRAIL_FIELD.S.map((r) => r.map(() => 0)) };
  const dJ2 = LP.moonPlaneRate(n, a, LP.makeScene(I, far, far, onlyJ2), { degree: 2 });
  const nodeJ2 = dJ2[1] / Math.sin(i0), eq452 = PP.nodeRate(mu, j2, R, a, 0, i0);
  console.log(`  J2 alone, 100 km over the Moon at 60 deg: the node ${(nodeJ2 * DAY / deg).toFixed(5)} deg/d, eq. (4.52) ${(eq452 * DAY / deg).toFixed(5)}; the inclination ${(dJ2[0] * Math.cos(i0) - dJ2[2] * Math.sin(i0)).toExponential(1)} rad/s`);
  check('the averaged field with J2 alone regresses the node at Curtis eq. (4.52)\'s rate, to 1e-9, and keeps the inclination', rel(nodeJ2, eq452) < 1e-9 && Math.abs(dJ2[0] * Math.cos(i0) - dJ2[2] * Math.sin(i0)) < 1e-15);
  // The field's degree 2 as a tensor (C22 and the rest, in the principal
  // axes) is the averaged field's gradient (the addition theorem's route).
  {
    const nq = [0.3, -0.5, 0.81].map((x, _, v) => x / norm(v)), byTensor = LP.moonPlaneRate(nq, a, LP.makeScene(I, far, far), { degree: 2 });
    const g = LP.averagedField(a, 2).accel(nq.map((x) => R * x)), k = R * R / (w * a ** 3);
    const byField = [nq[1] * g[2] - nq[2] * g[1], nq[2] * g[0] - nq[0] * g[2], nq[0] * g[1] - nq[1] * g[0]].map((x) => k * x);
    const e2 = norm(byTensor.map((x, m) => x - byField[m])) / norm(byField);
    console.log(`  GRAIL's degree 2 on a plane: as a tensor ${(norm(byTensor) * DAY / deg).toFixed(6)} deg/d, as the averaged field ${(norm(byField) * DAY / deg).toFixed(6)} (${e2.toExponential(1)})`);
    check('the field\'s degree 2 as one tensor is the averaged field\'s gradient, to 1e-9', e2 < 1e-9);
  }
  const muE = J.bodyInfo('earth').mu, dE = [384400 * Math.cos(0.3), 384400 * Math.sin(0.3), 30000];
  const none = { ...onlyJ2, C: onlyJ2.C.map((r) => r.map(() => 0)) };
  const dT = LP.moonPlaneRate(n, a, LP.makeScene(I, dE, far, none), { degree: 2 });
  // By hand: the torque r x F of the tide (mu_E (3 d (d.r) - r) / d^3) round
  // the circle, 3,600 points, over the angular momentum sqrt(mu a).
  const u1 = [Math.cos(i0), 0, -Math.sin(i0)], u2 = [0, 1, 0], dd = norm(dE), du = dE.map((x) => x / dd), tq = [0, 0, 0];
  for (let k = 0; k < 3600; k++) {
    const f = (2 * Math.PI * k) / 3600, r = u1.map((x, m) => a * (Math.cos(f) * x + Math.sin(f) * u2[m])), rd = r[0] * du[0] + r[1] * du[1] + r[2] * du[2];
    const F = r.map((x, m) => (muE / dd ** 3) * (3 * du[m] * rd - x));
    tq[0] += (r[1] * F[2] - r[2] * F[1]) / 3600; tq[1] += (r[2] * F[0] - r[0] * F[2]) / 3600; tq[2] += (r[0] * F[1] - r[1] * F[0]) / 3600;
  }
  const byHand = tq.map((x) => x / Math.sqrt(mu * a)), tErr = norm(dT.map((x, m) => x - byHand[m])) / norm(byHand);
  console.log(`  the Earth's tide on that orbit: ${(norm(dT) * DAY / deg).toFixed(5)} deg/d, by hand ${(norm(byHand) * DAY / deg).toFixed(5)} (${tErr.toExponential(1)})`);
  check('the Earth\'s tide on the plane is its torque round the circle, to 1e-6', tErr < 1e-6);

  // Against the kernel: a circular orbit 100 km over the Moon at 60 deg to
  // its equator, flown 30 days in the full model with the Moon's field to
  // degree 10 (journeyFlight.js's look-ahead), and the averaged model's
  // plane at degree 10 (tolerance 0.1 deg, and a tenth of J2 alone's miss).
  const ms0 = D('2027-01-10T00:00:00Z'), t0 = kernelSeconds(new Date(ms0)), A = bodyAxesEqj('moon', new Date(ms0));
  const toEqj = (b) => [0, 1, 2].map((k) => b[0] * A[0][k] + b[1] * A[1][k] + b[2] * A[2][k]);
  const nb = toEqj([0, -Math.sin(i0), Math.cos(i0)]), xb = toEqj([1, 0, 0]);
  const moonOf = (t) => { const B = sys.bodiesAt(t).find((b) => b.key === 'moon'), v = [0, 0, 0]; B.eph.velocity(t, v); return { r: B.r, v }; };
  const M0 = moonOf(t0), vc = Math.sqrt(mu / a), along = [nb[1] * xb[2] - nb[2] * xb[1], nb[2] * xb[0] - nb[0] * xb[2], nb[0] * xb[1] - nb[1] * xb[0]];
  const res = stepCraft(sys, { id: 0, version: 0, r: M0.r.map((x, k) => x + a * xb[k]), v: M0.v.map((x, k) => x + vc * along[k]), t: t0, tEnd: t0 + 30 * DAY, primary: null, burns: [], maxSteps: 2e6, env: { ...JOURNEY_ENV, earth: { degree: 10 }, moon: { degree: 10 } } });
  const M1 = moonOf(res.t), rr = res.r.map((x, k) => x - M1.r[k]), vv = res.v.map((x, k) => x - M1.v[k]);
  const hk = [rr[1] * vv[2] - rr[2] * vv[1], rr[2] * vv[0] - rr[0] * vv[2], rr[0] * vv[1] - rr[1] * vv[0]].map((x, _, h) => x / norm(h));
  const ang = (p, q) => Math.acos(Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2])) / deg;
  const tr = LP.moonPlaneTrack({ n0: nb, a, fromMs: ms0, toMs: ms0 + 30 * DAY_MS, degree: 10 }), modelErr = ang(tr(ms0 + 30 * DAY_MS), hk);
  const pole = A[2], j2Plane = PP.turnPlane(nb, pole, eq452 * 30 * DAY), j2Err = ang(j2Plane, hk);
  console.log(`  30 days 100 km up at 60 deg, the kernel's plane moved ${ang(nb, hk).toFixed(2)} deg: the averaged model ${modelErr.toFixed(3)} deg off it, J2 alone ${j2Err.toFixed(2)} deg off`);
  check('against the kernel over 30 days: the averaged plane within 0.1 deg, under a tenth of J2 alone\'s miss', res.complete && modelErr < 0.1 && modelErr < 0.1 * j2Err);

  // A 75-day stay 200 km over the Moon, then home: the plan against the
  // flight in the full model (GRAIL to degree 50). Earth to the Moon comes
  // in near the Moon's equator; 100 km up, such an orbit's eccentricity
  // grows until it falls (48 days at 173 deg), 200 km up it holds 90 days.
  // The plan's plane on the planned day against the flown one's angle off
  // the way out (tolerance 0.5 deg), and the burn (tolerance 2 %: the
  // flight leaves an orbit the stay has made eccentric, e 0.04, which the
  // plan's circular orbit does not have). Then the plan's day for the
  // plane (planeOption), flown.
  const lunar = { start: { body: 'earth', kind: 'orbit', altKm: 200, dateMs: D('2026-12-01T00:00:00Z') }, waypoints: [
    { id: 1, body: 'moon', kind: 'orbit', altKm: 200, stayDays: 75, dateMs: D('2026-12-05T00:00:00Z') },
    { id: 2, body: 'earth', kind: 'land', altKm: 120, dateMs: D('2027-02-22T00:00:00Z') }] };
  const ls = J.solveJourney(lunar), lp = ls.legs[1].plane, lo = J.planeOption(lunar, 1, { sol: ls });
  const flyMoon = (sol) => {
    const f = flyJourney(sys, planFlight(sol)), d = f.log.find((l) => l.startsWith('depart moon')) ?? '';
    const m = /moon: (\d+) m\/s, ([-\d.]+) h after.*the plane ([\d.]+) deg off the way out/.exec(d);
    return { f, d, dv: Number(m?.[1]) / 1000, hours: Number(m?.[2]), off: Number(m?.[3]), held: f.log.filter((l) => l.startsWith('trim at moon')).at(-1) };
  };
  const j2Off = (() => { const ctxN = PP.turnPlane(lp.normal, lp.pole, lp.firstOrderDegDay * deg / DAY * lp.stayDays * DAY), wv = ls.legs[1].vinfDep; return PP.planeAngle(ctxN, wv) / deg; })();
  const lf = flyMoon(ls);
  moon200 = { journey: lunar, sol: ls, flown: lf.f };
  console.log(`  75 d at the Moon: the plan ${lp.iDeg.toFixed(1)} to ${lp.iEndDeg.toFixed(1)} deg to the equator, the node ${lp.rateDegDay.toFixed(3)} deg/d (J2 alone ${lp.firstOrderDegDay.toFixed(3)}); on the planned day ${lp.angleDeg.toFixed(2)} deg off the way out (J2 alone ${j2Off.toFixed(2)}), ${(lp.dv * 1000).toFixed(0)} m/s for ${(lp.inPlaneDv * 1000).toFixed(0)} in the plane`);
  console.log(`  flown: ${lf.held}; ${lf.d}`);
  check('a 75-day stay 200 km over the Moon, flown: the plan\'s plane on the planned day within 0.5 deg of the flown one\'s angle off the way out, its burn within 2 %, the Earth reached within 50 km', Math.abs(lf.off - lp.angleDeg) < 0.5 && rel(lp.dv, lf.dv) < 0.02 && lf.f.arrivals[1].missKm < 50 && !lf.f.impact);
  console.log(`  the plan's day for the plane: ${lo.note}, ${(lo.depDv * 1000).toFixed(0)} m/s; as planned the flight waits ${lo.flight.waitDays} d`);
  const ls2 = J.solveJourney(J.applyOption(lunar, 1, lo)), lf2 = flyMoon(ls2);
  console.log(`  flown on that day: ${lf2.d}`);
  check('and on the plan\'s day for the plane: it leaves within a day, the plane within 0.5 deg of the plan\'s, its burn within 2 %', Math.abs(lf2.hours) < 24 && Math.abs(lf2.off - ls2.legs[1].plane.angleDeg) < 0.5 && rel(ls2.legs[1].depDv, lf2.dv) < 0.02);
}

if (header('CASE 21: a long stay in a low lunar orbit: the eccentricity the field raises (lunarPlane.js)')) {
  // The forcing (e = 0): the addition theorem's gradient of the odd
  // degrees at the normal, against Gauss's equations for the eccentricity
  // vector, de/dt = (F x h + v x (r x F)) / mu (Curtis eq. (2.40) [1],
  // differentiated), averaged over 3,600 points round the circle, with
  // GRAIL to degree 50 (the even degrees in it too: they average to zero).
  const G = LP.GRAIL_FIELD, mu = G.gm, I = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], far = [1e12, 0, 0], sc = LP.makeScene(I, far, far);
  const cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const full = geopotential({ mu, radius: G.radius, n: 50, C: G.C.slice(0, 51).map((r, n) => r.slice(0, n + 1).map((c) => (n >= 2 ? c : 0))), S: G.S.slice(0, 51).map((r, n) => r.slice(0, n + 1)), central: false });
  let worst = 0;
  for (const a of [1837.4, 1937.4]) for (const v of [[0.1, 0.05, 0.99], [0.5, -0.3, 0.8], [0.2, 0.1, -0.97]]) {
    const n = v.map((x) => x / norm(v)), p = cr(n, [0, 0, 1]).map((x, _, w) => x / norm(w)), q = cr(n, p), vc = Math.sqrt(mu / a), h = n.map((x) => x * Math.sqrt(mu * a)), sum = [0, 0, 0];
    for (let k = 0; k < 3600; k++) {
      const u = (2 * Math.PI * k) / 3600, r = p.map((x, m) => a * (Math.cos(u) * x + Math.sin(u) * q[m])), vel = p.map((x, m) => vc * (-Math.sin(u) * x + Math.cos(u) * q[m]));
      const F = full.accel(r), d1 = cr(F, h), d2 = cr(vel, cr(r, F));
      for (let m = 0; m < 3; m++) sum[m] += (d1[m] + d2[m]) / mu / 3600;
    }
    const b = LP.moonEccentricityRate([0, 0, 0], n, a, sc, { degree: 50, j2: 0 });
    // (The tide's part is zero at e = 0.)
    worst = Math.max(worst, norm(b.map((x, m) => x - sum[m])) / norm(sum));
  }
  console.log(`  the forcing at e = 0, by the addition theorem against Gauss's equations round the circle (6 orbits, degree 50): ${worst.toExponential(1)}`);
  check('the eccentricity\'s forcing by the addition theorem is Gauss\'s equations averaged round the circle, to 1e-9', worst < 1e-9);

  // Against the kernel: a circular orbit 100 km over the Moon at 7 deg to
  // its equator from 10 Jan 2027, flown in the full model (GRAIL to degree
  // 50), its eccentricity vector averaged over a turn at the end of each
  // day, until it hits the Moon. The model's mean e each day within 0.003
  // of the flown one's, and its fall within a day of the impact.
  const sys = solarSystemBodies({ epochMs: KERNEL_EPOCH_MS }), R = J.bodyInfo('moon').radius, a = R + 100, i0 = 7 * deg;
  const ms0 = D('2027-01-10T00:00:00Z'), t0 = kernelSeconds(new Date(ms0)), M = LP.moonScene(ms0).M;
  const toEqj = (b) => [0, 1, 2].map((k) => b[0] * M[0][k] + b[1] * M[1][k] + b[2] * M[2][k]);
  const nb = toEqj([0, -Math.sin(i0), Math.cos(i0)]), xb = toEqj([1, 0, 0]), along = cr(nb, xb);
  const moonOf = (t) => { const B = sys.bodiesAt(t).find((x) => x.key === 'moon'), v = [0, 0, 0]; B.eph.velocity(t, v); return { r: B.r.slice(), v }; };
  const env = { ...JOURNEY_ENV }, T = 2 * Math.PI * Math.sqrt(a ** 3 / mu), M0 = moonOf(t0);
  let st = { r: M0.r.map((x, k) => x + a * xb[k]), v: M0.v.map((x, k) => x + Math.sqrt(mu / a) * along[k]), t: t0 }, hitDay = null, eWorst = 0, eLast = 0;
  const tr = LP.moonPlaneTrack({ n0: nb, a, fromMs: ms0, toMs: ms0 + 20 * DAY_MS, degree: 30 }), et = LP.moonEccentricityTrack({ track: tr, a, ground: R });
  for (let d = 1; d <= 20 && hitDay === null; d++) {
    const res = stepCraft(sys, { id: 0, version: 0, r: st.r, v: st.v, t: st.t, tEnd: t0 + d * DAY, primary: null, burns: [], maxSteps: 5e6, env });
    st = res;
    if (res.events.some((e) => e.type === 'impact')) { hitDay = (res.t - t0) / DAY; break; }
    const em = [0, 0, 0];
    for (let k = 0; k < 8; k++) {
      const Mo = moonOf(st.t), r = st.r.map((x, j) => x - Mo.r[j]), v = st.v.map((x, j) => x - Mo.v[j]), h = cr(r, v), e = cr(v, h).map((x, j) => x / mu - r[j] / norm(r));
      for (let j = 0; j < 3; j++) em[j] += e[j] / 8;
      st = stepCraft(sys, { id: 0, version: 0, r: st.r, v: st.v, t: st.t, tEnd: st.t + T / 8, primary: null, burns: [], maxSteps: 5e6, env });
    }
    eLast = norm(em);
    eWorst = Math.max(eWorst, Math.abs(norm(et(ms0 + d * DAY_MS)) - eLast));
  }
  const fallDay = et.fall === null ? null : (et.fall - ms0) / DAY_MS;
  console.log(`  100 km up at 7 deg: the kernel's mean e ${eLast.toFixed(4)} the day before it hits the Moon on day ${hitDay?.toFixed(2)}; the model within ${eWorst.toFixed(4)} each day, its periapsis on the ground on day ${fallDay?.toFixed(2)}`);
  check('a near-equatorial orbit 100 km up, against the kernel: the mean eccentricity within 0.003 each day, and the fall within a day of the impact', hitDay !== null && fallDay !== null && eWorst < 0.003 && Math.abs(fallDay - hitDay) < 1);

  // The journeys: Earth to the Moon, 75 days in lunar orbit, and home
  // (CASE 20's), 100 km up and 200 km up. 100 km up the plan has the orbit
  // fall in the stay and lights the low-orbit lamp, and the flight hits the
  // Moon within a day of the day the plan gives; 200 km up the plan has it
  // hold, no lamp, and the flight (CASE 20's) comes home.
  const low = { ...moon200.journey, waypoints: moon200.journey.waypoints.map((w) => (w.body === 'moon' ? { ...w, altKm: 100 } : w)) };
  const sLow = J.solveJourney(low), oLow = sLow.legs[1].stayOrbit, oHigh = moon200.sol.legs[1].stayOrbit;
  const lampOf = (j, s) => F.assess(j, s).find((l) => l.key === 'lowOrbit');
  const lLow = lampOf(low, sLow), lHigh = lampOf(moon200.journey, moon200.sol);
  const fLow = flyJourney(sys, planFlight(sLow)), hit = fLow.impact, hitMs = hit ? KERNEL_EPOCH_MS + hit.t * 1000 : null, arr = sLow.stops[1].arrMs;
  console.log(`  100 km up, ${oLow.iDeg.toFixed(1)} deg to the equator: the plan's orbit falls on day ${oLow.fallDays?.toFixed(2)} of 75 (e ${oLow.eMax.toFixed(3)}; ${oLow.safeAltKm} km holds); the lamp: ${lLow ? `${lLow.level}: ${lLow.text}` : 'none'}`);
  console.log(`  flown: ${hit ? `hits the ${hit.body} on day ${((hitMs - arr) / DAY_MS).toFixed(2)}` : 'no impact'}`);
  console.log(`  200 km up: the plan's orbit holds, e up to ${oHigh.eMax.toFixed(3)}, its periapsis down to ${oHigh.lowKm.toFixed(0)} km; the lamp: ${lHigh ? lHigh.text : 'none'}; flown (CASE 20): ${moon200.flown.impact ? 'impact' : 'home'}`);
  check('75 days 100 km over the Moon: the plan has the orbit fall in the stay and warns, and the flight hits the Moon within a day of the plan\'s day', oLow.fallDays !== null && oLow.fallDays < 75 && lLow?.level === 'warn' && hit?.body === 'moon' && Math.abs((hitMs - oLow.fallMs) / DAY_MS) < 1);
  check('75 days 200 km over the Moon: the plan has the orbit hold, 20 km to spare, and no lamp; the flight comes home', oHigh.fallDays === null && oHigh.lowKm >= 20 && !lHigh && !moon200.flown.impact);
}

if (header('CASE 22: what the ledger pays for and what it credits: landings, flybys')) {
  const muM = J.bodyInfo('moon').mu, RM = J.bodyInfo('moon').radius, vc = Math.sqrt(muM / (RM + 100));
  // An orbit at the Moon, then a landing there: an orbit change about the
  // Moon (a local leg), which once cost nothing. Now its descent is the
  // orbit's circular speed, as a landing straight from Earth's is.
  const trip = { start: { body: 'earth', kind: 'orbit', altKm: 200, dateMs: D('2026-12-01T00:00:00Z') }, waypoints: [
    { id: 1, body: 'moon', kind: 'orbit', altKm: 100, stayDays: 1, dateMs: D('2026-12-05T00:00:00Z') },
    { id: 2, body: 'moon', kind: 'land', altKm: 100, stayDays: 2, dateMs: D('2026-12-06T12:00:00Z') },
    { id: 3, body: 'earth', kind: 'land', altKm: 120, dateMs: D('2026-12-13T00:00:00Z') }] };
  const s = J.solveJourney(trip), lines = J.ledgerLines(s), down = s.burns.find((b) => b.kind === 'land'), up = s.burns.find((b) => b.kind === 'ascend');
  for (const l of lines) console.log(`  ${l.paid ? `${(l.dv * 1000).toFixed(0).padStart(5)} m/s` : '     free'}  ${l.label}${l.note ? `: ${l.note}` : ''}`);
  check('Moon orbit then a Moon landing: the descent is priced at the 100 km orbit\'s circular speed (1.63 km/s), and its note says powered descent', s.legs[1].geometry === 'local' && near(down.dv, vc, 1e-9) && /powered descent 1\.63 km\/s/.test(down.note));
  check('lifting off again: the ascent priced at the same speed, said so', up && up.dv > vc && /powered ascent to a 100 km orbit 1\.63 km\/s/.test(up.note));
  const entry = lines.find((l) => l.kind === 'entry');
  check('home through the air: a free ledger line, "entry and parachutes, no propulsive Δv", and no burn', entry && !entry.paid && /entry and parachutes, no propulsive Δv/.test(entry.note) && !s.burns.some((b) => b.kind === 'land' && b.body === 'earth'));
  // Flown: down on the Moon from the orbit change, up, and home.
  const sys = solarSystemBodies({ epochMs: KERNEL_EPOCH_MS });
  const plan = planFlight(s), f = flyJourney(sys, plan), L = f.landings.find((x) => x.body === 'moon');
  for (const l of f.log.filter((x) => /^(landed|liftoff|entry)/.test(x))) console.log(`  ${l}`);
  check('flown: down on the Moon from the orbit at under 3 m/s, for more than the ideal descent and under 15 % over it; up again and home by entry; no trouble', L?.how === 'descent' && L.speed < 0.003 && L.dv > vc && L.dv < 1.15 * vc && L.ascentDv > 0 && f.landings.some((x) => x.body === 'earth' && x.how === 'entry') && flightTrouble(plan, f).length === 0);
  // From an Earth orbit straight down: the orbit change's first burn
  // lowers the perigee into the air, and nothing circularises there.
  const ret = J.solveJourney({ start: { body: 'earth', kind: 'orbit', altKm: 400, dateMs: D('2026-12-01T00:00:00Z') }, waypoints: [{ id: 1, body: 'earth', kind: 'land', altKm: 120, dateMs: D('2026-12-01T02:00:00Z') }] });
  const fr = flyJourney(sys, planFlight(ret));
  console.log(`  from a 400 km orbit: ${ret.burns.map((b) => `${b.label} ${(b.dv * 1000).toFixed(0)} m/s`).join('; ')}; flown: ${fr.log.join('; ')}`);
  check('from a 400 km Earth orbit to a landing: one deorbit burn (the Hohmann transfer\'s first, 81 m/s), no circularising one, and down by entry', ret.burns.length === 1 && near(ret.burns[0].dv, X.hohmannCircular(MU_E, 6378.14 + 400, 6378.14 + 120).dv1, 2e-3) && fr.landings[0]?.how === 'entry' && !fr.impact);

  // Flybys: the assist is a credit, never a cost. Unpowered, the
  // heliocentric change is 2 v_inf sin(delta / 2) (Curtis Sec. 8.9), and
  // the planet's own velocity cancels: the craft's heliocentric velocity
  // out less in is v_inf,out - v_inf,in.
  const g = J.solveJourney({ start: { body: 'earth', kind: 'pad', altKm: 200, dateMs: D('1989-10-18T00:00:00Z') }, waypoints: [
    { id: 1, body: 'venus', kind: 'flyby', altKm: 16000, dateMs: D('1990-02-10T00:00:00Z') }, { id: 2, body: 'earth', kind: 'flyby', altKm: 960, dateMs: D('1990-12-08T00:00:00Z') }] });
  const [cv, ce] = g.credits.filter((c) => c.kind === 'assist'), fv = g.flybys[0], fe = g.flybys[1];
  const vIn = g.legs[0].arcs.at(-1), vInHelio = J.relState('venus', 'sun', fv.ms).v.map((x, i) => x + g.legs[0].vinfArr[i]), vOutHelio = g.legs[1].arcs[0].v1;
  for (const c of g.credits) console.log(`  ${c.label}: +${c.gainDv.toFixed(3)} km/s ${J.assistFrame(c.about)}, credit ${c.creditDv.toFixed(3)}: ${c.note}`);
  check('the Earth flyby at the end, unpowered: its credit is 2 v_inf sin(delta/2), free, and adds nothing to the total', ce && fe.dv === 0 && near(ce.creditDv, 2 * fe.vinf * Math.sin(fe.delta / 2), 1e-9) && /free \(unpowered\)/.test(ce.note));
  check('the Venus flyby, powered: its heliocentric change is the arcs\' velocity out less in, the credit that less its burn, and the burn\'s note says why it is paid', vIn && near(cv.gainDv, norm(vOutHelio.map((x, i) => x - vInHelio[i])), 1e-6) && near(cv.creditDv, cv.gainDv - fv.dv, 1e-12) && /makes up the difference/.test(g.burns.find((b) => b.kind === 'flyby').note));
  check('the total is the burns alone: the credits are shown, not subtracted', near(g.totalDv, g.burns.reduce((a, b) => a + b.dv, 0), 1e-12) && g.creditDv > 0);
}

if (header('CASE 23: why a window opens: the phase angle at departure (legPhase)')) {
  // On circular orbits of the mean distances, Earth to Mars: a Hohmann
  // transfer of 259 days wants Mars 44.3 degrees ahead, and the line-up
  // comes round every 780 days; Earth to Venus wants Venus 54 degrees
  // behind, every 584 days (Curtis Sec. 8.3, by its closed forms).
  const leg = (to, dep, arr) => J.solveJourney({ start: { body: 'earth', kind: 'pad', altKm: 200, dateMs: D(dep) }, waypoints: [{ id: 1, body: to, kind: 'orbit', altKm: 400, stayDays: 1, dateMs: D(arr) }] });
  const good = leg('mars', '2026-11-20T00:00:00Z', '2027-08-20T00:00:00Z'), bad = leg('mars', '2026-03-01T00:00:00Z', '2026-12-01T00:00:00Z');
  const pg = J.legPhase(good, 0), pb = J.legPhase(bad, 0), pv = J.legPhase(leg('venus', '2028-03-25T00:00:00Z', '2028-09-13T00:00:00Z'), 0);
  const muS = J.bodyInfo('sun').mu, aE = J.bodyInfo('earth').a, aM = J.bodyInfo('mars').a;
  const tH = Math.PI * Math.sqrt(((aE + aM) / 2) ** 3 / muS), lead = 180 - (360 * tH) / (2 * Math.PI * Math.sqrt(aM ** 3 / muS));
  console.log(`  Earth to Mars: Hohmann ${pg.hohmannDays.toFixed(1)} d, wants Mars ${pg.hohmannDeg.toFixed(2)} deg ahead, every ${pg.synodicDays.toFixed(1)} d; on 20 Nov 2026 it is ${pg.leadDeg.toFixed(1)} ahead (${good.totalDv.toFixed(2)} km/s), on 1 Mar 2026 ${pb.leadDeg.toFixed(1)} (${bad.totalDv.toFixed(2)} km/s)`);
  console.log(`  Earth to Venus: wants Venus ${pv.hohmannDeg.toFixed(2)} deg, every ${pv.synodicDays.toFixed(1)} d`);
  check('Earth to Mars: the Hohmann lead is the closed form (44.3 deg), the synodic period 780 d', near(pg.hohmannDeg, lead, 1e-9) && near(pg.hohmannDeg, 44.3, 0.1) && near(pg.synodicDays, 780, 1));
  check('Earth to Venus: Venus 54 deg behind, every 584 d', near(pv.hohmannDeg, -54.0, 0.2) && near(pv.synodicDays, 584, 1));
  const lon = (k, ms) => { const r = J.stateOf(k, ms).r; return Math.atan2(r[1], r[0]) * 180 / Math.PI; };
  check('the lead on the day is Mars\'s ecliptic longitude less the Earth\'s', near(((lon('mars', good.legs[0].depMs) - lon('earth', good.legs[0].depMs) + 540) % 360) - 180, pg.leadDeg, 1e-9));
  check('in the window (20 Nov 2026) the lead is within 10 deg of the Hohmann one, out of it (1 Mar 2026) over 100 deg off, and the leg costs far more', Math.abs(pg.leadDeg - pg.hohmannDeg) < 10 && Math.abs(pb.leadDeg - pb.hohmannDeg) > 100 && bad.totalDv > 2 * good.totalDv);
  const local = J.solveJourney({ start: { body: 'moon', kind: 'orbit', altKm: 100, dateMs: D('2026-12-01T00:00:00Z') }, waypoints: [{ id: 1, body: 'moon', kind: 'orbit', altKm: 300, stayDays: 1, dateMs: D('2026-12-02T00:00:00Z') }] });
  check('an orbit change has no phase angle', J.legPhase(local, 0) === null);
}

if (header('CASE 24: a flyby of a moon via its planet, near 180 degrees round the Sun: aimed at the moon')) {
  // From the pad on 19 Nov 2026 the plotting table's porkchop for Io orbit
  // leaves 30 Nov 2027 and reaches Io 12 Apr 2031; the stop made a flyby on
  // those dates. The leg is near 180 degrees round the Sun, so it takes a
  // deep-space burn (journeyLeg.js halfTurn), and that branch dropped the
  // excess velocity about the moon at a flyby (moonArr). The flight then
  // aimed at Jupiter with Io's periapsis offset, 69,309 km from its centre
  // (inside it: 71,492 km), its aim found no burn, and the craft hit
  // Jupiter. The Lambert branch has kept it since the moons were flown
  // with their gravity (CASE 17's Europa flyby); the bi-elliptic leg and a
  // craft's own leg never set it.
  const sys = solarSystemBodies({ epochMs: KERNEL_EPOCH_MS });
  const j = { start: { body: 'earth', kind: 'pad', altKm: 200, dateMs: D('2027-11-30T16:38:29.937Z'), latDeg: 28.5 }, waypoints: [{ id: 1, body: 'io', kind: 'flyby', altKm: 400, stayDays: 0, dateMs: D('2031-04-12T08:07:36.666Z') }] };
  const s = J.solveJourney(j), L = s.legs[0], p = planFlight(s), f = flyJourney(sys, p), a = f.arrivals[0];
  const aims = p.events.filter((e) => e.kind === 'aim' && e.ms > L.depMs + 30 * DAY_MS).map((e) => e.body);
  console.log(`  Earth to an Io flyby: ${L.transferDeg.toFixed(1)} deg round the Sun, a deep-space burn ${L.deepSpace ? 'taken' : 'not taken'}; ${L.moonArr ? `${L.moonArr.speed.toFixed(3)} km/s about Io` : 'no excess about Io'}; aims at ${[...new Set(aims)].join(', ')}; ${f.impact ? `hits ${f.impact.body}` : `Io passed ${a.closest.toFixed(1)} km from its centre, planned ${a.plannedRp.toFixed(1)}`}`);
  check('the leg near 180 degrees takes a deep-space burn and keeps the excess velocity about Io', L.deepSpace && L.moonArr && L.moonArr.speed > 5);
  check('flown in the full model: every aim near Io is at Io, not Jupiter; Io passed within 5 km of the planned periapsis; nothing hit; no trouble', aims.length > 0 && aims.every((b) => b === 'io') && !f.impact && a.missKm < 5 && flightTrouble(p, f).length === 0);
  // The other branches that reach a moon via its planet.
  const be = J.solveLeg({ body: 'earth', kind: 'orbit', altKm: 200 }, { body: 'io', kind: 'flyby', altKm: 400 }, D('2027-11-30T00:00:00Z'), D('2045-01-01T00:00:00Z'), { via: 'bielliptic' });
  const cr = J.solveJourney({ ...j, start: { body: 'earth', kind: 'craft', dateMs: j.start.dateMs, state: J.relState('earth', 'sun', D('2027-11-28T00:00:00Z')) } }).legs[0];
  check('a bi-elliptic leg and a craft\'s own leg to Io keep the excess velocity about Io too', be.ok && be.moonArr && cr.ok && cr.geometry === 'craft' && cr.moonArr);
}

if (header('CASE 25: a moon\'s flyby turns the excess velocity about the moon: the turn, the B-plane, the gain about the planet')) {
  // A leg to a planet's moon from another planet is solved about the Sun
  // to the planet, so its vinfArr is about the planet: the speed at the
  // edge of the planet's sphere, which the moon's pull does not see. The
  // flyby turns the excess about the moon (journeyLeg.js moonArr, three-level
  // patched conics), as the flight already aimed it. The record was worked
  // out from the planet's: for Earth to an Io flyby, GO said "Io +0.86
  // km/s heliocentric free", neither the turn about Io nor a heliocentric
  // change. Each flyby here against the hyperbola's own formulas (Curtis
  // eqs. (8.71), (8.75), Sec. 8.9): e = 1 + rp v^2 / mu, delta =
  // 2 asin(1/e), gain = 2 v sin(delta/2), B = rp sqrt(1 + 2 mu / (rp v^2)).
  const hyp = (v, mu, rp) => { const d = 2 * Math.asin(1 / (1 + rp * v * v / mu)); return { delta: d, gain: 2 * v * Math.sin(d / 2), B: rp * Math.sqrt(1 + 2 * mu / (rp * v * v)) }; };
  const flybyCheck = (what, j, moon, planet) => {
    const s = J.solveJourney(j), L = s.legs[0], f = s.flybys[0], M = J.bodyInfo(moon), c = s.credits.find((x) => x.kind === 'assist');
    const v = norm(L.moonArr.vinf), h = hyp(v, M.mu, f.rp), was = hyp(norm(L.vinfArr), M.mu, f.rp);
    console.log(`  ${what}: v_inf ${v.toFixed(3)} km/s about ${M.name} (${norm(L.vinfArr).toFixed(3)} about ${J.bodyInfo(planet).name}); turned ${(f.delta / deg).toFixed(3)} deg, ${f.gain.toFixed(4)} km/s ${J.assistFrame(f.about)}, B ${Math.hypot(f.bT, f.bR).toFixed(1)} km (from the planet's excess it was ${(was.delta / deg).toFixed(2)} deg, ${was.gain.toFixed(3)} km/s); ledger: ${c.note}`);
    check(`${what}: the flyby's v_inf is the excess about ${M.name}, its turn, gain and B-plane radius the hyperbola's for it (to 1e-9), the gain about ${J.bodyInfo(planet).name}, credited in full (unpowered)`,
      near(f.vinf, v, 1e-12) && near(f.delta, h.delta, 1e-9) && near(f.gain, h.gain, 1e-9) && near(Math.hypot(f.bT, f.bR), h.B, 1e-6) && f.about === planet && c.about === planet && near(c.gainDv, f.gain, 0) && near(c.creditDv, f.gain, 0) && f.dv === 0);
    check(`${what}: the ledger and the credit say "about ${J.bodyInfo(planet).name}", not heliocentric`, new RegExp(`change about ${J.bodyInfo(planet).name}`).test(c.note) && !/heliocentric/.test(c.note) && J.assistFrame(f.about) === `about ${J.bodyInfo(planet).name}`);
    return { s, f, h, was };
  };
  // CASE 24's dates: the pad 30 Nov 2027, Io 12 Apr 2031, 400 km up.
  const io = { start: { body: 'earth', kind: 'pad', altKm: 200, dateMs: D('2027-11-30T16:38:29.937Z'), latDeg: 28.5 }, waypoints: [{ id: 1, body: 'io', kind: 'flyby', altKm: 400, stayDays: 0, dateMs: D('2031-04-12T08:07:36.666Z') }] };
  const a = flybyCheck('Earth to an Io flyby', io, 'io', 'jupiter');
  check('the Io flyby: 8.64 km/s about Io turned 3.98 deg for 0.600 km/s about Jupiter (it was 8.45 deg and 0.86 km/s from the 5.81 about Jupiter)', near(a.f.vinf, 8.637, 1e-3) && near(a.f.delta / deg, 3.979, 1e-3) && near(a.f.gain, 0.5997, 1e-4) && near(a.was.gain, 0.856, 1e-3));
  // CASE 17's Europa flyby: Earth orbit 1 Jan 2027, the porkchop option.
  let eu = { start: { body: 'earth', kind: 'orbit', altKm: 200, dateMs: D('2027-01-01T00:00:00Z') }, waypoints: [{ id: 1, body: 'europa', kind: 'flyby', altKm: 500, dateMs: D('2030-01-01T00:00:00Z') }] };
  eu = J.applyOption(eu, 0, J.legOptions(eu, 0).options.find((x) => x.type === 'porkchop'));
  const b = flybyCheck('CASE 17\'s Europa flyby', eu, 'europa', 'jupiter');
  check('the Europa flyby: 24.17 km/s about Europa, nearly head on, turned 0.30 deg for 0.128 km/s about Jupiter (it was 4.55 deg and 0.49 km/s from the 6.13 about Jupiter)', near(b.f.vinf, 24.166, 1e-3) && near(b.f.delta / deg, 0.304, 1e-3) && near(b.f.gain, 0.1283, 1e-4) && near(b.was.gain, 0.487, 1e-3));
  // The assist option for the leg says the same.
  const opt = J.legOptions(io, 0, { search: false }).options.find((x) => x.type === 'assist');
  check('the leg\'s assist option carries the excess about Io and the frame of its gain', opt && near(opt.vinf, a.f.vinf, 0) && near(opt.gain, a.f.gain, 0) && opt.about === 'jupiter');

  // Joined: on from the Io flyby to Europa orbit five days later, a leg
  // about Jupiter whose excess leaving Io is about Io already. The powered
  // flyby joins the two excesses about Io (before, Jupiter's 5.81 km/s in
  // against Io's own out). A dear join, on dates not chosen for it: what
  // is checked is the frame, not the mission.
  const jn = J.solveJourney({ ...io, waypoints: [...io.waypoints, { id: 2, body: 'europa', kind: 'orbit', altKm: 300, dateMs: io.waypoints[0].dateMs + 5 * DAY_MS }] });
  const fj = jn.flybys[0], vin = jn.legs[0].moonArr.vinf, vout = jn.legs[1].vinfDep, pj = X.poweredFlyby({ vinfIn: vin, vinfOut: vout, mu: J.bodyInfo('io').mu, rpMin: J.bodyInfo('io').radius + 400 });
  const turn = Math.acos(dot(unit(vin), unit(vout)));
  console.log(`  joined to Europa orbit: v_inf ${fj.vinf.toFixed(3)} in, ${fj.vinfOut.toFixed(3)} out about Io, ${(turn / deg).toFixed(1)} deg apart; powered ${(fj.dv * 1000).toFixed(0)} m/s (${(fj.periapsisDv * 1000).toFixed(0)} at periapsis, ${(fj.steerDv * 1000).toFixed(0)} steered); ${fj.gain.toFixed(2)} km/s ${J.assistFrame(fj.about)}`);
  check('the Io flyby joined to a leg about Jupiter: both excesses about Io, the burn the powered flyby\'s between them, the gain their difference', jn.legs[1].central === 'jupiter' && near(fj.vinf, norm(vin), 0) && near(fj.vinfOut, norm(vout), 0) && near(fj.dv, pj.dv, 1e-12) && near(fj.gain, norm(vout.map((x, i) => x - vin[i])), 1e-6) && fj.about === 'jupiter');

  // A planet's flyby stays heliocentric (CASE 22's Galileo pair).
  const g = J.solveJourney({ start: { body: 'earth', kind: 'pad', altKm: 200, dateMs: D('1989-10-18T00:00:00Z') }, waypoints: [
    { id: 1, body: 'venus', kind: 'flyby', altKm: 16000, dateMs: D('1990-02-10T00:00:00Z') }, { id: 2, body: 'earth', kind: 'flyby', altKm: 960, dateMs: D('1990-12-08T00:00:00Z') }] });
  check('a planet\'s flyby is still a heliocentric change, and its excess the leg\'s own', g.flybys.every((f) => f.about === 'sun') && g.credits.filter((c) => c.kind === 'assist').every((c) => /heliocentric change/.test(c.note)) && near(g.flybys[0].vinf, norm(g.legs[0].vinfArr), 0));
}

if (header('CASE 26: down a planet\'s well to its moon when the aims\' trial runs fall into the planet, and a last flyby that falls on into it')) {
  // A leg to a planet's moon is aimed at the moon, its trial runs flown
  // with the planet (journeyEvents.js aim). A planet takes any straight course
  // within its capture radius (at 6 km/s about 700,000 km for Jupiter,
  // wider than Io's and Europa's orbits; at 3 km/s about as wide for
  // Saturn, Mimas to Rhea), so a run with no correction, or a first guess
  // straight at the moon, can fall into it; then aimTo found no burn (or,
  // when only the corrections fell in, kept none) and every aim at the
  // moon failed. The craft flew on into the planet, and the GO board said
  // it had drifted in (remedies.js). Of 775 flights from the pad to Io,
  // Europa, Ganymede, Callisto and Titan, 50 hit Jupiter that way; of 471
  // to the moons of Mars, Saturn, Uranus and Neptune, 3 hit Saturn. Now
  // such an aim aims at the planet's B-plane for the planned way in
  // instead (inside its sphere, from an arc about it). Three of the 53:
  const sys = solarSystemBodies({ epochMs: KERNEL_EPOCH_MS });
  const pad = (dep) => ({ body: 'earth', kind: 'pad', altKm: 200, dateMs: D(dep), latDeg: 28.5 });
  const fly = (j) => { const s = J.solveJourney(j), p = planFlight(s), f = flyJourney(sys, p); return { s, p, f, a: f.arrivals[0], fell: f.log.filter((l) => /fell into (Jupiter|Saturn)/.test(l)).length }; };
  const trips = [
    ['Io orbit, two days after the porkchop arrival from a June 2027 start', { start: pad('2027-12-03T16:30:27.435Z'), waypoints: [{ id: 1, body: 'io', kind: 'orbit', altKm: 400, stayDays: 3, dateMs: D('2031-05-21T11:43:51.891Z') }] }],
    ['a Europa flyby on the porkchop dates from a January 2028 start', { start: pad('2028-12-26T16:34:18.157Z'), waypoints: [{ id: 1, body: 'europa', kind: 'flyby', altKm: 500, stayDays: 0, dateMs: D('2032-01-05T19:19:04.308Z') }] }],
    // Saturn takes any straight course within about 700,000 km at 3 km/s,
    // Mimas to Rhea. Here the run with no correction clears Saturn but
    // every correction falls in, so the aim kept no burn at all and came
    // no nearer (595,700 km), and the craft hit Saturn.
    ['Rhea orbit, 12 h after the porkchop arrival from a November 2026 start', { start: pad('2027-06-30T04:18:48.662Z'), waypoints: [{ id: 1, body: 'rhea', kind: 'orbit', altKm: 400, stayDays: 3, dateMs: D('2033-05-26T22:49:52.284Z') }] }],
  ];
  for (const [what, j] of trips) {
    const { p, f, a, fell } = fly(j);
    console.log(`  ${what}: ${fell} aim(s) at the planet's B-plane; ${f.impact ? `hits ${f.impact.body}` : `${J.bodyInfo(a.body).name} passed ${a.missKm.toFixed(1)} km off the planned periapsis`}; corrections ${(f.correctionsDv * 1000).toFixed(0)} m/s`);
    check(`${what}: an aim whose runs fall into the planet aims at its B-plane instead; nothing hit, the moon within 5 km of the planned periapsis, corrections under 0.5 km/s, no trouble`, fell > 0 && !f.impact && a.missKm < 5 && f.correctionsDv < 0.5 && flightTrouble(p, f).length === 0);
  }

  // CASE 24's Io flyby a day later: Io half way round, between the craft
  // and Jupiter. Both hyperbolas about Jupiter through Io's place then pass
  // below its cloud tops; the plan's has its periapsis after Io, 2,206 km
  // from Jupiter's centre. A flight ended an hour past its last stop, so it
  // stopped short of the fall and the GO board read GO. A last flyby whose
  // way on falls into its planet is now flown on to that periapsis.
  const late = { start: pad('2027-11-30T16:38:29.937Z'), waypoints: [{ id: 1, body: 'io', kind: 'flyby', altKm: 400, stayDays: 0, dateMs: D('2031-04-13T08:07:36.666Z') }] };
  const { s, p, f, a } = fly(late), L = s.legs[0], arrive = p.events.find((e) => e.kind === 'arrive'), hitMs = f.impact ? KERNEL_EPOCH_MS + f.impact.t * 1000 : NaN;
  console.log(`  a day late: the plan's way on reaches ${(L.moonArr.rp / J.bodyInfo('jupiter').radius).toFixed(3)} Jupiter radii, ${L.moonArr.ahead ? 'before' : 'after'} Io; flown on to ${new Date(arrive.onToMs).toISOString().slice(0, 16)}; Io passed ${a.missKm.toFixed(1)} km off; ${f.impact ? `hits ${f.impact.body} ${((hitMs - L.arrMs) / 3600e3).toFixed(2)} h after Io` : 'no impact'}`);
  check('a day late, the plan\'s way on falls inside Jupiter after Io; the flight passes Io within 5 km, flies on and hits Jupiter within 4 h', !L.moonArr.ahead && L.moonArr.rp < J.bodyInfo('jupiter').radius && a.missKm < 5 && f.impact?.body === 'jupiter' && hitMs > L.arrMs && hitMs - L.arrMs < 4 * 3600e3);
  // On CASE 24's own dates the way on clears Jupiter: flown as before.
  const onTime = planFlight(J.solveJourney({ ...late, waypoints: [{ ...late.waypoints[0], dateMs: D('2031-04-12T08:07:36.666Z') }] }));
  check('on CASE 24\'s dates the way on clears Jupiter, and the flight ends an hour past Io as before', !onTime.events.find((e) => e.kind === 'arrive').onToMs);
}

if (header('CASE 27: from a planet\'s parking orbit to its moon, left from where the craft is on it')) {
  // The leg from a planet's orbit to its moon left from the cheapest free
  // point on a ring in the moon's plane, and the flight waited up to a
  // turn for the craft to come round to it: from Jupiter orbit 344,000 km
  // up (a 41-hour turn) it left 910 min late and missed Io by 17,441 km
  // for 5.15 km/s of corrections (remedies.test.mjs CASE 5's stop in
  // Jupiter orbit first). The plan now leaves from where the craft is on
  // its orbit (journeyPlane.js parkedContext: the capture as the flight flies
  // it, flown on in the planet's zonal field, parkingPlane.js
  // flownParking), and the flight phases the craft on its orbit to that
  // place over the stay.
  const B = J.bodyInfo('jupiter'), z = ZONAL.jupiter, pole = [0, 0, 1], sub = (p, q) => p.map((x, i) => x - q[i]);
  // The zonal rates against first-order J2 theory (Curtis eq. (4.52) for
  // the node; the argument of latitude n [1 + (3/4) J2 (R/a)^2 (8 cos^2 i
  // - 2)], the mean anomaly's and the perigee's rates together), J2 alone,
  // 200,000 km over Jupiter at 5 degrees to its equator.
  const a = B.radius + 200000, inc = 5 * deg, vc = Math.sqrt(B.mu / a);
  const o = PP.flownParking({ mu: B.mu, j2: z.j2, R: z.rJ2, pole, r: [a, 0, 0], v: [0, vc * Math.cos(inc), vc * Math.sin(inc)] });
  const n = Math.sqrt(B.mu / o.aMean ** 3), k = z.j2 * (z.rJ2 / o.aMean) ** 2, uTheory = n * (1 + 0.75 * k * (8 * Math.cos(inc) ** 2 - 2)), nodeTheory = PP.nodeRate(B.mu, z.j2, z.rJ2, o.aMean, 0, inc);
  console.log(`  flown 10 turns, J2 alone: node ${(o.nodeRate / nodeTheory).toFixed(4)} of eq. (4.52); the argument of latitude's excess over n ${((o.uRate - n) / (uTheory - n)).toFixed(4)} of first-order theory`);
  check('the parking orbit flown in the zonal field: its node and its argument of latitude move at first-order J2 theory\'s rates, within 1 % of J2\'s share', Math.abs(o.nodeRate / nodeTheory - 1) < 0.01 && Math.abs((o.uRate - n) / (uTheory - n) - 1) < 0.01);
  const back = PP.parkedAt(o, 0, a, B.mu);
  check('parkedAt at the start is the start, to a kilometre', norm(sub(back.r, [a, 0, 0])) < 1);

  // remedies.test.mjs CASE 5's real hit, and its stop in Jupiter orbit
  // first, 344,000 km up (as the GO board offers it).
  const late = { start: { body: 'earth', kind: 'pad', altKm: 200, dateMs: D('2027-11-30T16:38:29.937Z'), latDeg: 28.5 }, waypoints: [{ id: 1, body: 'io', kind: 'flyby', altKm: 400, stayDays: 0, dateMs: D('2031-04-13T08:07:36.666Z') }] };
  const j = withStop(late, 0, { body: 'jupiter', kind: 'orbit', altKm: 344000, stayDays: 3 }), s = J.solveJourney(j), L = s.legs[1], P = s.stops[1];
  const at = PP.parkedAt(P.parked.orbit, (L.depMs - P.parked.t0) / 1000, P.parked.rc, B.mu);
  console.log(`  Jupiter orbit 344,000 km up for ${((L.depMs - P.arrMs) / DAY_MS).toFixed(2)} d, then Io: leaves from where the craft is, ${(L.depDv * 1000).toFixed(0)} m/s; ${s.totalDv.toFixed(2)} km/s in all`);
  check('the leg to Io leaves from the craft\'s place on its parking orbit at the departure (to a metre), for the burn from the craft\'s velocity there', L.parkedDep && norm(sub(L.ringDep, at.r)) < 1e-3 && Math.abs(L.depDv - norm(sub(L.arcs[0].v1, at.v))) < 1e-9);
  const sys = solarSystemBodies({ epochMs: KERNEL_EPOCH_MS }), f = flyJourney(sys, planFlight(s));
  const phases = f.log.filter((l) => l.startsWith('phase at jupiter')), dep = f.log.find((l) => l.startsWith('depart jupiter')) ?? '';
  const offs = phases.map((l) => Math.abs(Number(/: (-?[\d.]+) deg off/.exec(l)?.[1]))), lateMin = Math.abs(Number(/, (-?\d+) min from the planned time/.exec(dep)?.[1]));
  console.log(`  flown: ${phases.join('; ')}; ${dep}; corrections ${(f.correctionsDv).toFixed(2)} km/s; ${f.impact ? `hits ${f.impact.body}` : 'no impact'}`);
  // (Two passes: the orbit, 414,000 km from Jupiter's centre, lies 7,700 km
  // inside Io's, at the edge of Io's sphere, and Io's pull moves the craft
  // degrees along it between them, which the second takes out.)
  const depDv = Number(/: (\d+) m\/s/.exec(dep)?.[1]) / 1000;
  check('flown: the craft phased in two passes to the plan\'s place, leaving within an hour of the planned time for within 5 % of the planned burn, for under 1.5 km/s of corrections in all (5.15 waiting for the craft to come round)', phases.length === 2 && offs.every(Number.isFinite) && lateMin < 60 && Math.abs(depDv / L.depDv - 1) < 0.05 && f.correctionsDv < 1.5);
  // (It does not fly GO yet: on the 31-hour leg to Io the one aim, without
  // Io's pull, leaves the way in on to Io. That is the arrival at the moon,
  // not the phasing.)
}

if (header('CASE 28: into a parking orbit the next leg leaves from, the capture where and when the plan has it')) {
  // The arrival at a planet was aimed at the B-plane point without the
  // planet and trimmed for the periapsis radius alone. Into an orbit the
  // next leg leaves from where the craft is (CASE 27), that left the
  // capture off the plan's place: at Jupiter 200,000 km up 112 degrees
  // round from it, 344,000 km up 65 degrees, and out of the plan's plane,
  // and the departures cost 1.92 and 1.39 times the plan's (4,423 m/s for
  // 2,305, 2,188 for 1,574). Now two aims at the
  // planned periapsis with the planet's pull, and the capture burn yawed
  // into the plan's plane.
  const late = { start: { body: 'earth', kind: 'pad', altKm: 200, dateMs: D('2027-11-30T16:38:29.937Z'), latDeg: 28.5 }, waypoints: [{ id: 1, body: 'io', kind: 'flyby', altKm: 400, stayDays: 0, dateMs: D('2031-04-13T08:07:36.666Z') }] };
  const sys = solarSystemBodies({ epochMs: KERNEL_EPOCH_MS });
  for (const altKm of [200000, 344000]) {
    const j = withStop(late, 0, { body: 'jupiter', kind: 'orbit', altKm, stayDays: 3 }), s = J.solveJourney(j), L = s.legs[1], p = planFlight(s), f = flyJourney(sys, p);
    const pointAims = p.events.filter((e) => e.kind === 'aim' && e.body === 'jupiter' && e.without === null).length;
    const capLog = f.log.find((l) => l.startsWith('capture at jupiter')) ?? '', planeOff = Number(/ to (-?[\d.]+) deg off\)/.exec(capLog)?.[1]);
    const cap = f.captures.find((c) => c.body === 'jupiter'), miss = f.arrivals.find((a) => a.body === 'jupiter')?.missKm ?? Infinity;
    const phase1 = Math.abs(Number(/: (-?[\d.]+) deg off/.exec(f.log.find((l) => l.startsWith('phase at jupiter')) ?? '')?.[1]));
    const dep = f.log.find((l) => l.startsWith('depart jupiter')) ?? '', depDv = Number(/: (\d+) m\/s/.exec(dep)?.[1]) / 1000, lateMin = Math.abs(Number(/, (-?\d+) min from the planned time/.exec(dep)?.[1]));
    console.log(`  ${altKm.toLocaleString('en-AU')} km up: ${pointAims} point aims; ${capLog.replace(/, then Hohmann.*/, '')}; Jupiter ${miss.toFixed(0)} km off; the first phase pass ${phase1.toFixed(1)} deg; ${dep}`);
    check(`${altKm.toLocaleString('en-AU')} km up: two aims at the planned periapsis, the capture within 50 km of its radius and yawed (${cap?.yawDeg?.toFixed(2)} deg) into the plan's plane to 0.01 degrees, the craft within 2 degrees of the plan's place after it, and the departure within an hour and 5 % of the plan's`, pointAims === 2 && miss < 50 && Math.abs(cap?.yawDeg ?? 0) > 0 && planeOff < 0.01 && phase1 < 2 && lateMin < 60 && Math.abs(depDv / L.depDv - 1) < 0.05);
  }
  // A capture no leg leaves from where the craft is (the last stop): no
  // point aims, no yaw.
  const only = J.solveJourney({ start: late.start, waypoints: [{ id: 1, body: 'jupiter', kind: 'orbit', altKm: 200000, stayDays: 3, dateMs: D('2031-04-10T00:00:00Z') }] }), po = planFlight(only);
  check('a capture as the last stop is aimed as before: no point aims, no plan\'s plane to yaw into', only.ok && !po.events.some((e) => (e.kind === 'aim' && e.without === null && e.body === 'jupiter') || (e.kind === 'capture' && e.parked)));
}

// A case named that isn't in the file is a failure, so a part of npm test
// can't run nothing.
for (const n of named) if (!seen.has(n)) { console.log(`  FAIL  no CASE ${n} in this file`); failures++; }
console.log(failures ? `RESULT: ${failures} check(s) FAILED` : 'RESULT: all checks PASSED');
process.exit(failures ? 1 : 0);
