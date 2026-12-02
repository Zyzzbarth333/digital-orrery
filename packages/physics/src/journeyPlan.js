// @ts-check
// packages/physics/src/journeyPlan.js
//
// A solved journey (journey.js) turned into the kernel's schedule
// (journeyFlight.js flies it): where the craft starts, and each event in
// time order: the departures, the aimed corrections and the trims inside a
// target's sphere, the arrivals watched, the captures, landings and
// liftoffs. Heliocentric J2000 equatorial (EQJ) km, km/s; dates in Unix
// ms. The events:
//     depart    from a circular orbit: a prograde burn centred where the
//               departure hyperbola's periapsis is (waiting for the craft to
//               come round to it), its size from the patched conics
//     aim       a correction worked out from the craft's own state by
//               kernelHost.aimTo, to the planned periapsis point at the next
//               waypoint (twice a leg: soon after leaving and near the end)
//     capture   from periapsis, a burn steered in two halves into a circular
//               orbit (landing.js planCapture), then a Hohmann transfer on
//               its mean radius to the planned one (a rendezvous, for a
//               small body: the kernel has no gravity of its own for it)
//     tangent   an orbit change's prograde or retrograde burn
//     land      down to the surface: on an airless body a descent orbit, a
//               braking burn and a last fall and stop (landing.js), flown;
//               through an atmosphere the drag-free path to its perigee,
//               then set down beneath it (the entry itself is not flown)
//     liftoff   from the surface after the stay: a tilted rise, a gravity
//               turn and a circularising burn into the low orbit the next
//               departure leaves from

import { eclToEqj, helioStateEqj } from './ephemeris.js';
import { departureHyperbola } from './launch.js';
import { bodyInfo, sphereOfInfluence, stateOf } from './journeyBodies.js';
import { turnAngle, rotate, aimingRadius } from './transfers.js';
import { propagate } from './orbital.js';
import { MAJOR_MOONS_OF } from './moons.js';
import { perpBasis } from './parkingPlane.js';
import { timeToPeriapsis } from './journeyOrbit.js';
import { dot, cross, norm, unit, add, sub, scale } from './vec.js';

/** @import { V3, Vec } from './vec.js' */
/** @typedef {ReturnType<typeof import('./journey.js').solveJourney>} Solution */
/** @typedef {{ body: string, offsetEqj: number[], arrive: number, without: string | null, central?: string }} AimTarget */
/** @typedef {{ central: string, from: string, to?: string, toEqj?: number[], arrMs: number }} Reaim */
/** @typedef {{ n0: number[], pole: number[], f1: number[], f2: number[], rate: number, stayS: number }} PlaneTurn */
/** @typedef {{ wayOut?: number[], untilMs?: number, planeHold?: number[], planeTurn?: PlaneTurn }} OffsetInfo */
/** @typedef {{ kind: 'depart', ms: number, body: string, vinfEqj: number[], rp: number, via: string | null, waitDays?: number, reaim: Reaim | null, aimPlanet?: number, aimAt?: AimTarget }} DepartEvent */
/** @typedef {{ kind: 'depart-ring', ms: number, body: string, dv: number, dirEqj: number[], to?: string, arrMs?: number }} DepartRingEvent */
/** @typedef {{ body: string, offsetEqj: number[], vinEqj: number[], rp: number, mu: number, periMs: number }} PlanetB  a planet's B-plane point for a moon's way in (planetBPlane) */
/** @typedef {{ kind: 'aim', ms: number, body: string, offsetEqj: number[], arrive: number, without: string | null, central: string, farTo?: { ms: number, offsetEqj: number[] }, planetB?: PlanetB, last?: boolean, replane?: { rp: number, wayOutEqj: number[], untilMs?: number } }} AimEvent */
/** @typedef {{ kind: 'arrive', ms: number, body: string, waypoint: number, plannedRp: number, central: boolean, windowMs: number, onToMs?: number }} ArriveEvent */
/**
 * The kernel's schedule, one kind of event each (the flight reads its kind).
 * @typedef {{ kind: 'impulse', ms: number, dvEqj: number[], node?: boolean, body?: undefined }
 *   | { kind: 'liftoff', ms: number, body: string, rOrbit: number, waypoint: number }
 *   | { kind: 'tangent', ms: number, body: string, dv: number, waypoint?: number }
 *   | { kind: 'land', ms: number, body: string, waypoint: number, mode: string }
 *   | DepartEvent
 *   | DepartRingEvent
 *   | { kind: 'impulse-rel', ms: number, body: string, vinfEqj: number[] }
 *   | { kind: 'phase', ms: number, body: string, parked: { t0: number, rc: number, orbit: any }, untilMs: number }
 *   | AimEvent
 *   | { kind: 'approach', ms: number, body: string, rp: number, wayOutEqj?: number[], untilMs?: number, planeTurn?: PlaneTurn, planeHold?: number[] }
 *   | ArriveEvent
 *   | { kind: 'point', ms: number, waypoint: number, offsetEqj: number[], body: string }
 *   | { kind: 'capture' | 'rendezvous', ms: number, body: string, rp: number, parked?: { t0: number, rc: number, orbit: any } }} PlanEvent
 */
/** @typedef {{ start: { r: number[], v: number[], ms: number } | null, events: PlanEvent[], unsupported: string[] }} Plan */

const DAY = 86400;
const Z = [0, 0, 1];
// The bodies the kernel pulls with: the planets, the Moon and the planets'
// major moons (bodies.js splits a planet's system near it), so each of
// these is reached by aims without its pull, approach trims and a capture,
// and left by a burn onto its own excess velocity.
const PLANET_MOONS = ['mars', 'jupiter', 'saturn', 'uranus', 'neptune'].flatMap((p) => /** @type {Record<string, string[]>} */ (MAJOR_MOONS_OF)[p] ?? []);
export const KERNEL = new Set(['mercury', 'venus', 'earth', 'moon', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', ...PLANET_MOONS]);
export const MOON_IN_KERNEL = new Set(PLANET_MOONS);
// The aims on the way down a planet's well to its moon, at these multiples
// of the planet's sphere-crossing time before the arrival.
const VIA_PLANET_AIMS = [3, 0.5, 0.1, 0.02];

/** @param {string} key @param {number} ms */
const state = (key, ms) => helioStateEqj(key, new Date(ms));
/** @param {Vec} u @returns {V3} */
const perpEcliptic = (u) => { const n = sub(Z, scale(u, dot(Z, u))); return norm(n) > 1e-9 ? unit(n) : [1, 0, 0]; };

// The planned periapsis at a waypoint, relative to its body (ecliptic km):
// for a flyby, along u_in - u_out (the hyperbola from the inbound to the
// outbound excess velocity); for a capture, the hyperbola whose plane holds
// the next departure's excess velocity too, so the parking orbit it leaves
// from already contains it.
/** @param {Solution} sol @param {number} k @param {OffsetInfo} [info] @returns {number[]} */
function periapsisOffset(sol, k, info = {}) {
  const Q = sol.stops[k + 1], inLeg = sol.legs[k], outLeg = sol.legs[k + 1];
  if (inLeg.ringArr) return inLeg.ringArr;
  // (Reaching a moon via its planet, the excess velocity about the moon,
  // journeyLeg.js moonArr, not the planet's.)
  const B = bodyInfo(Q.body), vin = inLeg.moonArr?.vinf ?? inLeg.vinfArr;
  if (!vin) return [0, 0, 0];
  const uin = unit(vin), fb = sol.flybys[k];
  const rp = fb ? fb.rp : B.radius + (Q.altKm ?? 300);
  if (B.mu < 1) return scale(unit(cross(uin, Z)), rp);           // a small body: no turn to speak of
  let uout;
  // The way out about this body: leaving a moon via its planet, the excess
  // velocity about the moon (journeyLeg.js moonDep), not the planet's. (The
  // stay turns the plane: the trims at the approach allow for it.)
  const wayOut = outLeg?.ok ? (outLeg.moonDep?.vinf ?? outLeg.vinfDep) : null;
  if (wayOut && !fb && Q.kind === 'orbit') { info.wayOut = wayOut; info.untilMs = outLeg.depMs; }
  // A stay the plan prices the plane over (journeyPlane.js planeAt: more than
  // 30 days at a planet): the plane it prices from, the pole and the node's
  // rate, for which the trims aim the node on the planned day.
  const pl = outLeg?.plane;
  // At the Moon the plan flies the plane through the stay (lunarPlane.js)
  // from its capture's plane, so the trims put the capture in that plane.
  if (info.wayOut && pl?.priced && !pl.aimed && pl.normal && pl.model === 'moon') info.planeHold = unit(eclToEqj(pl.normal));
  else if (info.wayOut && pl?.priced && !pl.aimed && pl.normal && Math.abs(dot(unit(pl.normal), unit(pl.pole))) < 0.98) {
    const pole = unit(eclToEqj(pl.pole)), [f1, f2] = perpBasis(pole);
    info.planeTurn = { n0: unit(eclToEqj(pl.normal)), pole, f1, f2, rate: pl.rate, stayS: (outLeg.depMs - pl.arrMs) / 1000 };
  }
  if (fb && wayOut) uout = unit(wayOut);
  else {
    let n = wayOut ? cross(vin, wayOut) : null;
    n = n && norm(n) > 1e-9 * norm(vin) * norm(wayOut) ? unit(n) : perpEcliptic(uin);
    uout = rotate(uin, n, turnAngle(rp, norm(vin), B.mu));
  }
  const d = sub(uin, uout);
  return scale(norm(d) > 1e-9 ? unit(d) : unit(cross(uin, Z)), rp);
}

// A planet's aim point for an aim flown at time ms without the planet's
// gravity (relative to the planet at the arrival, ecliptic km): where the
// planned hyperbola's state at ms would go by the arrival in a straight
// line, the planet's pull switched off. Far out it is the B-plane point
// (aimOff, across the asymptote at the aiming radius), but the craft is on
// the hyperbola long before its sphere: bent a little, and faster than the
// excess speed by about mu / (r v_inf) at r, so its straight line runs
// ahead of the asymptote's by about (mu / v_inf^2) ln(r1 / r2) between
// distances r1 and r2. Aimed at the B-plane point, an aim cancels the speed
// the planet gave the craft since the last, the next aim gives it back,
// and the craft reaches the periapsis early (an hour at Venus). The
// hyperbola is the incoming one through the B-plane point with the planned
// periapsis radius, at its periapsis at arrMs (Curtis eqs. (8.71), (8.75)).
/** @param {number[]} aimOff @param {number[]} vin @param {number} rp @param {number} mu @param {number} arrMs @returns {(ms: number) => number[]} */
export function bentAim(aimOff, vin, rp, mu, arrMs) {
  const u = unit(vin), b = unit(aimOff), vinf = norm(vin);
  const half = turnAngle(rp, vinf, mu) / 2, c = Math.cos(half), s = Math.sin(half);
  const r0 = scale(add(scale(b, c), scale(u, s)), rp);
  const v0 = scale(sub(scale(u, c), scale(b, s)), Math.sqrt(vinf * vinf + 2 * mu / rp));
  return (ms) => {
    const dt = (arrMs - ms) / 1000;
    if (!(dt > 0)) return aimOff;
    const h = propagate(r0, v0, -dt, mu);
    if (!h) return aimOff;   // the solve failed: aim as for no bend
    return add(h.r, scale(h.v, dt));
  };
}

// Reaching a moon via its planet, the planet's B-plane point for the
// planned way in: the hyperbola about the planet that comes in along the
// leg's excess velocity v and passes the moon's place rm at vAbout
// (journeyLeg.js moonArr). Its angular momentum is h = rm x vAbout = B x v,
// with B perpendicular to v, so B = (v x h) / v^2. With it the hyperbola's
// periapsis rp and when the craft is there (periMs), for bentAim. EQJ.
// The fallback aim when an aim at the moon finds no burn.
/** @param {{ arrMs: number, vinfArr: number[], moonArr: { rm: number[], vAbout: number[], rp: number } }} leg @param {string} planet @returns {PlanetB} */
function planetBPlane(leg, planet) {
  const v = leg.vinfArr, M = leg.moonArr, h = cross(M.rm, M.vAbout), mu = bodyInfo(planet).mu;
  return { body: planet, offsetEqj: eclToEqj(scale(cross(v, h), 1 / dot(v, v))), vinEqj: eclToEqj(v), rp: M.rp, mu, periMs: leg.arrMs + 1000 * timeToPeriapsis(M.rm, M.vAbout, mu) };
}

// The kernel's schedule for a solved journey. Returns { start: { r, v, ms },
// events: [...] sorted by time, unsupported: [reasons] }.
/** @param {Solution} sol @returns {Plan} */
export function planFlight(sol) {
  const events = /** @type {PlanEvent[]} */ ([]), unsupported = /** @type {string[]} */ ([]);
  const S = sol.stops, L0 = sol.legs[0];
  if (!sol.ok) return { start: null, events, unsupported: ['the journey has a leg with no solution'] };
  // Where the craft starts.
  /** @type {{ r: number[], v: number[], ms: number }} */
  let start;
  const s0 = S[0];
  if (s0.kind === 'craft') {
    // A craft's state is heliocentric ecliptic already.
    start = { r: eclToEqj(s0.state.r), v: eclToEqj(s0.state.v), ms: s0.depMs };
    // Its first burn: onto the leg's arc.
    events.push({ kind: 'impulse', ms: s0.depMs, dvEqj: eclToEqj(sub(L0.arcs[0].v1, sub(s0.state.v, L0.central === 'sun' ? [0, 0, 0] : stateOf(L0.central, s0.depMs).v))) });
  } else if (L0.geometry === 'between') {
    const B = bodyInfo(s0.body), E = state(L0.endA ?? s0.body, s0.depMs);
    const h = departureHyperbola({ planetR: E.r, planetV: E.v, vInf: eclToEqj(L0.vinfDep), mu: B.mu, rp: B.radius + s0.altKm });
    start = { r: h.r, v: h.v, ms: s0.depMs };
  } else if (L0.geometry === 'fromCentral') {
    const C = state(L0.central, s0.depMs);
    start = { r: add(C.r, eclToEqj(L0.arcs[0].r1)), v: add(C.v, eclToEqj(L0.arcs[0].v1)), ms: s0.depMs };
  } else {
    // An orbit change first: a circular orbit, prograde in the ecliptic.
    const B = bodyInfo(s0.body), C = state(s0.body, s0.depMs), r = B.radius + s0.altKm;
    start = { r: add(C.r, eclToEqj([r, 0, 0])), v: add(C.v, eclToEqj([0, Math.sqrt(B.mu / r), 0])), ms: s0.depMs };
  }
  for (const leg of sol.legs) {
    const k = leg.index, P = S[k], Q = S[k + 1];
    if (leg.geometry === 'local') {
      const B = bodyInfo(P.body), r1 = B.radius + P.altKm, r2 = B.radius + Q.altKm, up = r2 >= r1 ? 1 : -1;
      // Up from the ground first (journeyLeg.js solveLocal prices the ascent
      // into the leg's first burn, and the descent into its last: the
      // tangent burns are the orbit change's alone).
      if (P.kind === 'land' && k > 0) events.push({ kind: 'liftoff', ms: Math.max(P.arrMs, leg.depMs - 3 * 3600e3), body: P.body, rOrbit: r1, waypoint: k - 1 });
      const dep = leg.depDv - (leg.ascentDv ?? 0), arr = leg.arrDv - (leg.descentDv ?? 0);
      if (dep) events.push({ kind: 'tangent', ms: leg.depMs, body: P.body, dv: up * dep });
      if (leg.midDv) events.push({ kind: 'tangent', ms: leg.arcs[1]?.t1 ?? leg.depMs, body: P.body, dv: up * leg.midDv });
      if (arr || Q.kind !== 'land') events.push({ kind: 'tangent', ms: leg.arrMs, body: P.body, dv: up * arr, waypoint: k });
      // Down from the orbit before: powered on an airless body, at the end
      // of the orbit change; through the air, the first burn's path flown
      // to its periapsis.
      if (Q.kind === 'land') {
        const mode = !KERNEL.has(Q.body) ? 'setdown' : B.atmosphere ? 'entry' : 'descent';
        events.push({ kind: 'land', ms: mode === 'entry' ? (leg.depMs + leg.arrMs) / 2 : leg.arrMs + 1, body: Q.body, waypoint: k, mode });
      }
      continue;
    }
    // Leaving a stop where the craft was in orbit.
    /** @type {DepartEvent | null} */
    let departEv = null;
    if (k > 0 && P.kind !== 'flyby') {
      // Off the ground first, into the low orbit, three hours before the
      // departure (an ascent and its coast take about one).
      if (P.kind === 'land') events.push({ kind: 'liftoff', ms: Math.max(P.arrMs, leg.depMs - 3 * 3600e3), body: P.body, rOrbit: bodyInfo(P.body).radius + P.altKm, waypoint: k - 1 });
      // The way out is re-solved if the departure waits: Lambert about the
      // leg's central body to where the target is at the arrival (on a leg
      // of two arcs, to its break point when it reaches it). Leaving
      // a moon for another planet (via its planet), the excess velocity is
      // the planet's, and the moon's own is worked out from it.
      const via = leg.geometry === 'between' && leg.endA && leg.endA !== P.body ? leg.endA : null;
      // (Leaving a moon via its planet, the departure does not wait for the
      // plane: the moon's phase prices every day differently, and the plan
      // has chosen the day.)
      if (leg.vinfDep && KERNEL.has(P.body)) events.push(departEv = { kind: 'depart', ms: leg.depMs, body: P.body, vinfEqj: eclToEqj(leg.vinfDep), rp: bodyInfo(P.body).radius + P.altKm, via, ...(via ? { waitDays: 0 } : {}),
        reaim: leg.geometry === 'between' && !leg.resonance ? (leg.mid ? { central: leg.central, from: leg.endA ?? P.body, toEqj: eclToEqj(leg.mid.r), arrMs: leg.mid.ms } : { central: leg.central, from: leg.endA ?? P.body, to: leg.endB ?? Q.body, arrMs: leg.arrMs }) : null });
      else if (leg.ringDep) {
        events.push({ kind: 'depart-ring', ms: leg.depMs, body: P.body, dv: leg.depDv, dirEqj: eclToEqj(unit(leg.ringDep)), ...(leg.parkedDep ? { to: Q.body, arrMs: leg.arrMs } : {}) });
        // From a parking orbit the plan captured into: the craft phased on
        // it, after the capture has settled (a turn and a half), to where
        // the plan has it at the departure (parkingPlane.js parkedAt).
        const parked = /** @type {{ t0: number, rc: number, orbit: any } | undefined} */ (/** @type {any} */ (P).parked);
        const T = 2 * Math.PI * Math.sqrt((parked?.rc ?? 0) ** 3 / bodyInfo(P.body).mu);
        // Twice: what the first leaves (the phasing orbit's own zonal
        // motion, two-body timing), the second takes out.
        if (leg.parkedDep && parked) {
          const t1 = P.arrMs + 1.5 * T * 1000, mid = (t1 + leg.depMs) / 2;
          events.push({ kind: 'phase', ms: t1, body: P.body, parked, untilMs: mid }, { kind: 'phase', ms: mid + 0.5 * T * 1000, body: P.body, parked, untilMs: leg.depMs });
        }
      }
      else if (leg.vinfDep) events.push({ kind: 'impulse-rel', ms: leg.depMs, body: P.body, vinfEqj: eclToEqj(leg.vinfDep) });
    }
    // Aimed corrections to the planned periapsis (the bi-elliptic leg's
    // apoapsis burn is the first, aimed from the craft there).
    // Far out, the aim is at the B-plane: where the incoming asymptote
    // should pass the target at the arrival time, flown without the
    // target's own gravity (its pull is the hyperbola's, not an error to
    // cancel), less the bending the target has given the craft by then. At
    // a central body (the Moon home to Earth) it is the planned point
    // itself, with everything.
    const offInfo = /** @type {OffsetInfo} */ ({}), off = periapsisOffset(sol, k, offInfo);
    // The excess velocity about the waypoint's body: reaching a moon via its
    // planet (Mars to the Moon), the one about the moon where it is on the
    // day (journeyLeg.js moonArr), and the aim is at the moon itself, not at its
    // planet: the planet's own pull on the way in is in every trial run.
    const vinQ = leg.moonArr?.vinf ?? leg.vinfArr, viaMoon = !!leg.moonArr;
    let aimOff = off, without = null;
    if (!leg.ringArr && vinQ && KERNEL.has(Q.body)) {
      const u = unit(vinQ), B = bodyInfo(Q.body), perp = sub(off, scale(u, dot(off, u)));
      aimOff = norm(perp) > 0 ? scale(unit(perp), aimingRadius(norm(off), norm(vinQ), B.mu)) : off;
      without = Q.body;
    }
    // Home to the central body: the point on the planned arc half an hour
    // short of the end, so no trial run meets the ground first.
    let arriveMs = leg.arrMs;
    if (leg.ringArr) {
      const arc = leg.arcs[leg.arcs.length - 1];
      arriveMs = leg.arrMs - Math.min(1800e3, 0.05 * (arc.t2 - arc.t1));
      const short = propagate(arc.r1, arc.v1, (arriveMs - arc.t1) / 1000, arc.mu);
      if (short) aimOff = short.r;   // else (the solve failed) the arc's end as it was
    }
    /** @param {string} key @param {Vec | null | undefined} vinf */
    const crossing = (key, vinf) => (KERNEL.has(key) && vinf ? sphereOfInfluence(key) / norm(vinf) : 0) * 1000;
    const target = { body: leg.ringArr ? leg.central : viaMoon ? Q.body : (leg.endB ?? Q.body), offsetEqj: eclToEqj(aimOff), arrive: arriveMs, without, central: leg.central, ...(viaMoon && leg.endB && KERNEL.has(leg.endB) ? { planetB: planetBPlane(leg, leg.endB) } : {}) };
    // At a planet, the B-plane point less the bending the planet has
    // already given the craft by the aim's time (bentAim). (Not about the
    // Earth, at the Moon: there the Earth's pull is most of the bending, and
    // a hyperbola about the Moon from a day out is no guide to it.)
    const bent = without && !viaMoon && target.body === Q.body && leg.central === 'sun' ? bentAim(aimOff, vinQ, norm(off), bodyInfo(Q.body).mu, arriveMs) : null;
    /** @param {number} ms */
    const targetAt = (ms) => (bent ? { ...target, offsetEqj: eclToEqj(bent(ms)) } : target);
    // Leaving a planet's moon via the planet, the burn is set by side runs
    // to the excess about the planet: three-level patched conics are rough
    // at a moon so deep in its planet's well (Europa's sphere is 1.4 % of
    // its distance from Jupiter, and Europa's velocity turns 1.6 degrees
    // while the craft crosses it), 0.8 km/s off in the excess about Jupiter.
    // (On a leg of two arcs, a broken plane or a bi-elliptic leg, aimed at
    // its break point, as the way out is re-solved.)
    if (departEv?.via && MOON_IN_KERNEL.has(P.body)) Object.assign(departEv, { aimPlanet: 3 * DAY, aimAt: leg.mid ? { body: leg.central, offsetEqj: eclToEqj(leg.mid.r), arrive: leg.mid.ms, without: null } : targetAt(leg.depMs) });
    const dur = leg.arrMs - leg.depMs;
    // When: the first once the craft is clear of the body it left (half
    // again its sphere of influence at the leg's excess speed; a flyby's
    // powered burn is flown here, outside, so without its Oberth gain), the
    // second a few sphere-crossing times out from the target. (Not inside
    // it: there the craft reaches periapsis early, pulled in, and a point
    // aimed for at the planned time is the wrong hyperbola.)
    // (Leaving a moon for another planet: clear of the planet.)
    const clearP = leg.central === P.body ? Math.min(0.1 * dur, 2 * 3600e3) : Math.max(Math.min(0.1 * dur, 2 * 3600e3), 1.5 * crossing(leg.endA ?? P.body, leg.vinfDep));
    const tIn = without ? crossing(Q.body, vinQ) : 0;
    // A capture the next leg leaves from where the craft is on its orbit.
    const parkedQ = /** @type {{ t0: number, rc: number, orbit: any } | undefined} */ (/** @type {any} */ (Q).parked);
    const parkedNext = parkedQ && without && !viaMoon && Q.kind === 'orbit' && sol.legs[k + 1]?.parkedDep ? parkedQ : null;
    // Burn nodes dragged onto the leg are flown as planned (their burns as
    // planned vectors); the aims come after the last of them, so the flight
    // keeps the shape given and corrects only what is left.
    const nodes = /** @type {{ ms: number, dv: number, dvVec: number[] }[]} */ ((leg.nodes ?? []).filter((/** @type {{ dv: number }} */ n) => n.dv > 0));
    for (const n of nodes) events.push({ kind: 'impulse', ms: n.ms, dvEqj: eclToEqj(n.dvVec), node: true });
    const afterNodes = nodes.length ? nodes[nodes.length - 1].ms + 0.02 * dur : -Infinity;
    // A return to the body just left (a resonant orbit): the aims fly
    // without the target's gravity, which is also the body the craft is
    // still climbing away from, so the first waits until it is well clear,
    // a quarter of the way round.
    const back = (leg.endB ?? Q.body) === (leg.endA ?? P.body);
    const first = Math.max(afterNodes, leg.mid ? leg.mid.ms : leg.depMs + (back ? 0.25 * dur : Math.min(clearP, 0.3 * dur)));
    // A broken plane or a deep-space burn: aimed at its point B first, while the craft is
    // near the departure (from there the target is near 180 degrees away),
    // unless nodes before the break shape the way there.
    if ((leg.brokenPlane || leg.deepSpace) && !nodes.some((n) => n.ms < leg.mid.ms)) events.push({ kind: 'aim', ms: leg.depMs + Math.min(clearP, 0.3 * (leg.mid.ms - leg.depMs)), body: leg.central, offsetEqj: eclToEqj(leg.mid.r), arrive: leg.mid.ms, without: null, central: leg.central });
    // Leaving a moon on a swing-by of its planet (journeyLeg.js moonDep: the
    // way out falls in past the planet first), a first aim once clear of
    // the moon (half again its sphere crossing at the excess speed about
    // it), and before half the fall to the periapsis: the pass turns the way
    // out, and the error the moon's pull leaves on the way out (patched
    // conics take the moon as a point) grows with it, to millions of
    // kilometres at the target. Aimed where the next aim is: the break
    // point on a broken plane. (Not when burn nodes shape the way, nor from
    // a moon in the kernel, whose departure burn is itself aimed.)
    const sw = leg.moonDep?.swingby && leg.endA && leg.endA !== P.body && !nodes.length && !MOON_IN_KERNEL.has(P.body) ? leg.moonDep : null;
    if (sw) {
      const tp = timeToPeriapsis(sw.rm, sw.vAbout, bodyInfo(leg.endA).mu) * 1000;
      const early = leg.depMs + Math.min(1.5 * crossing(P.body, sw.vinf), 0.5 * tp);
      const toBreak = leg.mid ? { body: leg.central, offsetEqj: eclToEqj(leg.mid.r), arrive: leg.mid.ms, without: null, central: leg.central } : targetAt(early);
      if (early < first - 3600e3) events.push({ kind: 'aim', ms: early, ...toBreak });
    }
    /** @type {AimEvent[]} */
    const aims = [{ kind: 'aim', ms: first, ...targetAt(first) }];
    // Reaching a moon via its planet, the way in falls through the planet's
    // well, where a miss grows fast: more aims on the way down, at a few
    // and at fractions of the planet's sphere-crossing time out (none
    // within three of the moon's). The last, two days out at Jupiter, is at
    // the planned periapsis point itself, with the moon's pull: a small
    // moon bends the way in for days before its sphere (Europa's, 10,000
    // km, is 25 minutes out), and the planet's tide moves the periapsis an
    // aim without the moon puts there. The approach trims do the rest.
    // (Not the Moon: its sphere is a sixth of its distance from the Earth,
    // against Europa's 1.4 % of its distance from Jupiter, and a point aim
    // with its pull from a day and a half out does not converge.)
    if (viaMoon && MOON_IN_KERNEL.has(Q.body)) {
      const tP = crossing(leg.endB, leg.vinfArr);
      const at = VIA_PLANET_AIMS.map((f) => leg.arrMs - f * tP).filter((ms) => ms > first + 0.02 * dur && ms < leg.arrMs - 3 * tIn);
      at.forEach((ms, i) => aims.push({ kind: 'aim', ms, ...target, ...(i === at.length - 1 ? { offsetEqj: eclToEqj(off), without: null, ...(offInfo.wayOut ? { replane: { rp: norm(off), wayOutEqj: eclToEqj(offInfo.wayOut), untilMs: offInfo.untilMs } } : {}) } : {}) }));
    } else {
      const second = Math.max(first + 0.25 * (leg.arrMs - first), leg.arrMs - 3 * tIn);
      if (second < leg.arrMs - 0.6 * tIn && leg.arrMs - first > 2 * DAY * 1000) {
        // Months out, the two-body hyperbola is a rough guide to the
        // planet's pull (the craft and the planet go round the Sun on
        // different orbits): the first aim takes the pull up to the second
        // from side runs instead, and aims at the second's point from there.
        if (bent) aims[0].farTo = { ms: second, offsetEqj: eclToEqj(bent(second)) };
        aims.push({ kind: 'aim', ms: second, ...targetAt(second) });
      }
      // Into a parking orbit the next leg leaves from where the craft is on
      // it (parkingPlane.js parkedAt), the capture must come where and when the
      // plan has it. The B-plane aims and the radius trims set the
      // periapsis radius alone, and the kernel's way in is not the patched
      // conics': at Jupiter the craft came to its periapsis up to a third
      // of a turn round from the plan's place (112 degrees at 200,000 km
      // up), and the departure cost up to 1.9 times the plan's. So two aims at the
      // planned periapsis point itself, with the planet's pull: one just
      // before the trims, where it is cheap (60 m/s at Jupiter, 59 days
      // out, against 2 to 2.9 km/s from two days out), and one a twentieth
      // of the sphere crossing out (five days at Jupiter) for what the
      // trims leave.
      // (The first at the planned hyperbola's point a hundredth of the
      // crossing before the periapsis, a day at Jupiter: aimed at the
      // periapsis itself from two months out, a craft hours late on its
      // way in is a million kilometres off it, on another branch of the
      // swing, and Newton's steps did not converge.)
      if (parkedNext && vinQ) {
        const mu = bodyInfo(Q.body).mu, rpU = unit(off), vp = unit(sub(vinQ, scale(rpU, dot(vinQ, rpU))));
        const lead = 0.01 * tIn, far = propagate(off, scale(vp, Math.sqrt(dot(vinQ, vinQ) + 2 * mu / norm(off))), -lead / 1000, mu);
        /** @type {[number, number[], number][]} */
        const pts = [[leg.arrMs - 0.6 * tIn - 3600e3, far ? far.r : off, far ? leg.arrMs - lead : leg.arrMs], [leg.arrMs - 0.05 * tIn, off, leg.arrMs]];
        for (const [ms, at, arrive] of pts) {
          if (ms > first + 0.02 * dur && ms < arrive - 2 * 3600e3) aims.push({ kind: 'aim', ms, ...target, offsetEqj: eclToEqj(at), arrive, without: null });
        }
      }
    }
    // (An aim that does not converge is trouble only if it is the leg's
    // last: the next corrects what it leaves.)
    aims[aims.length - 1].last = true;
    events.push(...aims);
    // Inside the target's sphere: trim the periapsis radius alone (two-body
    // about the target, where its pull is most of the force).
    if (without) events.push({ kind: 'approach', ms: leg.arrMs - 0.6 * tIn, body: Q.body, rp: norm(off), ...(offInfo.wayOut ? { wayOutEqj: eclToEqj(offInfo.wayOut), untilMs: offInfo.untilMs } : {}), ...(offInfo.planeTurn ? { planeTurn: offInfo.planeTurn } : {}), ...(offInfo.planeHold ? { planeHold: offInfo.planeHold } : {}) });
    const wMs = leg.ringArr ? 0.25 * DAY * 1000 : Math.min(3 * DAY * 1000, Math.max(2 * 3600e3, 0.5 * (crossing(Q.body, vinQ) || DAY * 1000)));
    // A last stop that is a flyby of a moon whose way on falls below its
    // planet's cloud tops (the approach's periapsis about the planet comes
    // after the moon, under its radius): flown on to that periapsis, so the
    // flight meets the planet where the plan does, not an hour past the moon.
    const pB = target.planetB, fallsOn = pB && Q.kind === 'flyby' && k === sol.legs.length - 1 && !leg.moonArr.ahead && leg.moonArr.rp < bodyInfo(pB.body).radius;
    events.push({ kind: 'arrive', ms: leg.arrMs, body: Q.body, waypoint: k, plannedRp: norm(off), central: !!leg.ringArr, windowMs: wMs, ...(pB && fallsOn ? { onToMs: pB.periMs + 3600e3 } : {}) });
    // Home to the central body: how far the craft is from the aimed point.
    if (leg.ringArr) events.push({ kind: 'point', ms: arriveMs, waypoint: k, offsetEqj: eclToEqj(aimOff), body: leg.central });
    const QB = bodyInfo(Q.body);
    if (Q.kind === 'orbit' || (Q.kind === 'land' && (!QB.atmosphere || !KERNEL.has(Q.body)))) events.push({ kind: KERNEL.has(Q.body) ? 'capture' : 'rendezvous', ms: leg.arrMs, body: Q.body, rp: norm(off), ...(parkedNext ? { parked: parkedNext } : {}) });
    // Landing: flown down from the low orbit on an airless body; through
    // an atmosphere, from the perigee pass (in the window, before it; home
    // to a central body, its arc ends there); on a body without the
    // kernel's gravity, set down from the rendezvous.
    if (Q.kind === 'land') {
      const mode = !KERNEL.has(Q.body) ? 'setdown' : QB.atmosphere ? 'entry' : 'descent';
      events.push({ kind: 'land', ms: mode === 'entry' && !leg.ringArr ? leg.arrMs - wMs : leg.arrMs, body: Q.body, waypoint: k, mode });
      // Home through the air from a moon: the aimed point on the arc is
      // reached, but the perigee after it is the kernel's (the Moon's and
      // Sun's pulls over days move it by a hundred kilometres), so it is
      // trimmed to the planned entry height after the point.
      if (mode === 'entry' && leg.ringArr) events.push({ kind: 'approach', ms: arriveMs + 5 * 60e3, body: Q.body, rp: norm(off) });
    }
  }
  events.sort((a, b) => a.ms - b.ms || (a.kind === 'arrive' ? -1 : b.kind === 'arrive' ? 1 : 0));
  return { start, events, unsupported };
}
