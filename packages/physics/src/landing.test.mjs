// packages/physics/src/landing.test.mjs
//
// landing.js on its own: a Moon landing's burns, designed and then flown
// here by two-body motion, so each is checked by what it does rather than
// by its own numbers. journey.test.mjs flies them in the kernel; here the
// descent orbit's periapsis, the braking burn's stop, the last fall's
// touchdown under TOUCHDOWN_SPEED, the ascent's apoapsis and the entry's
// flight-path angle, each against the two-body relations (Curtis:
// Orbital Mechanics for Engineering Students, 4th ed.).

import * as LD from './landing.js';
import { dot, cross, norm } from './vec.js';

let failures = 0;
function check(name, ok) { console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}`); if (!ok) failures++; }
const header = (s) => { console.log('='.repeat(60)); console.log(s); console.log('='.repeat(60)); };
const deg = Math.PI / 180;
const MU = 4902.8, R = 1737.4, g = MU / (R * R);             // the Moon (Curtis Table A.1, A.2)
// The periapsis radius of the two-body orbit through (r, v) (Curtis eqs.
// (2.40), (2.71)).
const periapsis = (r, v) => { const h = norm(cross(r, v)), en = dot(v, v) / 2 - MU / norm(r); return (h * h / MU) / (1 + Math.sqrt(Math.max(0, 1 + 2 * en * h * h / (MU * MU)))); };
// Two-body flight with a steady thrust accel along dir (a unit vector, or
// dirOf(r, v) at each stage) by RK4 in steps of dt, for t seconds or until
// the ground: { r, v, t, down }.
function fly(r, v, t, { accel = 0, dir = null, dirOf = null, dt = 0.0625 } = {}) {
  const f = (x, u) => { const k = -MU / norm(x) ** 3, d = dirOf ? dirOf(x, u) : dir; return [u, x.map((q, i) => k * q + (d ? accel * d[i] : 0))]; };
  let s = 0;
  while (s < t - 1e-12) {
    if (norm(r) < R) return { r, v, t: s, down: true };
    const h = Math.min(dt, t - s), at = (a, b, c) => a.map((q, i) => q + c * b[i]);
    const k1 = f(r, v), k2 = f(at(r, k1[0], h / 2), at(v, k1[1], h / 2)), k3 = f(at(r, k2[0], h / 2), at(v, k2[1], h / 2)), k4 = f(at(r, k3[0], h), at(v, k3[1], h));
    r = r.map((q, i) => q + (h / 6) * (k1[0][i] + 2 * k2[0][i] + 2 * k3[0][i] + k4[0][i]));
    v = v.map((q, i) => q + (h / 6) * (k1[1][i] + 2 * k2[1][i] + 2 * k3[1][i] + k4[1][i]));
    s += h;
  }
  return { r, v, t: s, down: norm(r) < R };
}

header('CASE 1: down from a 100 km orbit (deorbitDv, designBraking)');
const r0 = R + 100, rp = R + LD.DESCENT_PERIAPSIS_KM, vc = Math.sqrt(MU / r0);
const d1 = LD.deorbitDv(MU, r0, rp), vp = Math.sqrt(MU * (2 / rp - 2 / (r0 + rp)));
{
  const after = periapsis([r0, 0, 0], [0, vc - d1, 0]);
  console.log(`  the descent orbit burn ${(d1 * 1000).toFixed(3)} m/s: periapsis ${(after - R).toFixed(9)} km up (planned ${LD.DESCENT_PERIAPSIS_KM})`);
  check('slowed by deorbitDv, the orbit\'s periapsis is 15 km up (vis-viva, Curtis eq. (2.71); to 1e-9 km)', Math.abs(after - rp) < 1e-9);
}
const br = LD.designBraking({ r: [rp, 0, 0], v: [0, vp, 0], mu: MU, R, hEnd: 1.5 });
{
  const left = norm(br.end.v), h = norm(br.end.r) - R;
  console.log(`  braking from ${(vp * 1000).toFixed(1)} m/s at 15 km: ${(br.accel * 1000).toFixed(4)} m/s^2 for ${br.dur.toFixed(2)} s, ${(br.dv * 1000).toFixed(1)} m/s; ends ${(h * 1000).toFixed(1)} m up at ${(left * 1000).toFixed(3)} m/s`);
  check('the braking burn stops the craft 1.5 km up (within 5 m) with under one step\'s change of speed left (0.25 s of its thrust)', Math.abs(h - 1.5) < 0.005 && left <= br.accel * 0.25);
  check('it costs more than the speed it takes off: gravity\'s loss over the burn', br.dv > vp);
}

header('CASE 2: the last fall and stop (designTerminal)');
{
  const term = LD.designTerminal({ r: br.end.r, v: br.end.v, mu: MU, R, accel: 2.5 * g });
  // Flown: the fall, the burn straight up, then the engine off and the last
  // metre fallen.
  const a = fly(br.end.r, br.end.v, term.delay), b = fly(a.r, a.v, term.dur, { accel: term.accel, dir: term.dir, dt: 0.125 / 16 });
  const cutH = norm(b.r) - R, cutV = dot(b.r, b.v) / norm(b.r), c = fly(b.r, b.v, 600, { dt: 0.01 });
  const speed = norm(c.v);                                   // (the ground at rest: no spin here)
  console.log(`  fall ${term.delay.toFixed(2)} s, burn ${term.dur.toFixed(2)} s (${(term.dv * 1000).toFixed(1)} m/s); engine off ${(cutH * 1000).toFixed(2)} m up, coming down at ${(-cutV * 1000).toFixed(3)} m/s; down ${c.t.toFixed(2)} s later at ${(speed * 1000).toFixed(3)} m/s (TOUCHDOWN_SPEED ${LD.TOUCHDOWN_SPEED * 1000})`);
  // (The burn ends at the first of its 0.125 s steps to slow the fall under
  // 1.5 m/s: up to one step's 0.5 m/s under it.)
  check('the engine cut about a metre up (within 0.5 m), coming down under 1.5 m/s by no more than one step\'s change', Math.abs(cutH - 0.001) < 0.0005 && -cutV <= 0.0015 && -cutV > 0.0015 - term.accel * 0.125);
  check('it touches down under TOUCHDOWN_SPEED, and under 3 m/s as the flown descents do', c.down && speed < LD.TOUCHDOWN_SPEED && speed < 0.003);
}

header('CASE 3: back up into orbit (designAscent)');
{
  const a = LD.designAscent({ r: [R, 0, 0], v: [0, 0, 0], mu: MU, R, rOrbit: r0, normal: [0, 0, 1], accel: 5 * g });
  // Flown: the tilted rise, the prograde burn, the coast to apoapsis (in
  // steps a fifth of landing.js's).
  const rise = fly([R + 1e-3, 0, 0], [0, 0, 0], a.rise, { accel: a.accel, dir: a.dirRise, dt: 0.05 });
  const s = fly(rise.r, rise.v, a.dur, { accel: a.accel, dirOf: (x, u) => u.map((q) => q / norm(u)), dt: 0.05 });
  const hh = norm(cross(s.r, s.v)), en = dot(s.v, s.v) / 2 - MU / norm(s.r), sma = -MU / (2 * en), apo = sma * (1 + Math.sqrt(1 - hh * hh / (MU * sma)));
  console.log(`  tilted ${(a.kick / deg).toFixed(2)} deg for ${a.rise} s, prograde ${a.dur.toFixed(2)} s: apoapsis ${(apo - R).toFixed(3)} km up (designed ${(a.apo - R).toFixed(3)}, wanted 100); ${(a.dv * 1000).toFixed(1)} m/s in all against the orbit's ${(vc * 1000).toFixed(1)} m/s`);
  check('flown, the climb\'s apoapsis is the orbit\'s (within 0.01 km), and it does not touch the ground', Math.abs(apo - r0) < 0.01 && !rise.down && !s.down);
  check('the ascent costs more than the orbit\'s circular speed (gravity\'s loss), under 10 % more', a.dv > vc && a.dv < 1.1 * vc);
}

header('CASE 4: an entry\'s periapsis (entryPeriapsis)');
{
  // Into the Earth at 3 km/s excess, 12 degrees below the horizontal at
  // the ground: the hyperbola with that periapsis meets the ground there at
  // that angle (Curtis eqs. (2.40), (2.103)).
  const muE = 398600, RE = 6378, vinf = 3, rpE = LD.entryPeriapsis({ mu: muE, R: RE, vinf, gammaDeg: 12 });
  const e = 1 + rpE * vinf * vinf / muE, h = Math.sqrt(muE * rpE * (1 + e)), vR = Math.sqrt(vinf * vinf + 2 * muE / RE), gamma = Math.acos(h / (RE * vR)) / deg;
  console.log(`  periapsis ${rpE.toFixed(3)} km (${(RE - rpE).toFixed(1)} km below the ground); at the ground ${gamma.toFixed(12)} deg below the horizontal`);
  check('the hyperbola meets the ground 12 deg below the horizontal (1e-9 deg)', Math.abs(gamma - 12) < 1e-9 && rpE < RE);
}

console.log(failures ? `RESULT: ${failures} check(s) FAILED` : 'RESULT: all checks PASSED');
process.exit(failures ? 1 : 0);
