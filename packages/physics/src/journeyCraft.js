// @ts-check
// packages/physics/src/journeyCraft.js
//
// The craft as a journey's flight flies it (journeyFlight.js): its state,
// what it can do (fly on through the kernel to a time, burn, land and be
// held on the ground) and what it can look up on the way (a body's state,
// its own state about one, its orbit flown on a side run, the way out a
// departure wants), with the closest approach to each waypoint watched as
// it goes. One craft for one flight; each event of the plan uses it
// (journeyEvents.js). Heliocentric EQJ km, km/s, kernel seconds.

import { stepCraft, kernelSeconds, kernelMs } from './kernelHost.js';
import { eclToEqj } from './ephemeris.js';
import { bodyInfo, stateOf } from './journeyBodies.js';
import { rotate, moonExcess } from './transfers.js';
import { propagate, lambert } from './orbital.js';
import { solarSystemBodies, KERNEL_BODIES } from './bodies.js';
import { accelHeliocentric } from './nbody.js';
import { makeEnvironment } from './environment.js';
import { bodyAxesEqj } from './orientation.js';
import { MOON_IN_KERNEL } from './journeyPlan.js';
import { timeToPeriapsis } from './journeyOrbit.js';
import { dot, cross, norm, unit, add, sub, scale } from './vec.js';

/** @import { Burn, BodySet } from './kernelHost.js' */
/** @import { Plan, ArriveEvent, DepartEvent } from './journeyPlan.js' */
/** @typedef {{ r: number[], v: number[], t: number }} FlightState  the craft's state at kernel time t (s) */
/** @typedef {{ mass: number, area: number, cr: number, cd: number, earth?: { degree?: number }, moon?: { degree?: number } }} Env */
/** @typedef {{ dt: number, d: number[], m: number, T: number, rb: number, vb: number, aimedKm?: number, offMs?: number }} DepartBurn */
/** @typedef {{ body: string, t: number, speed?: number }} Impact */
/** @typedef {{ type: string, body: string, t: number }} KernelEvent  (an event the kernel stops a step on) */
/** @typedef {{ r: number[], v: number[] }} State */
/** @typedef {{ key: string, local: number[] }} Site */
/** @typedef {{ body: string, waypoint: number, t: number, local: number[], how: string, speed: number, lat: number, lon: number, until: number | null, entryKm?: number, dv?: number, ascentDv?: number }} Landing */
/** @typedef {{ body: string, dv: number, impulsive: number, steered: boolean, pitchDeg: number[] | null, hohmann: { from: number, dv: number } | null, rc: number, a?: number, e?: number }} Capture */
/** @typedef {{ waypoint: number, body: string, closest: number, plannedRp: number, missKm: number, at: number, central: boolean, landed: boolean }} Arrival */
/** @typedef {ArriveEvent & { t0: number, t1: number, step: number, best: number, at: number, pointMiss?: number }} Watch */
/** @typedef {{ burns: Burn[], path: { t: number, r: number[] }[], arrivals: Arrival[], log: string[], impact: Impact | null, correctionsDv: number, landings: Landing[], captures: Capture[], model: 'full' | 'bare', trouble: string[], gaveUp?: boolean }} Flight */

const DAY = 86400;
// The thrust of a planned burn (m/s^2): short enough to be near impulsive
// (3 km/s in 2.5 minutes), long enough for the kernel to step through.
export const PLAN_ACCEL = 20;
// The fields' degree for the Moon in the trial runs that look ahead.
const TRIAL_MOON_DEGREE = 10;

// A body's position at kernel time t: the kernel's own (a planet's moon
// wherever its system is split or folded), or for a body the kernel lacks
// (a small body) from its elements.
/** @param {BodySet} sys @param {string} key @param {number} t */
export const posAt = (sys, key, t) => (sys.bodiesAt(t).find((/** @type {{ key: string }} */ b) => b.key === key) ?? (MOON_IN_KERNEL.has(key) ? sys.bodyAt?.(key, t) : null))?.r.slice() ?? eclToEqj(stateOf(key, kernelMs(t)).r);

// The kernel's bodies without one: a planet or the Moon left out of the
// list, a planet's major moon left out of its split system (bodies.js omit).
/** @type {Map<string, BodySet>} */
const WITHOUT = new Map();
/** @param {BodySet} sys @param {string} key */
function withoutBody(sys, key) {
  const id = `${sys.epochMs}:${key}`;
  if (!WITHOUT.has(id)) WITHOUT.set(id, MOON_IN_KERNEL.has(key)
    ? solarSystemBodies({ epochMs: sys.epochMs, omit: /** @type {never[]} */ ([key]) })
    : solarSystemBodies({ epochMs: sys.epochMs, keys: KERNEL_BODIES.filter((b) => b !== key) }));
  return /** @type {BodySet} */ (WITHOUT.get(id));
}

// A flight with nothing flown yet: in the full model with env, else bare.
/** @param {Env | null} env @returns {Flight} */
export function newFlight(env) {
  return { burns: [], path: [], arrivals: [], log: [], impact: null, correctionsDv: 0, landings: [], captures: [], model: env ? 'full' : 'bare', trouble: [] };
}

// The craft for flying plan (it has a start) through the kernel: sys, the
// kernel's bodies; samples, the path's points over the flight; env, the
// environment it is flown in (null: bare); deadlineMs, the wall time it is
// given. Its state (s, held, landingOn, touch) is read and set through the
// object returned; the rest are its tools and records.
/** @param {BodySet} sys @param {Plan} plan @param {{ samples: number, env: Env | null, deadlineMs: number }} options */
export function makeFlight(sys, plan, { samples, env, deadlineMs }) {
  const wallEnd = Date.now() + deadlineMs;
  const start = /** @type {NonNullable<Plan['start']>} */ (plan.start);
  /** @param {string} key */
  const without = (key) => withoutBody(sys, key);
  // The same craft with the fields to degree 10, for looking ahead (a
  // departure's wait for its plane, a stay's turn of the plane).
  const searchEnv = env && { ...env, earth: { ...env.earth, degree: Math.min(env.earth?.degree ?? 20, 10) }, moon: { ...env.moon, degree: Math.min(env.moon?.degree ?? 50, TRIAL_MOON_DEGREE) } };
  // The same craft with the fields to degree 4, for an aim's sensitivities.
  const cheapEnv = env && { ...env, earth: { ...env.earth, degree: Math.min(env.earth?.degree ?? 20, 4) }, moon: { ...env.moon, degree: Math.min(env.moon?.degree ?? 50, 4) } };
  const out = newFlight(env);
  // A body in the kernel's list now, or a planet's moon while its system is
  // folded (bodies.js bodyAt: the moon at its place with its own GM).
  /** @param {string} key @param {number} t */
  const body = (key, t) => sys.bodiesAt(t).find((/** @type {{ key: string }} */ b) => b.key === key) ?? (MOON_IN_KERNEL.has(key) ? sys.bodyAt?.(key, t) : undefined);
  let s = { r: [...start.r], v: [...start.v], t: kernelSeconds(new Date(start.ms)) };
  const t0 = s.t, tEnd = kernelSeconds(new Date(plan.events.length ? plan.events[plan.events.length - 1].ms : start.ms)) + DAY;
  const every = (tEnd - t0) / samples;
  out.path.push({ t: s.t, r: [...s.r] });
  // Closest approaches: each waypoint watched over a window about its
  // planned time, in fine steps, while the craft flies through it.
  /** @type {Watch[]} */
  const watches = plan.events.filter((e) => e.kind === 'arrive').map((e) => {
    const T = kernelSeconds(new Date(e.ms)), w = e.windowMs / 1000;
    return { ...e, t0: T - w, t1: T + w, step: (2 * w) / 240, best: Infinity, at: NaN };
  });
  // Between samples, the osculating conic about the body gives the
  // periapsis itself when it falls before the watch ends.
  const look = () => {
    for (const w of watches) {
      if (s.t < w.t0 - 1e-6 || s.t > w.t1 + 1e-6) continue;
      const d = norm(sub(s.r, posAt(sys, w.body, s.t)));
      if (d < w.best) { w.best = d; w.at = s.t; }
      const B = body(w.body, s.t);
      if (!B || w.central) continue;
      const x = rel(w.body, s.t), tp = timeToPeriapsis(x.r, x.v, B.mu);
      if (tp > 0 && tp <= w.step && s.t + tp <= w.t1 + 1) {
        const p = propagate(x.r, x.v, tp, B.mu);
        if (p && norm(p.r) < w.best) { w.best = norm(p.r); w.at = s.t + tp; }
      }
    }
  };
  // On the ground (held: { key, local }), the craft turns with the body:
  // its path follows the site. landingOn: the body a descent is coming down
  // to, where an impact is the touchdown (touch: the state there).
  let held = /** @type {Site | null} */ (null), landingOn = /** @type {string | null} */ (null), touch = /** @type {FlightState | null} */ (null);
  // Fly to time t, recording the path; stops at an impact. chunk: the
  // longest stretch handed to the kernel at once.
  /** @param {number} t @param {number} [chunk] */
  const flyTo = (t, chunk = every) => {
    while (held && s.t < t - 1e-6) {
      const tn = Math.min(t, s.t + every), x = siteAt(held, tn);
      s = { r: x.r, v: x.v, t: tn };
      out.path.push({ t: s.t, r: [...s.r] });
    }
    while (s.t < t - 1e-6 && !out.impact && !touch && !out.gaveUp) {
      if (Date.now() > wallEnd) { out.gaveUp = true; out.trouble.push(`the flight took longer than ${Math.round(deadlineMs / 1000)} s to work out`); out.log.push('given up: past the time allowed'); break; }
      let tn = Math.min(t, s.t + chunk);
      for (const w of watches) if (tn > w.t0 && s.t < w.t1) tn = Math.min(tn, Math.max(s.t + w.step, Math.min(w.t0, tn)), s.t + w.step);
      const res = stepCraft(sys, { id: 0, version: 0, r: s.r, v: s.v, t: s.t, tEnd: tn, primary: null, burns: out.burns, maxSteps: 2e6, ...(env ? { env } : {}) });
      const hit = res.events.find((/** @type {KernelEvent} */ e) => e.type === 'impact');
      s = { r: res.r, v: res.v, t: res.t };
      if (chunk >= every || s.t - out.path[out.path.length - 1].t >= every || s.t >= t - 1e-6) out.path.push({ t: s.t, r: [...s.r] });
      look();
      // The kernel's impact is where its step crossed the surface (impact.js).
      if (hit && hit.body === landingOn) { touch = s; if (out.path[out.path.length - 1].t !== s.t) out.path.push({ t: s.t, r: [...s.r] }); break; }
      if (hit) { out.impact = { body: hit.body, t: hit.t }; break; }
      if (!res.complete) { out.log.push(`kernel stopped short at ${s.t}`); out.trouble.push('the kernel stopped short'); break; }
    }
  };
  /** @param {number} t @param {number[]} dir @param {number} dvKmS @param {string | null} [frame] @param {string | null} [about] @param {number} [accel] @returns {Burn | undefined} */
  const burn = (t, dir, dvKmS, frame = null, about = null, accel = PLAN_ACCEL) => {
    const dur = (dvKmS * 1000) / accel;
    if (!(dur > 0)) return;
    // Centred on t: a finite burn loses least about its aim point.
    const b = { t0: t - dur / 2, t1: t + dur / 2, dir: frame ? dir : unit(dir), F: accel, m0: 1, mdot: 0, scripted: true, ...(frame ? { frame, about: /** @type {string} */ (about) } : {}) };
    out.burns.push(b);
    return b;
  };
  /** @param {string} key @param {number} t */
  const bodyState = (key, t) => {
    const B = body(key, t);
    if (B) { const v = [0, 0, 0]; B.eph.velocity(t, v); return { r: B.r.slice(), v, mu: B.mu }; }
    const x = stateOf(key, kernelMs(t));
    return { r: eclToEqj(x.r), v: eclToEqj(x.v), mu: 0 };
  };
  /** @param {string} key @param {number} t */
  const rel = (key, t) => { const B = bodyState(key, t); return { r: sub(s.r, B.r), v: sub(s.v, B.v), B }; };
  /** @param {number} dv */
  const durOf = (dv) => (dv * 1000) / PLAN_ACCEL;
  const peri = new Map();
  // A body's axes at kernel time t (orientation.js); fixed axes for a body
  // with no rotation model (a small body).
  /** @param {string} key @param {number} t */
  const axesOf = (key, t) => { try { return bodyAxesEqj(key, new Date(kernelMs(t))); } catch { return [[1, 0, 0], [0, 1, 0], [0, 0, 1]]; } };
  // A site's state at t: its body's, plus the body-fixed point turned
  // into space (and its velocity from the turn over a second).
  /** @param {Site} S @param {number} t */
  function siteAt(S, t) {
    /** @param {number} tt */
    const at = (tt) => { const [X, Y, W] = axesOf(S.key, tt); return [0, 1, 2].map((i) => X[i] * S.local[0] + Y[i] * S.local[1] + W[i] * S.local[2]); };
    const B = bodyState(S.key, t), d0 = at(t), d1 = at(t + 1);
    return { r: add(B.r, d0), v: add(B.v, sub(d1, d0)) };
  }
  // The surface beneath relative position d (km): the mean sphere, or the
  // Earth's ellipsoid about its pole, as the kernel's impacts take them.
  /** @param {string} key @param {number[]} d @param {number} t */
  const surfaceUnder = (key, d, t) => {
    const b = body(key, t), u = unit(d);
    if (b?.surface && b.pole) { const z = dot(u, b.pole); return scale(u, 1 / Math.sqrt((1 - z * z) / b.surface.a ** 2 + z * z / b.surface.c ** 2)); }
    return scale(u, b?.radius ?? bodyInfo(key).radius);
  };
  // Down: the craft held at the point beneath it, the watch on the body
  // ended (it measured the way in), the landing recorded.
  /** @param {string} key @param {number} waypoint @param {string} how @param {{ entryKm?: number, dv?: number }} [extra] */
  const setDown = (key, waypoint, how, extra = {}) => {
    const B = bodyState(key, s.t), [X, Y, W] = axesOf(key, s.t), d = surfaceUnder(key, sub(s.r, B.r), s.t);
    const ground = siteAt({ key, local: [dot(X, d), dot(Y, d), dot(W, d)] }, s.t), speed = norm(sub(s.v, ground.v));
    held = { key, local: [dot(X, d), dot(Y, d), dot(W, d)] };
    for (const w of watches) if (w.body === key && w.t0 <= s.t && w.t1 >= s.t) w.t1 = s.t;
    const x = siteAt(held, s.t);
    s = { r: x.r, v: x.v, t: s.t };
    out.path.push({ t: s.t, r: [...s.r] });
    const lat = Math.asin(held.local[2] / norm(held.local)) * 180 / Math.PI, lon = Math.atan2(held.local[1], held.local[0]) * 180 / Math.PI;
    out.landings.push({ body: key, waypoint, t: s.t, local: [...held.local], how, speed, lat, lon, until: null, ...extra });
    return speed;
  };
  // The excess velocity a departure leaves on at time tt, about the body
  // left: as planned, or re-solved to the leg's arrival when it has waited
  // (Lambert about the leg's central body from where the leg's end body is
  // then); leaving a moon via its planet, the planet's excess turned into
  // the moon's: the speed about the planet at the moon whose asymptote is
  // the planned one, less the moon's own.
  /** @param {DepartEvent} e @param {number} tt @param {boolean} [planet] */
  const departWant = (e, tt, planet = false) => {
    let want = e.vinfEqj;
    if (e.reaim && Math.abs(tt - kernelSeconds(new Date(e.ms))) >= 3600) {
      const T = kernelSeconds(new Date(e.reaim.arrMs));
      const C = e.reaim.central === 'sun' ? { r: [0, 0, 0], v: [0, 0, 0] } : bodyState(e.reaim.central, tt), CT = e.reaim.central === 'sun' ? [0, 0, 0] : posAt(sys, e.reaim.central, T);
      const P0 = bodyState(e.reaim.from ?? e.body, tt), to = e.reaim.toEqj ?? sub(posAt(sys, /** @type {string} */ (e.reaim.to), T), CT);
      const muC = e.reaim.central === 'sun' ? sys.muSun : bodyInfo(e.reaim.central).mu;
      const arc = lambert(sub(P0.r, C.r), to, T - tt, muC, true);
      if (arc) want = sub(arc.v1, sub(P0.v, C.v));
    }
    if (!e.via || planet) return want;
    // Of the two hyperbolas through the moon's place that leave on that
    // asymptote (transfers.js moonExcess, as the plan prices it), the
    // cheaper, a swing-by near the planet charged its margin.
    const M = bodyState(e.body, tt), Pp = bodyState(e.via, tt);
    const rm = sub(M.r, Pp.r), x = moonExcess({ rm, vm: sub(M.v, Pp.v), vinf: want, mu: Pp.mu, rPlanet: bodyInfo(e.via).radius });
    return x ? x.vinf : want;
  };

  // The pull towards a body's centre on the craft now (km/s^2), in the
  // flight's model: the kernel's point masses and zonal terms and the
  // environment, less the body's own acceleration (its ephemeris velocity
  // differenced over a second).
  const envFn = env ? makeEnvironment(sys, env) : null;
  /** @param {string} key */
  function localGravity(key) {
    const a = accelHeliocentric(s.r, sys.bodiesAt(s.t), sys.muSun);
    if (envFn) envFn(s.t, s.r, s.v, a, s.t);
    const B = body(key, s.t), v0 = [0, 0, 0], v1 = [0, 0, 0];
    B.eph.velocity(s.t - 0.5, v0); B.eph.velocity(s.t + 0.5, v1);
    return -dot(sub(a, sub(v1, v0)), unit(sub(s.r, B.r)));
  }

  // The orbit the craft is in about a body, over one revolution on a side
  // run from st (fields to degree 10): its radius, as e = (r_max - r_min) /
  // (r_max + r_min), and its mean semi-major axis, the two-body osculating
  // one averaged round the turn (aMean; a0 is the osculating one at st).
  // Not the osculating elements alone: the body's J2 swings those within
  // each turn (about 2 km in a at 400 km over Mars, as cos 2u from the node),
  // round the same orbit, and the node's rate goes with the mean (-7/2 a
  // power of it: 2 km is 0.2 %, 13 degrees over a year at Mars).
  /** @param {string} key @param {FlightState} [st] */
  function orbitShape(key, st = s) {
    const B0 = bodyState(key, st.t), r0 = sub(st.r, B0.r), v0 = sub(st.v, B0.v);
    /** @param {number[]} r @param {number[]} v @param {number} mu */
    const aOf = (r, v, mu) => 1 / (2 / norm(r) - dot(v, v) / mu);
    const a0 = aOf(r0, v0, B0.mu);
    if (!(a0 > 0)) return null;
    const T = 2 * Math.PI * Math.sqrt(a0 ** 3 / B0.mu), n = 180;
    let x = st, lo = Infinity, hi = 0, sum = 0;
    for (let i = 1; i <= n; i++) {
      const res = stepCraft(sys, { id: 0, version: 0, r: x.r, v: x.v, t: x.t, tEnd: st.t + (T * i) / n, primary: null, burns: out.burns, maxSteps: 2e5, ...(env ? { env: searchEnv } : {}) });
      if (!res.complete || res.events.some((/** @type {KernelEvent} */ q) => q.type === 'impact')) return null;
      x = { r: res.r, v: res.v, t: res.t };
      const Bx = bodyState(key, x.t), d = sub(x.r, Bx.r);
      lo = Math.min(lo, norm(d)); hi = Math.max(hi, norm(d));
      sum += aOf(d, sub(x.v, Bx.v), Bx.mu);
    }
    return { a: (hi + lo) / 2, e: (hi - lo) / (hi + lo), rMin: lo, rMax: hi, aMean: sum / n, a0 };
  }

  // The way out as it must be at the capture for the parking orbit's plane
  // to hold it when the stay ends: a long stay turns the plane (the body's
  // J2 regresses the node, and the planet's pull and, in the full model,
  // the field's mascons move it too), so a trial circular orbit at the
  // planned periapsis is flown through the stay in the kernel, and the way
  // out turned back by the rotation that took its plane from the one to the
  // other. Twice, as that rotation depends a little on the plane.
  // (tAt: r, v are the periapsis state at that time, not the craft's now.)
  /** @param {string} key @param {number[]} r @param {number[]} v @param {number} rp @param {number[]} w @param {number} tUntil @param {number | null} [tAt] */
  function stayTurned(key, r, v, rp, w, tUntil, tAt = null) {
    const mu = bodyState(key, s.t).mu, hN = unit(cross(r, v));
    const tp = tAt === null ? Math.max(0, timeToPeriapsis(r, v, mu)) : 0, x = tAt === null ? propagate(r, v, tp, mu) : { r, v }, t0 = tAt ?? s.t + tp;
    // (Over a stay of more than a month the plane goes round many times,
    // and the departure's wait for it does better.)
    if (!x || !(tUntil > t0 + 3600) || tUntil - t0 > 30 * DAY) return w;
    let ww = w, best = null;
    // (In the full model, the trials take the Moon's field to degree 10:
    // its low harmonics move the plane, and a week at degree 50 is seconds.)
    const trialEnv = searchEnv;
    for (let it = 0; it < 3; it++) {
      // The plane holding the way in and ww, turned the way the craft goes
      // round; the circular orbit at rp beneath the periapsis.
      const nn = unit(cross(v, ww)), N = dot(nn, hN) >= 0 ? nn : scale(nn, -1);
      const p = scale(unit(sub(x.r, scale(N, dot(x.r, N)))), rp), vc = scale(unit(cross(N, p)), Math.sqrt(mu / rp));
      const B0 = bodyState(key, t0);
      const res = stepCraft(sys, { id: 0, version: 0, r: add(B0.r, p), v: add(B0.v, vc), t: t0, tEnd: tUntil, primary: null, burns: [], maxSteps: 2e6, ...(trialEnv ? { env: trialEnv } : {}) });
      if (!res.complete || res.events.some((/** @type {KernelEvent} */ q) => q.type === 'impact')) break;
      const B1 = bodyState(key, res.t), n1 = unit(cross(sub(res.r, B1.r), sub(res.v, B1.v)));
      // How far off the way out its plane ends, and the next try.
      const off = Math.abs(dot(n1, unit(w)));
      if (!best || off < best.off) best = { off, ww };
      if (off < 1e-4) break;
      const k = cross(N, n1), ang = Math.asin(Math.min(1, norm(k)));
      ww = ang > 1e-9 ? rotate(w, unit(k), -ang) : w;
    }
    return best ? best.ww : w;
  }
  return {
    sys, plan, env, searchEnv, cheapEnv, out, watches, peri, tEnd,
    get s() { return s; }, set s(x) { s = x; },
    get held() { return held; }, set held(x) { held = x; },
    get landingOn() { return landingOn; }, set landingOn(x) { landingOn = x; },
    get touch() { return touch; }, set touch(x) { touch = x; },
    without, body, flyTo, burn, bodyState, rel, durOf, axesOf, siteAt, setDown, departWant, localGravity, orbitShape, stayTurned,
  };
}
/** @typedef {ReturnType<typeof makeFlight>} FlightCraft */
