// @ts-check
// packages/physics/src/journeyEvents.js
//
// Each event of a journey's plan (journeyPlan.js) as the flight flies it
// (journeyFlight.js), one function a kind: the burn worked out from the
// craft's own state when the event comes (journeyCraft.js), flown, and
// what it did logged. flyEvent picks the one. Heliocentric EQJ km, km/s,
// kernel seconds.

import { stepCraft, aimTo, kernelSeconds, kernelMs } from './kernelHost.js';
import { eclToEqj } from './ephemeris.js';
import { bodyInfo, sphereOfInfluence } from './journeyBodies.js';
import { turnAngle, rotate, asymptoteVelocities, hohmannCircular } from './transfers.js';
import { propagate, lambert } from './orbital.js';
import { parkedAt } from './parkingPlane.js';
import { deorbitDv, designBraking, designTerminal, designAscent, planCapture, DESCENT_PERIAPSIS_KM, TOUCHDOWN_SPEED } from './landing.js';
import { KERNEL, bentAim } from './journeyPlan.js';
import { posAt, PLAN_ACCEL } from './journeyCraft.js';
import { timeToPeriapsis, asymptote, solve3, timeToApoapsis } from './journeyOrbit.js';
import { dot, cross, norm, unit, add, sub, scale, clampUnit, wrapPi } from './vec.js';

/** @import { PlanEvent, DepartEvent, DepartRingEvent, AimEvent } from './journeyPlan.js' */
/** @import { FlightCraft, FlightState, DepartBurn, KernelEvent } from './journeyCraft.js' */
/** @import { BodySet, Burn } from './kernelHost.js' */
/** @typedef {Extract<PlanEvent, { kind: 'capture' | 'rendezvous' }>} CaptureEvent */

const DAY = 86400;
const Z = [0, 0, 1];
// A craft the air brings down before its entry perigee, falling slower
// than this (km/s), came down by entry, not by a crash: its speed was the
// drag's doing, and the plan's parachutes take it from there.
const ENTRY_FALL_MAX = 0.3;
// The most of its orbit a capture or departure burn sweeps (rad): 10
// degrees, so it is near impulsive, as the plan prices it.
const BURN_ARC = 10 * Math.PI / 180;
// An aim that ends further than this from its point has not converged.
const AIM_CONVERGED_KM = 50;

/** @param {FlightCraft} craft @param {Extract<PlanEvent, { kind: 'point' }>} e @param {number} t */
function point(craft, e, t) {
  const { flyTo, sys, watches } = craft;
  // Home to the central body: how far from the aimed point on the arc.
  flyTo(t);
  const w = watches.find((x) => x.waypoint === e.waypoint);
  if (w && Math.abs(craft.s.t - t) < 1) w.pointMiss = norm(sub(craft.s.r, add(posAt(sys, e.body, craft.s.t), e.offsetEqj)));
}

// Leaving an orbit onto the way out.
/** @param {FlightCraft} craft @param {DepartEvent} e @param {number} t */
function depart(craft, e, t) {
  const { bodyState, burn, cheapEnv, departWant, env, flyTo, orbitShape, out, rel, searchEnv, sys, without } = craft;
  // From whatever orbit the craft is in now, the burn onto the outgoing
  // asymptote: at each of 72 points round the orbit, the two-body arc
  // (Lambert about the body) to a point out along the excess velocity a
  // sphere-crossing later; the cheapest is burned, as its full vector.
  // A long stay turns the orbit's plane (a planet's J2 precesses its
  // node, about 10 degrees a day at 400 km over Mars), so the plane may
  // no longer hold the way out: as a mission would, the departure waits
  // (up to `waitDays`, in half-day steps) for the plane to come round,
  // when that saves more than 2 %. The aims that follow tidy the rest.
  // Leaving a moon via its planet, the price moves with the moon round
  // the planet (3 % in a turn of a low orbit at Europa): the burn point
  // is looked for from half a turn before the planned time to half
  // after, not a whole turn after it.
  // (A turn of the parking orbit: the craft may not be in it yet, its
  // capture burn still to come.)
  flyTo(e.via ? Math.max(craft.s.t, t - Math.PI * Math.sqrt(e.rp ** 3 / bodyInfo(e.body).mu)) : t);
  // At each point round the orbit, the two hyperbolas through it that
  // leave on the way out (transfers.js asymptoteVelocities, exact); the
  // cheaper burn, at 72 points and then by golden section about the best.
  // (Leaving a moon via its planet, the way out about the moon at the
  // burn's own time: Europa goes 10 degrees round Jupiter in one turn of
  // a low orbit about it.)
  /** @param {FlightState} [st] @returns {DepartBurn | null} */
  const cheapest = (st = craft.s) => {
    const want0 = departWant(e, st.t), Bs = bodyState(e.body, st.t), B = Bs;
    const r = sub(st.r, Bs.r), v = sub(st.v, Bs.v);
    const a = 1 / (2 / norm(r) - dot(v, v) / B.mu), T = 2 * Math.PI * Math.sqrt(Math.abs(a) ** 3 / B.mu);
    /** @param {number} dt @returns {DepartBurn | null} */
    const at = (dt) => {
      const want = e.via && dt ? departWant(e, st.t + dt) : want0;
      const x = dt ? propagate(r, v, dt, B.mu) : { r, v };
      /** @type {DepartBurn | null} */
      let best = null;
      if (x) for (const v1 of asymptoteVelocities(x.r, want, B.mu)) {
        const d = sub(v1, x.v), m = norm(d);
        if (Number.isFinite(m) && (!best || m < best.m)) best = { dt, d, m, T, rb: norm(x.r), vb: norm(v1) };
      }
      return best;
    };
    let best = /** @type {DepartBurn | null} */ (null), bi = 0;
    for (let i = 0; i < 72; i++) { const c = at((T * i) / 72); if (c && (!best || c.m < best.m)) { best = c; bi = i; } }
    if (!best) return null;
    let lo = (T * (bi - 1)) / 72, hi = (T * (bi + 1)) / 72;
    const gr = (Math.sqrt(5) - 1) / 2, m = (/** @type {number} */ dt) => at(((dt % T) + T) % T)?.m ?? Infinity;
    for (let k = 0; k < 30; k++) { const c = hi - gr * (hi - lo), d = lo + gr * (hi - lo); if (m(c) < m(d)) hi = d; else lo = c; }
    const g = at((((lo + hi) / 2) % T + T) % T);
    return g && g.m < best.m ? g : best;
  };
  // The days ahead are looked at on a side run (in the full model with
  // the fields to degree 10: weeks at degree 50 are a minute), and only
  // the wait chosen is flown.
  // The cheapest of the half days, then golden section within half a day
  // either side of it: the plane turns about 4.5 degrees in half a day
  // at 400 km over Mars, enough to cost per cent.
  const t0 = craft.s.t, side = (/** @type {FlightState} */ from, /** @type {number} */ tt) => {
    const res = stepCraft(sys, { id: 0, version: 0, r: from.r, v: from.v, t: from.t, tEnd: tt, primary: null, burns: out.burns, maxSteps: 2e6, ...(env ? { env: searchEnv } : {}) });
    return res.complete && !res.events.some((/** @type {KernelEvent} */ q) => q.type === 'impact') ? { r: res.r, v: res.v, t: res.t } : null;
  };
  let best = cheapest(), bestAt = craft.s.t, st = /** @type {FlightState | null} */ ({ ...craft.s });
  const onDay = best?.m, now0 = best, seen = [{ st: { ...craft.s }, b: best }];
  for (let h = 0.5; h <= (e.waitDays ?? 30) && best; h += 0.5) {
    st = side(/** @type {FlightState} */ (st), t0 + h * DAY);
    if (!st) break;
    seen.push({ st, b: cheapest(st) });
  }
  const low = seen.reduce((q, x) => (x.b && (!q.b || x.b.m < q.b.m) ? x : q), seen[0]);
  if (low.b && now0 && low.b.m < now0.m * 0.98) {
    const k = seen.indexOf(low), from = seen[Math.max(0, k - 1)].st, hiT = seen[Math.min(seen.length - 1, k + 1)].st.t;
    const f = (/** @type {number} */ tt) => { const x = side(from, tt); return (x && cheapest(x)?.m) ?? Infinity; };
    const g = (Math.sqrt(5) - 1) / 2;
    let a = from.t, b = hiT, c1 = b - g * (b - a), c2 = a + g * (b - a), f1 = f(c1), f2 = f(c2);
    for (let i = 0; i < 16; i++) {
      if (f1 < f2) { b = c2; c2 = c1; f2 = f1; c1 = b - g * (b - a); f1 = f(c1); }
      else { a = c1; c1 = c2; f1 = f2; c2 = a + g * (b - a); f2 = f(c2); }
    }
    bestAt = Math.min(f1, f2) < low.b.m ? (f1 < f2 ? c1 : c2) : low.st.t;
  }
  if (bestAt !== t0) { flyTo(bestAt); best = cheapest() ?? best; }
  if (!best) { out.log.push(`depart ${e.body}: no burn found`); out.trouble.push(`no burn leaves ${bodyInfo(e.body).name} on the way out`); return; }
  // Near impulsive, as for a capture: a harder burn where PLAN_ACCEL
  // would sweep more than BURN_ARC of the way round (5.7 km/s from a
  // low orbit about Europa would sweep 60 degrees in a fixed direction).
  /** @param {DepartBurn} b */
  const accelOf = (b) => Math.max(PLAN_ACCEL, (b.m * 1000) / (BURN_ARC * b.rb / b.vb));
  // Leaving a planet's moon via the planet, the burn is then set so the
  // excess velocity about the planet is the one planned: Newton on the
  // burn from the patched conics' one, each trial a side run in the
  // kernel to past the planet's outer major moons (three days at
  // Jupiter), its osculating asymptote about the planet there.
  if (e.aimPlanet) {
    let tb0 = craft.s.t + best.dt;
    if (tb0 - (best.m * 1000) / accelOf(best) / 2 < craft.s.t) tb0 += best.T;
    const st = stepCraft(sys, { id: 0, version: 0, r: craft.s.r, v: craft.s.v, t: craft.s.t, tEnd: tb0, primary: null, burns: out.burns, maxSteps: 2e6, ...(env ? { env } : {}) });
    const want = departWant(e, tb0, true), muP = bodyInfo(e.via).mu, later = out.burns.filter((b) => b.t1 > tb0);
    /** @param {number[]} dv */
    const excess = (dv) => {
      const res = stepCraft(sys, { id: 0, version: 0, r: st.r, v: add(st.v, dv), t: tb0, tEnd: tb0 + /** @type {number} */ (e.aimPlanet), primary: null, burns: later, maxSteps: 2e6, ...(env ? { env: cheapEnv } : {}) });
      if (!res.complete || res.events.some((/** @type {KernelEvent} */ q) => q.type === 'impact')) return null;
      const P = bodyState(/** @type {string} */ (e.via), res.t);
      return asymptote(sub(res.r, P.r), sub(res.v, P.v), muP);
    };
    let d = best.d, f = st.complete ? excess(d) : null, off0 = f ? norm(sub(f, want)) : Infinity, off = off0;
    for (let it = 0; it < 6 && f && off > 1e-4; it++) {
      const cols = /** @type {number[][]} */ ([0, 1, 2].map((j) => { const dd = [...d]; dd[j] += 1e-4; const q = excess(dd); return q && scale(sub(q, /** @type {number[]} */ (f)), 1e4); }));   // (each is a vector: a null breaks out just below)
      if (cols.some((c) => !c)) break;
      const A = [0, 1, 2].map((i) => [cols[0][i], cols[1][i], cols[2][i]]), step = solve3(A, sub(want, f));
      if (!step) break;
      const dn = add(d, step), fn = excess(dn), on = fn ? norm(sub(fn, want)) : Infinity;
      if (!(on < off)) break;
      d = dn; f = fn; off = on;
    }
    if (off < off0) { best.d = d; best.m = norm(d); best.dt = tb0 - craft.s.t; }
    // Then aimed, from there, at the leg's aim point, as the aims are
    // flown: what is left is the Sun's pull on the way out of the
    // planet's sphere, months of it, cheapest to correct in the burn
    // itself (an aim half a day on cost Europa to Earth 120 m/s; folded
    // into the burn, 5).
    const A = e.aimAt, Tk = /** @type {number} */ (A && kernelSeconds(new Date(A.arrive)));
    const k = A && st.complete ? aimTo(A.without ? without(A.without) : sys, { r: st.r, v: st.v, t0: tb0, T: Tk, target: add(posAt(sys, A.body, Tk), A.offsetEqj), burns: later, dv0: best.d, rounds: 3, damped: true, env, envJ: env && cheapEnv }) : null;
    if (k && k.after < k.miss) { best.d = k.dv; best.m = norm(k.dv); best.dt = tb0 - craft.s.t; best.aimedKm = k.after; }
    best.offMs = off * 1000;
  }
  const accel = accelOf(best);
  let tb = craft.s.t + best.dt;
  if (tb - (best.m * 1000) / accel / 2 < craft.s.t) tb += best.T;
  const from = orbitShape(e.body);
  // How far the orbit's plane is off the way out as it leaves (for the
  // record: the plan prices it, journeyPlane.js planeAt).
  const { r: rNow, v: vNow } = rel(e.body, craft.s.t), offDeg = Math.asin(Math.min(1, Math.abs(dot(unit(cross(rNow, vNow)), unit(departWant(e, craft.s.t)))))) * 180 / Math.PI;
  burn(tb, best.d, best.m, null, null, accel);
  out.log.push(`depart ${e.body}: ${(best.m * 1000).toFixed(0)} m/s${accel > PLAN_ACCEL ? ` (at ${accel.toFixed(0)} m/s^2)` : ''}, ${((tb - kernelSeconds(new Date(e.ms))) / 3600).toFixed(1)} h after the planned time${best.offMs !== undefined ? ` (the excess about ${bodyInfo(e.via).name} first matched to ${best.offMs.toFixed(1)} m/s${best.aimedKm !== undefined ? `, then aimed to ${best.aimedKm.toFixed(0)} km` : ''})` : ''}${bestAt !== t0 && onDay ? ` (${(onDay * 1000).toFixed(0)} m/s on the planned day)` : ''}${from ? `; from an orbit of mean a ${from.aMean.toFixed(1)} km, e ${from.e.toFixed(4)}` : ''}, the plane ${offDeg.toFixed(2)} deg off the way out`);
}

// Phasing on a parking orbit to where the plan has the craft.
/** @param {FlightCraft} craft @param {Extract<PlanEvent, { kind: 'phase' }>} e @param {number} t */
function phase(craft, e, t) {
  const { burn, durOf, flyTo, out, rel } = craft;
  // The craft on its parking orbit, against where the plan has it (the
  // capture comes at the flown periapsis, hours from the planned one at
  // Jupiter, so the craft can be a third of a turn off): a tangential
  // burn onto a phasing orbit, N turns on it, and the burn back, so that
  // it gains or loses that angle before the departure (two-body, the
  // most turns the stay allows: the cheapest). What is left the
  // departure's own arc takes up.
  flyTo(t);
  const { r, v, B } = rel(e.body, craft.s.t), n = unit(cross(r, v)), mu = B.mu, rr = norm(r);
  const want = eclToEqj(parkedAt(e.parked.orbit, (kernelMs(craft.s.t) - e.parked.t0) / 1000, e.parked.rc, mu).r);
  const w = sub(want, scale(n, dot(want, n)));
  const off = Math.atan2(dot(cross(unit(r), unit(w)), n), dot(unit(r), unit(w)));
  // (The orbit's own semi-major axis and period, not the circle's at
  // this radius: the capture leaves it a little eccentric.)
  const a = 1 / (2 / rr - dot(v, v) / mu), T = 2 * Math.PI * Math.sqrt(a ** 3 / mu), N = Math.floor((kernelSeconds(new Date(e.untilMs)) - craft.s.t - 0.5 * T) / T);
  if (N < 1 || Math.abs(off) < 1e-4) { out.log.push(`phase at ${e.body}: ${(off * 180 / Math.PI).toFixed(2)} deg off, left to the departure`); return; }
  const Tp = T - off / (2 * Math.PI) * T / N, ap = a * (Tp / T) ** (2 / 3);
  const dv = Math.sqrt(mu * (2 / rr - 1 / ap)) - norm(v), sg = Math.sign(dv), t1 = craft.s.t + durOf(Math.abs(dv)) / 2;
  if (2 * ap - rr < bodyInfo(e.body).radius + 100) { out.log.push(`phase at ${e.body}: ${(off * 180 / Math.PI).toFixed(1)} deg off, no phasing orbit clears the planet`); return; }
  burn(t1, [sg, 0, 0], Math.abs(dv), 'vnb', e.body);
  burn(t1 + N * Tp, [-sg, 0, 0], Math.abs(dv), 'vnb', e.body);
  out.correctionsDv = (out.correctionsDv ?? 0) + 2 * Math.abs(dv);
  out.log.push(`phase at ${e.body}: ${(off * 180 / Math.PI).toFixed(1)} deg off where the plan has the craft; ${N} turns on a phasing orbit, 2 x ${(Math.abs(dv) * 1000).toFixed(1)} m/s`);
}

// Leaving a planet's parking orbit for its moon, from where the craft is.
/** @param {FlightCraft} craft @param {DepartRingEvent & { to: string, arrMs: number }} e @param {number} t */
function departToMoon(craft, e, t) {
  const { bodyState, burn, durOf, flyTo, out, rel } = craft;
  // From a parking orbit the plan captured into (parkingPlane.js parkedAt):
  // at the planned time, from where the craft is, onto the arc to the
  // moon's place at the arrival (Lambert about the planet, the cheaper
  // way round), the burn centred there. (Waiting for the craft to come
  // round to a point, up to a turn, reached the moon's place late.)
  // Within half a turn of the planned time, the point on the craft's
  // own orbit that costs least (its plane and phase are the flown ones,
  // a few degrees from the plan's): 48 times, then golden section.
  const mu = bodyInfo(e.body).mu, here = rel(e.body, craft.s.t), T = 2 * Math.PI * Math.sqrt((1 / (2 / norm(here.r) - dot(here.v, here.v) / mu)) ** 3 / mu);
  flyTo(Math.max(craft.s.t, t - T / 2 - durOf(e.dv)));
  const { r, v } = rel(e.body, craft.s.t), t0 = craft.s.t;
  const Ta = kernelSeconds(new Date(e.arrMs)), M = bodyState(e.to, Ta), Pl = bodyState(e.body, Ta), r2 = sub(M.r, Pl.r);
  /** @param {number} tc */
  const leave = (tc) => {
    const c = propagate(r, v, tc - t0, mu);
    if (!c) return null;
    let best = null;
    for (const pro of [true, false]) {
      const arc = lambert(c.r, r2, Ta - tc, mu, pro), d = arc && sub(arc.v1, c.v);
      if (d && (!best || norm(d) < norm(best.dv))) best = { dv: d, c, tc };
    }
    return best;
  };
  const lo0 = Math.max(t0 + durOf(e.dv) / 2, t - T / 2), hi0 = t + T / 2;
  let bi = null;
  for (let i = 0; i <= 48; i++) { const x = leave(lo0 + ((hi0 - lo0) * i) / 48); if (x && (!bi || norm(x.dv) < norm(bi.dv))) bi = x; }
  if (!bi) { out.log.push(`depart ${e.body}: no arc to ${e.to}`); out.trouble.push(`the departure from ${bodyInfo(e.body).name} found no arc`); return; }
  let lo = Math.max(lo0, bi.tc - (hi0 - lo0) / 48), hi = Math.min(hi0, bi.tc + (hi0 - lo0) / 48);
  const gr = (Math.sqrt(5) - 1) / 2, cost = (/** @type {number} */ x) => { const q = leave(x); return q ? norm(q.dv) : Infinity; };
  for (let i = 0; i < 30; i++) { const a = hi - gr * (hi - lo), b = lo + gr * (hi - lo); if (cost(a) < cost(b)) hi = b; else lo = a; }
  const g = leave((lo + hi) / 2);
  if (g && norm(g.dv) < norm(bi.dv)) bi = g;
  burn(bi.tc, bi.dv, norm(bi.dv));
  const off = Math.acos(clampUnit(dot(unit(bi.c.r), unit(e.dirEqj)))) * 180 / Math.PI;
  out.log.push(`depart ${e.body}: ${(norm(bi.dv) * 1000).toFixed(0)} m/s, ${((bi.tc - t) / 60).toFixed(0)} min from the planned time, ${off.toFixed(1)} deg from the planned point (the plan's ${(e.dv * 1000).toFixed(0)})`);
}

/** @param {FlightCraft} craft @param {DepartRingEvent} e @param {number} t */
function departRing(craft, e, t) {
  const { burn, durOf, flyTo, out, rel } = craft;
  // Leaving a planet for its moon: prograde where the planned arc starts.
  flyTo(t);
  const { r, v, B } = rel(e.body, craft.s.t);
  const n = unit(cross(r, v)), w = Math.sqrt(B.mu / norm(r) ** 3);
  const target = unit(sub(e.dirEqj, scale(n, dot(e.dirEqj, n))));
  const ang = Math.atan2(dot(cross(unit(r), target), n), dot(unit(r), target));
  t = craft.s.t + (((ang % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) / w;
  if (t - durOf(e.dv) / 2 < craft.s.t) t += 2 * Math.PI / w;
  burn(t, [1, 0, 0], e.dv, 'vnb', e.body);
  out.log.push(`depart ${e.body}: ${(e.dv * 1000).toFixed(0)} m/s prograde, ${((t - kernelSeconds(new Date(e.ms))) / 60).toFixed(0)} min after the planned time`);
}

// Down to the surface: set down, an entry, or a powered descent.
/** @param {FlightCraft} craft @param {Extract<PlanEvent, { kind: 'land' }>} e @param {number} t */
function land(craft, e, t) {
  const { axesOf, body, bodyState, burn, durOf, flyTo, localGravity, out, rel, setDown, siteAt } = craft;
  if (e.mode === 'setdown') { flyTo(t); setDown(e.body, e.waypoint, 'setdown'); out.log.push(`set down on ${e.body}`); return; }
  craft.landingOn = e.body; craft.touch = null;
  if (e.mode === 'entry') {
    // Through the air: the drag-free path flown to its perigee, set down
    // beneath it. A path that meets the ground first is a crash: the
    // perigee was meant to be the entry height, well up.
    flyTo(t);
    for (let i = 0; i < 4 && !craft.touch && !out.impact; i++) {
      const { r, v, B } = rel(e.body, craft.s.t), tp = timeToPeriapsis(r, v, B.mu);
      if (!(tp > 1)) break;
      flyTo(craft.s.t + tp);
    }
    if (out.impact) return true;
    if (craft.touch) {
      const B = bodyState(e.body, craft.s.t), [X, Y, W] = axesOf(e.body, craft.s.t), d = sub(craft.s.r, B.r);
      const speed = norm(sub(craft.s.v, siteAt({ key: e.body, local: [dot(X, d), dot(Y, d), dot(W, d)] }, craft.s.t).v));
      // The air brought it down on the way (a low perigee from orbit:
      // the full model's drag), slowed to a fall the parachutes the
      // plan assumes would take: an entry, set down there.
      if (speed < ENTRY_FALL_MAX) {
        craft.s = craft.touch;
        setDown(e.body, e.waypoint, 'entry', { entryKm: 0 });
        craft.landingOn = null; craft.touch = null;
        out.log.push(`entry at ${e.body}: down through the air before its perigee, falling at ${(speed * 1000).toFixed(0)} m/s, set down there`);
        return;
      }
      out.impact = { body: e.body, t: craft.s.t, speed };
      out.log.push(`entry at ${e.body}: the drag-free path met the ground at ${(speed * 1000).toFixed(0)} m/s before its perigee`);
      craft.landingOn = null; craft.touch = null;
      return true;
    }
    const hp = norm(rel(e.body, craft.s.t).r) - bodyInfo(e.body).radius;
    setDown(e.body, e.waypoint, 'entry', { entryKm: hp });
    craft.landingOn = null; craft.touch = null;
    out.log.push(`entry at ${e.body}: perigee ${hp.toFixed(0)} km up, set down beneath it`);
    return;
  }
  // An airless body, from the low orbit the capture left it in: the
  // descent orbit to 15 km, then from its periapsis the braking burn
  // and the last fall and stop, each worked out from the craft's own
  // state when it comes to it.
  flyTo(Math.max(t, ...out.burns.map((b) => b.t1)) + 60);
  if (out.impact) return true;
  const Bk = body(e.body, craft.s.t), R = Bk.radius, g = Bk.mu / (R * R);
  let { r, v } = rel(e.body, craft.s.t);
  // The descent orbit from the orbit the craft is really in (circular
  // to a few thousandths, and the body's J2 swings its osculating
  // radius), so the burn along the velocity that puts the two-body
  // periapsis 15 km up (bisection), not the circular orbit's.
  /** @param {number} dv */
  const rpAfter = (dv) => {
    const vv = sub(v, scale(unit(v), dv)), h = norm(cross(r, vv)), en = dot(vv, vv) / 2 - Bk.mu / norm(r);
    return (h * h / Bk.mu) / (1 + Math.sqrt(Math.max(0, 1 + 2 * en * h * h / (Bk.mu * Bk.mu))));
  };
  const rpWant = R + DESCENT_PERIAPSIS_KM;
  let d1 = deorbitDv(Bk.mu, norm(r), rpWant);
  if (Math.abs(rpAfter(d1) - rpWant) > 0.1) {
    let lo = -0.3, hi = 0.9 * norm(v);
    if (rpAfter(lo) > rpWant && rpAfter(hi) < rpWant) {
      for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (rpAfter(m) > rpWant) lo = m; else hi = m; }
      d1 = (lo + hi) / 2;
    }
  }
  const b1 = burn(craft.s.t + durOf(Math.abs(d1)) / 2 + 1, [-Math.sign(d1) || -1, 0, 0], Math.abs(d1), 'vnb', e.body);
  flyTo((b1 ? b1.t1 : craft.s.t) + 10);   // no burn when d1 is 0
  // Half an orbit down to the periapsis, the braking burn worked out two
  // minutes short of it (the Earth's pull and the Moon's J2 move a
  // periapsis by kilometres over the half orbit).
  ({ r, v } = rel(e.body, craft.s.t));
  /** @param {number[]} rr @param {number[]} vv */
  const toPeri = (rr, vv) => { const tp = timeToPeriapsis(rr, vv, Bk.mu); return tp > 0 ? tp : tp + 2 * Math.PI * Math.sqrt((1 / (2 / norm(rr) - dot(vv, vv) / Bk.mu)) ** 3 / Bk.mu); };
  flyTo(craft.s.t + toPeri(r, v) - 120);
  if (out.impact) return true;
  ({ r, v } = rel(e.body, craft.s.t));
  const dtp = toPeri(r, v), x = propagate(r, v, dtp, Bk.mu) ?? { r, v };
  const br = designBraking({ r: x.r, v: x.v, mu: Bk.mu, R, hEnd: 1.5 });
  if (!br) { out.log.push(`descent to ${e.body}: no braking burn stops it above the ground`); out.trouble.push(`no braking burn sets it down on ${bodyInfo(e.body).name}`); craft.landingOn = null; return; }
  const tB = craft.s.t + dtp, scripted = (/** @type {number} */ t0, /** @type {number} */ t1, /** @type {number} */ a, /** @type {number[]} */ dir, /** @type {boolean} */ frame) => { const b = { t0, t1, dir, F: a * 1000, m0: 1, mdot: 0, scripted: true, ...(frame ? { frame: 'vnb', about: e.body } : {}) }; out.burns.push(b); return b; };
  scripted(tB, tB + br.dur, br.accel, [-1, 0, 0], true);
  flyTo(tB + br.dur + 0.5, 30);
  let term = null, match = 0;
  if (!craft.touch && !out.impact) {
    // Across the ground: the braking stopped the craft in space, where
    // the ground beneath moves with the body's spin (4.6 m/s on the
    // Moon's equator), so a sideways burn matches it.
    ({ r, v } = rel(e.body, craft.s.t));
    const Bs = bodyState(e.body, craft.s.t), [X, Y, W] = axesOf(e.body, craft.s.t), dd = sub(craft.s.r, Bs.r);
    const gv = sub(siteAt({ key: e.body, local: [dot(X, dd), dot(Y, dd), dot(W, dd)] }, craft.s.t).v, Bs.v), up = unit(r);
    let dh = sub(gv, v);
    dh = sub(dh, scale(up, dot(dh, up)));
    match = norm(dh);
    if (match > 1e-5) { burn(craft.s.t + durOf(match) / 2 + 0.5, dh, match); flyTo(craft.s.t + durOf(match) + 1, 1); ({ r, v } = rel(e.body, craft.s.t)); }
    // The fall is designed on the gravity the flight's model has here,
    // radially (the body's J2 and, in the full model, its field's
    // mascons change it by tenths of a percent: metres over the fall).
    term = designTerminal({ r, v, mu: localGravity(e.body) * dot(r, r), R, accel: 2.5 * g });
    if (term) scripted(craft.s.t + term.delay, craft.s.t + term.delay + /** @type {number} */ (term.dur), term.accel, term.dir, false);
    flyTo(craft.s.t + (term ? term.delay + /** @type {number} */ (term.dur) : 0) + 600, 1);
  }
  if (out.impact) return true;
  if (craft.touch) craft.s = craft.touch;
  const dv = Math.abs(d1) + br.dv + match + (term?.dv ?? 0);
  const up = norm(rel(e.body, craft.s.t).r) - R;
  if (!craft.touch && up > 0.1) { out.log.push(`descent to ${e.body}: still ${(up * 1000).toFixed(0)} m up`); out.trouble.push(`the descent to ${bodyInfo(e.body).name} stopped ${(up * 1000).toFixed(0)} m up`); craft.landingOn = null; return; }
  const speed = setDown(e.body, e.waypoint, 'descent', { dv });
  craft.landingOn = null; craft.touch = null;
  if (speed > TOUCHDOWN_SPEED) { out.impact = { body: e.body, t: craft.s.t, speed }; craft.held = null; out.log.push(`descent to ${e.body}: hit the ground at ${(speed * 1000).toFixed(1)} m/s`); return true; }
  out.log.push(`landed on ${e.body}: ${(speed * 1000).toFixed(1)} m/s at touchdown, ${(dv * 1000).toFixed(0)} m/s for the descent (descent orbit ${(Math.abs(d1) * 1000).toFixed(0)}, braking ${(br.dv * 1000).toFixed(0)} at ${(br.accel * 1000).toFixed(2)} m/s^2, across ${(match * 1000).toFixed(1)}, last ${((term?.dv ?? 0) * 1000).toFixed(0)})`);
  return undefined;
}

// Up from the surface into the low orbit the next departure leaves.
/** @param {FlightCraft} craft @param {Extract<PlanEvent, { kind: 'liftoff' }>} e @param {number} t */
function liftoff(craft, e, t) {
  const { axesOf, body, bodyState, burn, departWant, flyTo, out, plan, rel, siteAt } = craft;
  if (!craft.held) { out.log.push(`liftoff from ${e.body}: not on the ground`); return; }
  flyTo(t);
  const L = out.landings[out.landings.length - 1];
  L.until = craft.s.t;
  const here = siteAt(craft.held, craft.s.t);
  craft.held = null;
  if (!KERNEL.has(e.body)) { craft.s = { r: here.r, v: here.v, t: craft.s.t }; out.log.push(`liftoff from ${e.body}`); return; }
  // Into the plane of the way out: the next departure's excess
  // velocity (or eastward, failing one), turned the way the body spins.
  const Bk = body(e.body, craft.s.t), R = Bk.radius, g = Bk.mu / (R * R), B = bodyState(e.body, craft.s.t);
  const r = sub(here.r, B.r), v = sub(here.v, B.v), up = unit(r), pole = axesOf(e.body, craft.s.t)[2];
  const next = plan.events.find((x) => x.ms > e.ms && x.body === e.body && (x.kind === 'depart' || x.kind === 'depart-ring'));
  const u = next ? (next.kind === 'depart' ? departWant(next, kernelSeconds(new Date(next.ms))) : /** @type {DepartRingEvent} */ (next).dirEqj) : null;
  let along = u ? sub(u, scale(up, dot(u, up))) : null;
  if (!along || norm(along) < 1e-6 * norm(/** @type {number[]} */ (u))) along = cross(pole, up);
  along = unit(along);
  if (dot(cross(up, along), pole) < 0) along = scale(along, -1);
  const accel = 5 * g;
  const a = designAscent({ r, v, mu: Bk.mu, R, rOrbit: e.rOrbit, normal: unit(cross(up, along)), accel });
  craft.s = { r: add(here.r, scale(up, 1e-3)), v: here.v, t: craft.s.t };
  if (!a) { out.log.push(`liftoff from ${e.body}: no ascent found`); out.trouble.push(`no ascent from ${bodyInfo(e.body).name}`); return; }
  const t0 = craft.s.t;
  out.burns.push({ t0, t1: t0 + a.rise, dir: a.dirRise, F: accel * 1000, m0: 1, mdot: 0, scripted: true });
  out.burns.push({ t0: t0 + a.rise, t1: t0 + a.rise + a.dur, dir: [1, 0, 0], F: accel * 1000, m0: 1, mdot: 0, scripted: true, frame: 'vnb', about: e.body });
  // The circularising burn at the apoapsis, from the craft's own
  // state when the climb is done.
  flyTo(t0 + a.rise + a.dur + 1);
  if (out.impact) return true;
  const c = rel(e.body, craft.s.t), tA = craft.s.t + Math.max(0, timeToApoapsis(c.r, c.v, Bk.mu)), xa = propagate(c.r, c.v, tA - craft.s.t, Bk.mu);
  const circ = xa ? Math.sqrt(Bk.mu / norm(xa.r)) - norm(xa.v) : a.circ;
  burn(tA, [Math.sign(circ), 0, 0], Math.abs(circ), 'vnb', e.body);
  L.ascentDv = accel * (a.rise + a.dur) + Math.abs(circ);
  out.log.push(`liftoff from ${e.body}: ${(L.ascentDv * 1000).toFixed(0)} m/s into orbit (tilt ${(a.kick * 180 / Math.PI).toFixed(1)} deg, climb ${(a.rise + a.dur).toFixed(0)} s, circularise ${(circ * 1000).toFixed(0)} m/s at ${(norm(xa?.r ?? [R, 0, 0]) - R).toFixed(0)} km)`);
  return undefined;
}

// An orbit change's burn along the velocity.
/** @param {FlightCraft} craft @param {Extract<PlanEvent, { kind: 'tangent' }>} e @param {number} t */
function tangent(craft, e, t) {
  const { burn, durOf, flyTo } = craft;
  flyTo(t - durOf(Math.abs(e.dv)) / 2 - 1);
  // Centred on its time, unless that would start it before the craft
  // is there (an orbit change that opens the journey): then from now,
  // or its first half is never flown.
  burn(Math.max(t, craft.s.t + durOf(Math.abs(e.dv)) / 2), [Math.sign(e.dv), 0, 0], Math.abs(e.dv), 'vnb', e.body);
}

// Into orbit at the periapsis.
/** @param {FlightCraft} craft @param {CaptureEvent} e @param {number} t */
function capture(craft, e, t) {
  const { bodyState, burn, durOf, env, flyTo, orbitShape, out, peri, plan, rel, sys, watches } = craft;
  // Near the planned periapsis: its time and state on the two-body
  // hyperbola about the body, from six hours before and again from five
  // minutes before (the Sun's pull and the body's J2 move it over the
  // hours), from the craft's own state.
  const lead = 6 * 3600 + durOf(5);
  flyTo(Math.min(t, peri.get(e.body) ?? t) - lead);
  if (out.impact) return true;
  let { r, v, B } = rel(e.body, craft.s.t), dtp = Math.max(0, timeToPeriapsis(r, v, B.mu));
  if (dtp > 600) {
    flyTo(craft.s.t + dtp - 300);
    if (out.impact) return true;
    ({ r, v, B } = rel(e.body, craft.s.t));
    dtp = Math.max(0, timeToPeriapsis(r, v, B.mu));
  }
  const x = propagate(r, v, dtp, B.mu) ?? { r, v };
  const tp = craft.s.t + dtp, rp = norm(x.r), vp = norm(x.v);
  const dv = vp - Math.sqrt(B.mu / rp), rc = e.rp ?? rp;
  // From periapsis on, not centred on it: braking before periapsis
  // would drop the path into the body (a 6 km/s capture takes minutes).
  // Steered (landing.js planCapture), so the orbit ends circular: two
  // halves, each at its own pitch from retrograde, into a circular orbit
  // near the periapsis, then a Hohmann transfer to the planned radius.
  // Held retrograde, a 2 km/s capture at Mars left the orbit at e 0.04,
  // and every departure from it cost 2 to 5 % more than the plan's.
  // And near impulsive, as the plan prices it: no more than BURN_ARC of
  // the orbit swept in the burn, a harder one where PLAN_ACCEL would
  // sweep more (a 5.8 km/s capture 300 km over Europa sweeps 65 degrees
  // at 20 m/s^2, and held retrograde left the periapsis under the
  // ground; at the planets and the Moon, 12 degrees at most).
  const accel = Math.max(PLAN_ACCEL, (Math.max(0, dv) * 1000) / (BURN_ARC * rp / vp));
  const tb = Math.max(tp, craft.s.t);
  for (const w of watches) if (w.body === e.body && w.t0 <= tb && w.t1 >= tb) w.t1 = tb;
  const cap = dv > 0 ? planCapture({ r: x.r, v: x.v, mu: B.mu, R: bodyInfo(e.body).radius, rc, accel: accel / 1000 }) : null;
  let tEnd = tb, flownDv = 0, moved = /** @type {{ from: number, dv: number } | null} */ (null);
  // The orbit flown so far, from time t on (a side run to t, then a turn).
  /** @param {number} t */
  const shapeAt = (t) => {
    const res = stepCraft(sys, { id: 0, version: 0, r: craft.s.r, v: craft.s.v, t: craft.s.t, tEnd: t, primary: null, burns: out.burns, maxSteps: 2e6, ...(env ? { env } : {}) });
    return res.complete && !res.events.some((/** @type {KernelEvent} */ q) => q.type === 'impact') ? orbitShape(e.body, { r: res.r, v: res.v, t: res.t }) : null;
  };
  let turned = /** @type {{ from: number, to: number, yaw: number } | null} */ (null);
  if (cap) {
    // The two halves yawed by y out of the plane, each longer by
    // 1 / cos y so the braking in the plane is as planned.
    /** @param {number} y */
    const halves = (y) => cap.pitch.map((/** @type {number} */ p, /** @type {number} */ i) => ({ t0: tb + (i * cap.dur) / 2 / Math.cos(y), t1: tb + ((i + 1) * cap.dur) / 2 / Math.cos(y), dir: [-Math.cos(p) * Math.cos(y), Math.sin(p) * Math.cos(y), Math.sin(y)], F: accel, m0: 1, mdot: 0, scripted: true, frame: 'vnb', about: e.body }));
    let yaw = 0;
    // Into a parking orbit the next leg leaves from where the craft is
    // on it: the plan's plane (parkingPlane.js parkedAt). The point aims put
    // the periapsis at the plan's, but the plane holds the kernel's way
    // in too, up to degrees from the patched conics' (0.8 to 2.9 at
    // Jupiter, 414,000 to 106,000 km from its centre), and a turn of the
    // circular orbit later costs its speed times the angle (Curtis eq.
    // (6.20): 0.2 to 1.7 km/s there). The capture's periapsis lies in
    // both planes, so the turn is cheapest in the capture burn itself
    // (6 to 150 m/s).
    // Secant on the yaw, by side runs through the burn, for the angle of
    // the orbit's normal about the position to the plan's.
    const pk = e.parked;
    if (pk) {
      /** @param {number} y */
      const err = (y) => {
        const hb = halves(y), t1 = hb[hb.length - 1].t1 + 1;
        const res = stepCraft(sys, { id: 0, version: 0, r: craft.s.r, v: craft.s.v, t: craft.s.t, tEnd: t1, primary: null, burns: [...out.burns, ...hb], maxSteps: 2e6, ...(env ? { env } : {}) });
        if (!res.complete || res.events.some((/** @type {KernelEvent} */ q) => q.type === 'impact')) return null;
        const Bt = bodyState(e.body, res.t), r1 = sub(res.r, Bt.r), n = unit(cross(r1, sub(res.v, Bt.v))), ru = unit(r1);
        const want = parkedAt(pk.orbit, (kernelMs(res.t) - pk.t0) / 1000, pk.rc, B.mu), nw = unit(eclToEqj(cross(want.r, want.v)));
        const nt = unit(sub(nw, scale(ru, dot(nw, ru))));
        return Math.atan2(dot(cross(n, nt), ru), dot(n, nt));
      };
      const g0 = err(0);
      if (g0 !== null && Math.abs(g0) > 1e-5) {
        let y0 = 0, f0 = g0, y1 = 0.05 * Math.sign(g0), f1 = err(y1);
        for (let i = 0; i < 8 && f1 !== null && Math.abs(f1) > 1e-5 && f1 !== f0; i++) {
          const y2 = Math.max(-0.5, Math.min(0.5, y1 - (f1 * (y1 - y0)) / (f1 - f0)));
          y0 = y1; f0 = f1; y1 = y2; f1 = err(y1);
        }
        if (f1 !== null && Math.abs(f1) < Math.abs(g0)) { yaw = y1; turned = { from: Math.abs(g0), to: Math.abs(f1), yaw }; }
      }
    }
    out.burns.push(...halves(yaw));
    tEnd = tb + cap.dur / Math.cos(yaw); flownDv = cap.dv / Math.cos(yaw);
    // Then the Hohmann transfer to the planned radius, as the mean one:
    // in the body's J2 field the osculating radius swings by kilometres
    // round each turn, so a transfer of a few kilometres is worked out
    // on the orbit's mean semi-major axis (orbitShape), its two burns
    // along the velocity half the transfer's period apart (Curtis Sec.
    // 6.2), not at apsides from the two-body orbit. Twice, the second
    // pass tidying what J2 left. Not if the next event comes first (an
    // orbit change straight after), nor for under 100 m.
    const next = plan.events.find((q) => q.ms > e.ms && !['arrive', 'point', 'land'].includes(q.kind));
    for (let pass = 0; pass < 2; pass++) {
      const now = shapeAt(tEnd + 1);
      if (!now || Math.abs(now.aMean - rc) < 0.1) break;
      const h = hohmannCircular(B.mu, now.aMean, rc), sg = Math.sign(rc - now.aMean), gap = Math.PI * Math.sqrt(h.a ** 3 / B.mu);
      const t1 = tEnd + 5 + durOf(h.dv1) / 2;
      if (next && kernelSeconds(new Date(next.ms)) < t1 + gap + 600) break;
      burn(t1, [sg, 0, 0], h.dv1, 'vnb', e.body);
      tEnd = burn(t1 + gap, [sg, 0, 0], h.dv2, 'vnb', e.body)?.t1 ?? t1 + gap;
      flownDv += h.dv1 + h.dv2;
      moved = { from: moved?.from ?? now.aMean, dv: (moved?.dv ?? 0) + h.dv1 + h.dv2 };
    }
  } else if (dv > 0) {
    // (No steered burn found: retrograde from the periapsis, as before.)
    tEnd = /** @type {Burn} */ (burn(tb + (dv * 1000) / accel / 2, [-1, 0, 0], dv, 'vnb', e.body, accel)).t1; flownDv = dv;
  }
  // The orbit it leaves, from the last burn's end (on a side run).
  const orbit = flownDv > 0 ? shapeAt(tEnd + 1) : null;
  out.captures.push({ body: e.body, dv: flownDv, impulsive: Math.max(0, dv), steered: !!cap, pitchDeg: cap ? cap.pitch.map((/** @type {number} */ p) => p * 180 / Math.PI) : null, hohmann: moved, rc, ...(orbit ? { a: orbit.aMean, e: orbit.e } : {}), ...(turned ? { yawDeg: turned.yaw * 180 / Math.PI } : {}) });
  out.log.push(`capture at ${e.body}: ${(flownDv * 1000).toFixed(0)} m/s (impulsive ${(Math.max(0, dv) * 1000).toFixed(0)}), ${cap ? `steered from ${rp.toFixed(0)} km${accel > PLAN_ACCEL ? ` at ${accel.toFixed(0)} m/s^2` : ''} (pitch ${cap.pitch.map((/** @type {number} */ p) => (p * 180 / Math.PI).toFixed(1)).join(' then ')} deg)${turned ? `, yawed ${(turned.yaw * 180 / Math.PI).toFixed(2)} deg to the plan's plane (${(turned.from * 180 / Math.PI).toFixed(2)} to ${(turned.to * 180 / Math.PI).toFixed(3)} deg off)` : ''}${moved ? `, then Hohmann from a mean ${moved.from.toFixed(1)} km for ${(moved.dv * 1000).toFixed(1)} m/s` : ''}` : `retrograde from ${rp.toFixed(0)} km${accel > PLAN_ACCEL ? ` at ${accel.toFixed(0)} m/s^2` : ''}`}${orbit ? `; the orbit's mean a ${orbit.aMean.toFixed(1)} km (planned ${rc.toFixed(1)}), e ${orbit.e.toFixed(4)}` : ''}`);
  return undefined;
}

// A planned burn, as a vector (a craft's first burn, a burn node).
/** @param {FlightCraft} craft @param {Extract<PlanEvent, { kind: 'impulse' }>} e */
function impulse(craft, e) {
  const { burn, durOf } = craft;
  const d = norm(e.dvEqj);
  burn(craft.s.t + durOf(d) / 2, e.dvEqj, d);
}

/** @param {FlightCraft} craft @param {Extract<PlanEvent, { kind: 'impulse-rel' }>} e */
function impulseRel(craft, e) {
  const { burn, rel } = craft;
  // Leaving a small body (no gravity in the kernel): straight onto the
  // excess velocity.
  const { v } = rel(e.body, craft.s.t), d = sub(e.vinfEqj, v);
  burn(craft.s.t + (norm(d) * 1000) / PLAN_ACCEL / 2, d, norm(d));
}

// An aimed correction to the planned point.
/** @param {FlightCraft} craft @param {AimEvent} e */
function aim(craft, e) {
  const { bodyState, burn, cheapEnv, durOf, env, out, stayTurned, sys, without } = craft;
  if (kernelSeconds(new Date(e.arrive)) - craft.s.t < 3600) return;      // too late to aim: nodes ran into it
  const Tk = kernelSeconds(new Date(e.arrive));
  const future = out.burns.filter((b) => b.t1 > craft.s.t);
  // The last aim down a planet's well into an orbit about its moon: the
  // periapsis point made again from the way in as the craft now has it,
  // so the hyperbola's plane holds the way out. The planned point is
  // from the patched conics' way in; the kernel's differs by degrees
  // (10 at Europa), and the trims inside the moon's sphere, minutes
  // out, cannot turn the plane for less than the departure would pay
  // for it (169 m/s for 9 degrees). Here, two days out, it is cheap.
  // The way in is the craft's velocity about the moon at the arrival on
  // a side run without the moon's pull.
  let offsetEqj = e.offsetEqj;
  if (e.replane) {
    const res = stepCraft(without(e.body), { id: 0, version: 0, r: craft.s.r, v: craft.s.v, t: craft.s.t, tEnd: Tk, primary: null, burns: future.map((b) => ({ ...b })), maxSteps: 2e6, ...(env ? { env: cheapEnv } : {}) });
    const M = bodyState(e.body, Tk), vin = res.complete ? sub(res.v, M.v) : null, w = unit(e.replane.wayOutEqj);
    // The periapsis in the plane of the way in and ww; then ww turned
    // back by the stay's turn of the plane (stayTurned, flown from that
    // periapsis: ten degrees over six days at Europa, Jupiter's pull and
    // Europa's own field), and the periapsis again in its plane.
    const rp = e.replane.rp, peri = (/** @type {number[]} */ ww) => {
      const nn = vin && cross(vin, ww);
      if (!nn || !(norm(nn) > 1e-6 * norm(vin))) return null;
      const uin = unit(vin), uout = rotate(uin, unit(nn), turnAngle(rp, norm(vin), M.mu)), d = sub(uin, uout), b = add(uin, uout);
      return norm(d) > 1e-9 && norm(b) > 1e-9 ? { r: scale(unit(d), rp), v: scale(unit(b), Math.sqrt(dot(vin, vin) + 2 * M.mu / rp)) } : null;
    };
    let p = peri(w);
    if (p && e.replane.untilMs) { const w2 = stayTurned(e.body, p.r, p.v, rp, w, kernelSeconds(new Date(e.replane.untilMs)), Tk); p = peri(w2) ?? p; }
    if (p) offsetEqj = p.r;
  }
  const target = add(posAt(sys, e.body, Tk), offsetEqj);
  // A first guess: the two-body arc about the leg's central body.
  const C0 = e.central === 'sun' ? { r: [0, 0, 0], v: [0, 0, 0] } : bodyState(e.central, craft.s.t), CT = e.central === 'sun' ? [0, 0, 0] : posAt(sys, e.central, Tk);
  const muC = e.central === 'sun' ? sys.muSun : bodyInfo(e.central).mu;
  const arc = lambert(sub(craft.s.r, C0.r), sub(target, CT), Tk - craft.s.t, muC, true);
  const dv0 = arc ? sub(arc.v1, sub(craft.s.v, C0.v)) : null;
  let k = aimTo(e.without ? without(e.without) : sys, { r: craft.s.r, v: craft.s.v, t0: craft.s.t, T: Tk, target, burns: future, dv0, rounds: 8, damped: true, env, envJ: env && cheapEnv });
  // Far out at a planet (farTo): the planet's pull up to the next aim,
  // from side runs with it and without it after this aim, carried on in
  // a straight line to the arrival; aimed again for the next aim's point
  // less that. (Its pull from there on is the next aim's.)
  if (k && e.farTo) {
    const tm = kernelSeconds(new Date(e.farTo.ms)), v1 = add(craft.s.v, k.dv);
    /** @param {BodySet} S */
    const run = (S) => stepCraft(S, { id: 0, version: 0, r: craft.s.r, v: v1, t: craft.s.t, tEnd: tm, primary: null, burns: future, maxSteps: 2e6, ...(env ? { env: cheapEnv } : {}) });
    const a = run(sys), b = run(without(/** @type {string} */ (e.without)));
    if (a.complete && b.complete && ![a, b].some((x) => x.events.some((/** @type {KernelEvent} */ q) => q.type === 'impact'))) {
      const d = add(sub(a.r, b.r), scale(sub(a.v, b.v), Tk - tm));
      const k2 = aimTo(without(/** @type {string} */ (e.without)), { r: craft.s.r, v: craft.s.v, t0: craft.s.t, T: Tk, target: sub(add(posAt(sys, e.body, Tk), e.farTo.offsetEqj), d), burns: future, dv0: k.dv, rounds: 8, damped: true, env, envJ: env && cheapEnv });
      if (k2) k = k2;
    }
  }
  // Down a planet's well to its moon, the trial runs of an aim at the
  // moon fly the planet's pull, and a course straight at a moon inside
  // the planet's capture radius meets the planet first: at 6 km/s about
  // 700,000 km for Jupiter (Io's and Europa's orbits lie inside it), at
  // 3 km/s 700,000 km for Saturn (Mimas to Rhea) and 180,000 km for
  // Uranus (Miranda). When every run falls in, the aim finds no burn;
  // when the run with no burn clears it and every correction falls in,
  // it keeps no burn at all and comes no nearer. Either way the aim is then at
  // the planet's B-plane point for the planned way in instead, without
  // the planet, as at a planet; the next aim at the moon starts from a
  // course that clears the planet.
  const stuck = !k || (k.after > AIM_CONVERGED_KM && norm(k.dv) === 0);
  if (stuck && e.planetB && e.central === 'sun') {
    const B = e.planetB, TB = kernelSeconds(new Date(B.periMs)), P0 = bodyState(B.body, craft.s.t);
    /** @type {typeof k} */
    let kf = null;
    if (norm(sub(craft.s.r, P0.r)) < sphereOfInfluence(B.body)) {
      // Inside the planet's sphere the way in is already bent, and the
      // planet's pull is the guide: a two-body arc about it to the aim
      // point at the moon, either way round, flown with it.
      const PT = posAt(sys, B.body, Tk);
      for (const pro of [true, false]) {
        const arcP = lambert(sub(craft.s.r, P0.r), sub(target, PT), Tk - craft.s.t, B.mu, pro);
        kf = arcP && aimTo(e.without ? without(e.without) : sys, { r: craft.s.r, v: craft.s.v, t0: craft.s.t, T: Tk, target, burns: future, dv0: sub(arcP.v1, sub(craft.s.v, P0.v)), rounds: 8, damped: true, env, envJ: env && cheapEnv });
        if (kf) break;
      }
      if (kf) { k = kf; out.log.push(`aim at ${e.body}: the trial runs fell into ${bodyInfo(B.body).name}; from an arc about it instead`); }
    } else if (TB - craft.s.t > 3600) {
      // Further out, the planet's B-plane point for the planned way in,
      // without the planet, as at a planet (bentAim).
      const pt = add(posAt(sys, B.body, TB), bentAim(B.offsetEqj, B.vinEqj, B.rp, B.mu, B.periMs)(kernelMs(craft.s.t)));
      const arcP = lambert(craft.s.r, pt, TB - craft.s.t, sys.muSun, true);
      kf = aimTo(without(B.body), { r: craft.s.r, v: craft.s.v, t0: craft.s.t, T: TB, target: pt, burns: future, dv0: arcP ? sub(arcP.v1, craft.s.v) : null, rounds: 8, damped: true, env, envJ: env && cheapEnv });
      if (kf && kf.after < AIM_CONVERGED_KM) { k = kf; out.log.push(`aim at ${e.body}: the trial runs fell into ${bodyInfo(B.body).name}; at its B-plane instead`); }
    }
  }
  if (!k) { out.log.push(`aim at ${e.body} failed`); out.trouble.push(`the aim at ${bodyInfo(e.body).name} found no burn`); return; }
  if (k.after > AIM_CONVERGED_KM && e.last) out.trouble.push(`the aim at ${bodyInfo(e.body).name} came no nearer than ${k.after.toFixed(0)} km`);
  const dv = norm(k.dv);
  if (dv > 1e-7) burn(craft.s.t + durOf(dv) / 2, k.dv, dv);
  out.correctionsDv = (out.correctionsDv ?? 0) + dv;
  out.log.push(`aim at ${e.body}: ${(dv * 1000).toFixed(2)} m/s (miss ${k.miss.toFixed(0)} km, aimed ${k.after.toFixed(2)} km)`);
}

// Inside the target's sphere: the trims.
/** @param {FlightCraft} craft @param {Extract<PlanEvent, { kind: 'approach' }>} e */
function approach(craft, e) {
  const { burn, durOf, flyTo, out, peri, rel, stayTurned } = craft;
  // Twice: trim the periapsis radius, by a burn b along the aim (the
  // part of r across v), secant on b, two-body about the body; the
  // second halfway on to the periapsis, whose time is kept for the
  // capture (the body's pull brings it early, hours early at the Moon).
  // Into an orbit the craft will leave again, the burn also turns the
  // hyperbola's plane to hold the way out (wayOutEqj), so the parking
  // orbit does: Newton on the two components across v, for the
  // periapsis and the plane together.
  for (let pass = 0; pass < 2 && !out.impact; pass++) {
    const { r, v, B } = rel(e.body, craft.s.t);
    if (dot(r, v) > 0) break;                                   // past periapsis already
    const across = sub(r, scale(unit(v), dot(r, unit(v)))), bh = norm(across) > 0 ? unit(across) : unit(cross(v, Z));
    /** @param {number[]} dv */
    const rpOf = (dv) => {
      const vv = add(v, dv), h = norm(cross(r, vv)), en = dot(vv, vv) / 2 - B.mu / norm(r);
      return (h * h / B.mu) / (1 + Math.sqrt(Math.max(0, 1 + 2 * en * h * h / (B.mu * B.mu))));
    };
    let b0 = 0, b1 = 1e-4, f0 = rpOf([0, 0, 0]) - e.rp, f1 = rpOf(scale(bh, b1)) - e.rp;
    for (let i = 0; i < 30 && Math.abs(f1) > 0.1 && f1 !== f0; i++) { const b2 = b1 - f1 * (b1 - b0) / (f1 - f0); b0 = b1; f0 = f1; b1 = b2; f1 = rpOf(scale(bh, b1)) - e.rp; }
    let dv = Number.isFinite(b1) && Math.abs(b1) < 0.5 ? scale(bh, b1) : [0, 0, 0];
    let w = /** @type {number[] | null} */ (e.wayOutEqj ? unit(e.wayOutEqj) : null);
    if (w && pass === 0 && e.untilMs) w = stayTurned(e.body, r, v, e.rp, w, kernelSeconds(new Date(e.untilMs)));
    if (w) e.wayOutEqj = w;
    // Over a stay the plan prices the plane for (planeTurn: more than 30
    // days at a planet), the plane it prices: the kernel's way in is not
    // the patched conics', so the plane through it and the way out is
    // turned about the way out from the plan's (a year at Mars, 0.5
    // degrees steeper to the equator), and its node turns at another
    // rate (about 0.5 % faster, as cos i: 16 degrees over the year). The burn cannot
    // give the orbit the plan's plane itself: the plane holds the craft's
    // position, and the two planes meet only along the way out. It turns
    // the plane about the position instead (cheap far out, where the
    // velocity across it is small: about 1 m/s a degree at 340,000 km
    // over Mars), so that the node, turned at the orbit's own rate (the
    // plan's, times cos i / cos i0, eq. (4.52)) over the planned stay,
    // comes to the plan's on the planned day. Over a long stay the
    // inclination's share of the node grows (a year at Mars, 30 degrees
    // of node a degree), so an inclination within a few hundredths of a
    // degree of the plan's does it. At the Moon (planeHold), where the
    // plan flies the plane through the stay from its capture's, the plane
    // is turned about the position to the nearest to the plan's: the
    // plan's, less its part along the position. Otherwise (a short stay,
    // or a stay the plan does not price) the plane holds the way out.
    const pt = e.planeTurn, ph = e.planeHold;
    let cond = /** @type {((h: number[]) => number) | null} */ (null);
    if (ph) {
      const ru = unit(r), np = unit(sub(ph, scale(ru, dot(ph, ru)))), c = unit(cross(ru, np));
      cond = (/** @type {number[]} */ h) => dot(unit(h), c);
    } else if (pt && Math.abs(dot(unit(r), pt.pole)) < 0.98) {
      const nodeOf = (/** @type {number[]} */ n) => { const q = cross(pt.pole, n); return Math.atan2(dot(q, pt.f2), dot(q, pt.f1)); };
      const c0 = dot(pt.n0, pt.pole), node0 = nodeOf(pt.n0);
      cond = (/** @type {number[]} */ h) => {
        const n = unit(h);
        return wrapPi(nodeOf(n) - node0 + pt.rate * pt.stayS * (dot(n, pt.pole) / c0 - 1));
      };
    } else if (w && norm(cross(w, unit(v))) > 0.02) cond = (/** @type {number[]} */ h) => dot(unit(h), w);
    if (cond) {
      const e2 = unit(cross(v, bh));
      /** @param {number[]} x */
      const F = (x) => { const d = add(scale(bh, x[0]), scale(e2, x[1])), h = cross(r, add(v, d)); return [(rpOf(d) - e.rp) / e.rp, /** @type {(h: number[]) => number} */ (cond)(h)]; };
      let x = [dot(dv, bh), 0];
      for (let it = 0; it < 12; it++) {
        const f = F(x);
        if (Math.abs(f[0]) < 1e-6 && Math.abs(f[1]) < 1e-7) break;
        const hs = 1e-6, a = F([x[0] + hs, x[1]]), c = F([x[0], x[1] + hs]);
        const J = [[(a[0] - f[0]) / hs, (c[0] - f[0]) / hs], [(a[1] - f[1]) / hs, (c[1] - f[1]) / hs]], D = J[0][0] * J[1][1] - J[0][1] * J[1][0];
        if (!(Math.abs(D) > 0)) break;
        x = [x[0] - (J[1][1] * f[0] - J[0][1] * f[1]) / D, x[1] - (-J[1][0] * f[0] + J[0][0] * f[1]) / D];
      }
      // Taken only if it costs less extra than turning the plane by as
      // much in the circular orbit would (v_c times the angle, Curtis
      // eq. (6.20) for a small turn): Newton can land on a far root, the
      // plane the other way up.
      const f = F(x), d = add(scale(bh, x[0]), scale(e2, x[1]));
      const h0 = unit(cross(r, add(v, dv))), h1 = unit(cross(r, add(v, d))), turn = Math.acos(clampUnit(dot(h0, h1)));
      const cap = pt || ph ? Math.sqrt(B.mu / e.rp) * turn : Math.sqrt(B.mu / e.rp) * Math.abs(Math.asin(clampUnit(dot(h0, w ?? h0))));
      if (Math.abs(f[0]) < 1e-4 && Math.abs(f[1]) < 1e-5 && turn < Math.PI / 2 && norm(d) - norm(dv) < cap) dv = d;
    }
    const m = norm(dv);
    if (m > 1e-7) {
      burn(craft.s.t + durOf(m) / 2, dv, m);
      const nodeOff = (/** @type {number[]} */ q) => (cond && pt ? (cond(cross(r, q)) * 180 / Math.PI).toFixed(3) : '');
      out.log.push(`trim at ${e.body}: ${(m * 1000).toFixed(2)} m/s, periapsis ${rpOf([0, 0, 0]).toFixed(0)} to ${rpOf(dv).toFixed(0)} km${w ? `, the plane ${(Math.asin(clampUnit(dot(unit(cross(r, v)), w))) * 180 / Math.PI).toFixed(2)} to ${(Math.asin(clampUnit(dot(unit(cross(r, add(v, dv))), w))) * 180 / Math.PI).toFixed(2)} deg off the way out` : ''}${cond && pt ? `, the node on the planned day ${nodeOff(v)} to ${nodeOff(add(v, dv))} deg off the plan's` : ''}${ph ? `, the plane ${(Math.acos(clampUnit(dot(unit(cross(r, v)), ph))) * 180 / Math.PI).toFixed(3)} to ${(Math.acos(clampUnit(dot(unit(cross(r, add(v, dv))), ph))) * 180 / Math.PI).toFixed(3)} deg off the plan's` : ''}`);
    }
    const tp = craft.s.t + timeToPeriapsis(r, add(v, dv), B.mu);
    peri.set(e.body, tp);
    if (pass === 0) flyTo(craft.s.t + 0.5 * (tp - craft.s.t));
  }
}

// Matching a small body's velocity.
/** @param {FlightCraft} craft @param {CaptureEvent} e */
function rendezvous(craft, e) {
  const { burn, durOf, out, rel } = craft;
  const { v } = rel(e.body, craft.s.t);
  burn(craft.s.t + durOf(norm(v)) / 2, scale(v, -1), norm(v));
  out.log.push(`rendezvous with ${e.body}: ${(norm(v) * 1000).toFixed(0)} m/s`);
}

// Flies the craft through one event of the plan: true when the flight ends
// there (it hit something).
/** @param {FlightCraft} craft @param {PlanEvent} e */
export function flyEvent(craft, e) {
  const t = kernelSeconds(new Date(e.ms));
  if (e.kind === 'arrive') return;
  if (e.kind === 'point') return point(craft, e, t);
  if (e.kind === 'depart') return depart(craft, e, t);
  if (e.kind === 'phase') return phase(craft, e, t);
  if (e.kind === 'depart-ring' && e.to && e.arrMs) return departToMoon(craft, /** @type {DepartRingEvent & { to: string, arrMs: number }} */ (e), t);
  if (e.kind === 'depart-ring') return departRing(craft, e, t);
  if (e.kind === 'land') return land(craft, e, t);
  if (e.kind === 'liftoff') return liftoff(craft, e, t);
  if (e.kind === 'tangent') return tangent(craft, e, t);
  if (e.kind === 'capture') return capture(craft, e, t);
  craft.flyTo(t);
  if (craft.out.impact) return true;
  if (e.kind === 'impulse') return impulse(craft, e);
  if (e.kind === 'impulse-rel') return impulseRel(craft, e);
  if (e.kind === 'aim') return aim(craft, e);
  if (e.kind === 'approach') return approach(craft, e);
  if (e.kind === 'rendezvous') return rendezvous(craft, e);
}
