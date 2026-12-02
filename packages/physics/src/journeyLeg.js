// packages/physics/src/journeyLeg.js
//
// One leg of a journey by patched conics (journey.js): the burns at each
// end, Lambert's arc between the stops, and the legs that are more than
// one arc: the broken plane and the deep-space burn near 180 degrees, the
// resonant return, the bi-elliptic leg, an orbit change about one body and
// a craft's first leg from its own state. km, km/s, s; dates in Unix ms;
// vectors about the leg's central body, ecliptic J2000.

import { lambert, lambertRevs, propagate } from './orbital.js';
import { parkedAt } from './parkingPlane.js';
import { nelderMead } from './trajsearch.js';
import * as X from './transfers.js';
import { bodyInfo, sphereOfInfluence, stateOf, relState, legGeometry, isResonant } from './journeyBodies.js';
import { dot, cross, norm, unit, add, sub, scale, clampUnit } from './vec.js';

const DAY = 86400, DAY_MS = 86400e3, TWO_PI = 2 * Math.PI;

// The root taken about a moon's planet (transfers.js moonExcess): the
// cheaper, a swing-by that comes near the planet charged its margin; a pass
// closer to the planet than the radius of the moon's sphere of influence is
// a swing-by for the flight, which aims it early.
const moonRoot = (m, vinf, key, arrive) => { const P = bodyInfo(bodyInfo(key).parent); return X.moonExcess({ rm: m.r, vm: m.v, vinf, mu: P.mu, arrive, rPlanet: P.radius, rSwing: sphereOfInfluence(key) }); };

// From a stop onto an excess velocity vinf (km/s: a vector, or a speed)
// about its body.
//   orbit (and the start's parking orbit): from a circular orbit at altKm;
//   land: an ideal ascent to that orbit (its circular speed: no gravity or
//   drag losses), then the departure;
//   flyby: nothing here (the flyby joins the legs).
// via: the body is a moon and vinf is about its planet. With the moon's
// state about its planet on the day (via = { r, v }) and vinf a vector, the
// excess about the moon is three-level patched conics at the moon's real
// place (transfers.js moonExcess); with via = true (the ideal options, on
// mean circular orbits), its best phase: the speed needed at the moon's
// distance less the moon's own, as if the moon moved the way out.
function moonSpeed(vinf, B, via, arrive) {
  const P = bodyInfo(B.parent);
  if (via && typeof via === 'object' && Array.isArray(vinf)) return moonRoot(via, vinf, B.key, arrive)?.cost ?? Infinity;
  const w = Array.isArray(vinf) ? norm(vinf) : vinf, vm = Math.sqrt(P.mu / B.a);
  return Math.abs(Math.sqrt(w * w + 2 * P.mu / B.a) - vm);
}
const speedOf = (vinf) => (Array.isArray(vinf) ? norm(vinf) : vinf);
export function departCost(stop, vinf, B, via = null) {
  if (stop.kind === 'flyby') return 0;
  const v = via ? moonSpeed(vinf, B, via, false) : speedOf(vinf);
  const rp = B.radius + stop.altKm;
  return X.departureDv(v, B.mu, rp) + (stop.kind === 'land' ? X.circularSpeed(B.mu, rp) : 0);
}
// Arriving with excess velocity vinf: orbit, a circular capture at altKm;
// land, through the atmosphere if it has one (no burn), else captured into
// that orbit and down from it (its circular speed); flyby: nothing here.
// via: as departCost, the hyperbola about the planet coming in to the moon.
export function arriveCost(stop, vinf, B, via = null) {
  if (stop.kind === 'flyby') return 0;
  if (stop.kind === 'land' && B.atmosphere) return 0;
  const v = via ? moonSpeed(vinf, B, via, true) : speedOf(vinf);
  const rp = B.radius + stop.altKm;
  return X.captureDv(v, B.mu, rp, 0) + (stop.kind === 'land' ? X.circularSpeed(B.mu, rp) : 0);
}
// A moon's state about its planet on the day, for a leg that leaves it or
// reaches it via the planet (null otherwise).
export const moonAt = (isVia, key, ms) => (isVia ? relState(key, bodyInfo(key).parent, ms) : null);
// The excess velocity about the moon for the planet's vinf (vector), and the
// angle between the moon's velocity and the craft's about the planet there.
function moonEnd(m, vinf, key, arrive) {
  if (!m || !vinf) return null;
  const x = moonRoot(m, vinf, key, arrive);
  return { vinf: x.vinf, speed: x.speed, margin: x.margin, cost: x.cost, rp: x.rp, ahead: x.ahead, swingby: x.swingby, rm: m.r, vAbout: x.vAbout, angleDeg: Math.acos(clampUnit(dot(unit(x.vAbout), unit(m.v)))) * 180 / Math.PI, bestSpeed: moonSpeed(norm(vinf), bodyInfo(key), true, arrive) };
}
// A leg's excess velocity about the body at its end (arriving) or its
// start (leaving): reaching or leaving a moon via its planet, the excess
// about the moon (moonEnd), not the planet's; otherwise the leg's own,
// already about that body. A flyby of a moon turns the excess about the
// moon: the planet's is the speed at the edge of the planet's sphere, which
// the moon's pull does not see.
export const excessIn = (L) => (L?.ok ? (L.moonArr?.vinf ?? L.vinfArr) : null);
export const excessOut = (L) => (L?.ok ? (L.moonDep?.vinf ?? L.vinfDep) : null);

// ---------------- one leg ----------------

// The cheapest Lambert arc between two states (ecliptic, about mu) over
// tof seconds, from 0 to maxRevs revolutions, by cost(v1, v2).
function bestArc(r1, r2, tof, mu, cost, maxRevs = 0, pick = null) {
  let best = null;
  for (let revs = 0; revs <= maxRevs; revs++) {
    for (const s of lambertRevs(r1, r2, tof, mu, revs, true)) {
      if (pick && (pick.revs !== revs || (pick.branch && s.branch !== pick.branch))) continue;
      const c = cost(s.v1, s.v2);
      if (Number.isFinite(c) && (!best || c < best.cost)) best = { v1: s.v1, v2: s.v2, revs, branch: s.branch, cost: c };
    }
  }
  return best;
}

// A point on a circular orbit of radius rc about the central body, in the
// plane of the moon's orbit (normal n), at angle phi from direction u1.
const ringPoint = (rc, u1, u2, phi) => add(scale(u1, rc * Math.cos(phi)), scale(u2, rc * Math.sin(phi)));
// The angle of that point that costs least (36 trial angles, then golden
// section about the best).
function bestRing(f) {
  let bi = 0, bv = Infinity;
  for (let k = 0; k < 36; k++) { const v = f(k * TWO_PI / 36).cost; if (v < bv) { bv = v; bi = k; } }
  let a = (bi - 1) * TWO_PI / 36, b = (bi + 1) * TWO_PI / 36;
  const g = (Math.sqrt(5) - 1) / 2;
  for (let k = 0; k < 40; k++) { const c = b - g * (b - a), d = a + g * (b - a); if (f(c).cost < f(d).cost) b = d; else a = c; }
  return f((a + b) / 2);
}

// Solve leg from stop P (departing at depMs) to stop Q (arriving arrMs).
// Returns { geometry, central, depMs, arrMs, arcs: [{ r1, v1, t1, t2, mu }],
// vinfDep, vinfArr (vectors about the end bodies, or null at a central
// end), depDv, arrDv, midDv, ok }.
// vinfIn: the excess speed arriving at P when P is a flyby; arcs whose
// departure excess speed differs from it cost that much more (the powered
// flyby's burn, roughly), so a chain of flybys picks matching arcs.
export function solveLeg(P, Q, depMs, arrMs, { via = 'lambert', revs, branch, maxRevs = 0, vinfIn = null, resonance = null, resonantPhi = 0, dsm = true } = {}) {
  const g = legGeometry(P.body, Q.body, isResonant(P, Q)), C = bodyInfo(g.central), mu = C.mu;
  const tof = (arrMs - depMs) / 1000;
  const out = { geometry: g.kind, central: g.central, from: P.body, to: Q.body, depMs, arrMs, tofDays: tof / DAY, arcs: [], vinfDep: null, vinfArr: null, depDv: 0, arrDv: 0, midDv: 0, ok: false };
  if (g.kind === 'local') return solveLocal(P, Q, depMs, g, via, out);
  if (!(tof > 0)) return { ...out, error: 'arrives before it leaves' };
  const pick = revs !== undefined && revs !== null ? { revs, branch } : null;

  if (g.resonant) return solveResonantLeg(P, Q, depMs, arrMs, g, out, { resonance, vinf: vinfIn, phi: resonantPhi });
  if (g.kind === 'between') {
    const a = relState(g.endA, g.central, depMs), b = relState(g.endB, g.central, arrMs);
    const mA = moonAt(g.viaA, P.body, depMs), mB = moonAt(g.viaB, Q.body, arrMs);
    // cost: the end burns, the moons where they are on the day. mean: the
    // same with each moon at its best phase (moonSpeed), smooth in the
    // excess velocity, which shapes the deep-space burn.
    // (Leaving a flyby of a moon via its planet, vinfIn is about the moon,
    // so the speed it is matched against is too: moonSpeed.)
    const outSpeed = (mAt, v1) => (mAt ? moonSpeed(sub(v1, a.v), g.A, mAt, false) : norm(sub(v1, a.v)));
    const ends = (mAt, mBt) => (v1, v2) => departCost(P, sub(v1, a.v), g.A, mAt) + arriveCost(Q, sub(v2, b.v), g.B, mBt) + (P.kind === 'flyby' ? (vinfIn !== null ? Math.abs(outSpeed(mAt, v1) - vinfIn) : norm(sub(v1, a.v)) * 1e-3) : 0) + (Q.kind === 'flyby' ? norm(sub(v2, b.v)) * 1e-3 : 0);
    const cost = ends(mA, mB), mean = g.viaA || g.viaB ? ends(g.viaA || null, g.viaB || null) : cost;
    if (via === 'bielliptic') return solveBiEllipticLeg(P, Q, depMs, arrMs, g, a, b, out, mA, mB);
    const s = bestArc(a.r, b.r, tof, mu, cost, pick ? pick.revs : g.resonant ? Math.max(2, maxRevs) : maxRevs, pick);
    // Near 180 degrees round the central body: a deep-space burn or a
    // broken plane, where it costs less (halfTurn).
    out.transferDeg = transferAngle(a.r, b.r) * 180 / Math.PI;
    const h = halfTurn(a, b, depMs, arrMs, mu, cost, mean, s, { via, dsm, pick });
    if (h) {
      Object.assign(out, h);
      out.vinfDep = sub(h.arcs[0].v1, a.v); out.vinfArr = sub(h.v2, b.v);
      out.depDv = departCost(P, out.vinfDep, g.A, mA);
      out.arrDv = arriveCost(Q, out.vinfArr, g.B, mB);
      // (At a flyby too, as below: the flight aims it at the moon. Without
      // it, an Io flyby near 180 degrees was aimed at Jupiter and hit it.)
      out.moonDep = moonEnd(mA, out.vinfDep, P.body, false);
      out.moonArr = moonEnd(mB, out.vinfArr, Q.body, true);
      delete out.v2;
      return { ...out, revs: 0, branch: 'single', ok: true, endA: g.endA, endB: g.endB };
    }
    if (!s) return { ...out, error: 'no Lambert arc between these dates' };
    out.arcs.push({ r1: a.r, v1: s.v1, t1: depMs, t2: arrMs, mu });
    out.vinfDep = sub(s.v1, a.v); out.vinfArr = sub(s.v2, b.v);
    out.depDv = departCost(P, out.vinfDep, g.A, mA);
    out.arrDv = arriveCost(Q, out.vinfArr, g.B, mB);
    // Leaving (or reaching) a moon via its planet: the excess velocity about
    // the moon, where the moon is on the day. (At a flyby too: nothing is
    // priced from it there, but the flight aims the flyby at the moon.)
    out.moonDep = moonEnd(mA, out.vinfDep, P.body, false);
    out.moonArr = moonEnd(mB, out.vinfArr, Q.body, true);
    return { ...out, revs: s.revs, branch: s.branch, ok: true, endA: g.endA, endB: g.endB };
  }

  // A planet and its own moon: the free end is a point on the parking orbit
  // at the planet, in the plane of the moon's orbit, put where it costs least.
  const moonKey = g.kind === 'fromCentral' ? Q.body : P.body, centralStop = g.kind === 'fromCentral' ? P : Q;
  const mT = relState(moonKey, g.central, g.kind === 'fromCentral' ? arrMs : depMs);
  const n = unit(cross(mT.r, mT.v)), u1 = unit(mT.r), u2 = cross(n, u1), rc = C.radius + centralStop.altKm;
  const vcirc = (r) => scale(unit(cross(n, r)), Math.sqrt(mu / norm(r)));
  const M = bodyInfo(moonKey);
  // Leaving a parking orbit the plan has captured into (P.parked,
  // parkedContext): from where the craft is on it at depMs, not a free
  // point. The flight leaves from there (journeyEvents.js departToMoon), where it used
  // to wait up to a turn for the craft to come round to a free point, and
  // reached the moon's place well after the moon.
  if (g.kind === 'fromCentral' && P.parked) {
    const st = parkedAt(P.parked.orbit, (depMs - P.parked.t0) / 1000, P.parked.rc, mu);
    const s = bestArc(st.r, mT.r, tof, mu, (v1, v2) => norm(sub(v1, st.v)) + arriveCost(Q, norm(sub(v2, mT.v)), M), 0);
    if (!s) return { ...out, error: 'no Lambert arc between these dates' };
    out.arcs.push({ r1: st.r, v1: s.v1, t1: depMs, t2: arrMs, mu });
    out.depDv = norm(sub(s.v1, st.v));
    out.vinfArr = sub(s.v2, mT.v); out.arrDv = arriveCost(Q, norm(out.vinfArr), M);
    out.ringDep = st.r; out.parkedDep = true;
    return { ...out, ok: true, revs: 0 };
  }
  const f = (phi) => {
    const rRing = ringPoint(rc, u1, u2, phi);
    const r1 = g.kind === 'fromCentral' ? rRing : mT.r, r2 = g.kind === 'fromCentral' ? mT.r : rRing;
    const cost = (v1, v2) => (g.kind === 'fromCentral'
      ? norm(sub(v1, vcirc(r1))) + arriveCost(Q, norm(sub(v2, mT.v)), M)
      : departCost(P, norm(sub(v1, mT.v)), M) + (Q.kind === 'land' && C.atmosphere ? 0 : norm(sub(vcirc(r2), v2)) + (Q.kind === 'land' ? X.circularSpeed(mu, rc) : 0)));
    const s = bestArc(r1, r2, tof, mu, cost, 0);
    return s ? { ...s, r1, r2, cost: s.cost } : { cost: Infinity };
  };
  const s = bestRing(f);
  if (!Number.isFinite(s.cost)) return { ...out, error: 'no Lambert arc between these dates' };
  out.arcs.push({ r1: s.r1, v1: s.v1, t1: depMs, t2: arrMs, mu });
  if (g.kind === 'fromCentral') {
    out.depDv = norm(sub(s.v1, vcirc(s.r1)));
    out.vinfArr = sub(s.v2, mT.v); out.arrDv = arriveCost(Q, norm(out.vinfArr), M);
    out.ringDep = s.r1;
  } else {
    out.vinfDep = sub(s.v1, mT.v); out.depDv = departCost(P, norm(out.vinfDep), M);
    out.arrDv = Q.kind === 'land' && C.atmosphere ? 0 : norm(sub(vcirc(s.r2), s.v2)) + (Q.kind === 'land' ? X.circularSpeed(mu, rc) : 0);
    out.ringArr = s.r2;
  }
  return { ...out, ok: true, revs: 0 };
}

// ---------------- the broken plane ----------------

// The prograde angle from r1 to r2 about +z (0 to 2 pi), as Lambert's
// solver takes it (Curtis Algorithm 5.2, step 2).
function transferAngle(r1, r2) {
  const t = Math.acos(clampUnit(dot(r1, r2) / (norm(r1) * norm(r2))));
  return cross(r1, r2)[2] >= 0 ? t : TWO_PI - t;
}
// The angle between an arc's plane and the departure body's orbit plane.
const arcTilt = (a, v1) => Math.acos(clampUnit(dot(unit(cross(a.r, a.v)), unit(cross(a.r, v1))))) * 180 / Math.PI;

// Within 15 degrees of 180 a leg also tries the broken plane, and takes it
// where it costs less. Within 6 it takes it even where the direct arc is a
// little cheaper on paper: there the direct arc's plane turns with every
// kilometre the craft is off it, and the flight's aims, re-solved from where
// the craft is, pay hundreds of metres a second to follow it (a 2.3 degree
// tilt at 183.4 degrees flies with 679 m/s of corrections, the broken plane
// with 61 m/s of them planned; journey.test.mjs).
const BROKEN_BAND = 15 * Math.PI / 180;
export const BROKEN_ALWAYS = 6 * Math.PI / 180;

// A broken-plane transfer: the transfer the leg would be if the target
// lay in the departure body's orbit plane (Lambert's arc there to the
// target's place turned into that plane, at its own distance: in a plane
// fixed beforehand, 180 degrees is no trouble), flown to a point B, where
// a burn turns the craft onto Lambert's arc from B to the real target.
// Where B is (when it is reached along the first arc) is chosen where the
// whole leg costs least: a fraction of the flight time from 0.1 to 0.9,
// in steps of 0.1, then golden section about the best. The burn at B is
// mostly the plane's turn, about the line to B; 90 degrees short of the
// target it is the target's height above the plane. cost(v1, v2): the end
// burns, as for the direct arc. Returns { v1, v2, v1b (leaving B), r, ms,
// midDv, turnDeg (the plane's turn at B), cost } or null.
function brokenPlane(a, b, depMs, arrMs, mu, cost) {
  const tof = (arrMs - depMs) / 1000;
  const n = unit(cross(a.r, a.v));
  if (n[2] <= 0) return null;                   // (Lambert's arcs are prograde about +z)
  const inPlane = scale(unit(sub(b.r, scale(n, dot(b.r, n)))), norm(b.r));
  const s0 = lambert(a.r, inPlane, tof, mu, true);
  if (!s0) return null;
  const at = (tau) => {
    const tB = tau * tof, B = propagate(a.r, s0.v1, tB, mu), s2 = B && lambert(B.r, b.r, tof - tB, mu, true);
    if (!s2) return null;
    const midDv = norm(sub(s2.v1, B.v)), c = cost(s0.v1, s2.v2) + midDv;
    return Number.isFinite(c) ? { v1: s0.v1, v2: s2.v2, v1b: s2.v1, v2a: B.v, r: B.r, ms: depMs + tB * 1000, midDv, cost: c } : null;
  };
  const f = (tau) => at(tau)?.cost ?? Infinity;
  let bi = -1, bv = Infinity;
  for (let i = 1; i <= 9; i++) { const v = f(i * 0.1); if (v < bv) { bv = v; bi = i; } }
  if (bi < 0) return null;
  let lo = Math.max(0.02, (bi - 1) * 0.1), hi = Math.min(0.98, (bi + 1) * 0.1);
  const g = (Math.sqrt(5) - 1) / 2;
  let c = hi - g * (hi - lo), d = lo + g * (hi - lo), fc = f(c), fd = f(d);
  for (let k = 0; k < 24; k++) {
    if (fc < fd) { hi = d; d = c; fd = fc; c = hi - g * (hi - lo); fc = f(c); } else { lo = c; c = d; fc = fd; d = lo + g * (hi - lo); fd = f(d); }
  }
  const s = at((lo + hi) / 2);
  if (!s) return null;
  return { ...s, tau: (lo + hi) / 2, turnDeg: planeTurn(s) };
}
// The angle between the arcs' planes either side of a burn at r.
const planeTurn = (s) => Math.acos(clampUnit(dot(unit(cross(s.r, s.v2a)), unit(cross(s.r, s.v1b))))) * 180 / Math.PI;

// Near 180 degrees round the central body the direct arc's plane is
// ill-defined: a deep-space burn (or a broken plane: with dsm false, for a
// quick scan, or by via 'brokenplane'), where it costs less than the
// direct arc s, or within BROKEN_ALWAYS of 180, or where there is no direct
// arc at all. a: the departure's state ({ r, v } about the central body: a
// body's, or a craft's own), whose orbit plane is the plane the first arc
// keeps; b: the target's at the arrival. cost and mean price the end burns
// as solveLeg's do (mean: any moon at its best phase). Returns null for
// the direct arc, or the leg's fields for two arcs: { arcs, v2 (the
// arrival velocity), midDv, mid, deepSpace or brokenPlane }.
function halfTurn(a, b, depMs, arrMs, mu, cost, mean, s, { via = 'lambert', dsm = true, pick = null } = {}) {
  const angle = transferAngle(a.r, b.r);
  if (via === 'direct' || (pick && pick.revs !== 0) || !(Math.abs(angle - Math.PI) < BROKEN_BAND)) return null;
  const bp = brokenPlane(a, b, depMs, arrMs, mu, cost);
  const ds = bp && via !== 'brokenplane' && dsm ? deepSpaceBurn(a, b, depMs, arrMs, mu, mean, cost, bp) : null;
  const x = ds ?? bp;
  if (!x || !(!s || via === 'brokenplane' || via === 'deepspace' || x.cost < s.cost || Math.abs(angle - Math.PI) < BROKEN_ALWAYS)) return null;
  const info = { ms: x.ms, r: x.r, dv: x.midDv, turnDeg: x.turnDeg, angleDeg: angle * 180 / Math.PI, directDv: s ? s.cost : Infinity, directIncDeg: s ? arcTilt(a, s.v1) : null };
  return {
    arcs: [{ r1: a.r, v1: x.v1, t1: depMs, t2: x.ms, mu }, { r1: x.r, v1: x.v1b, t1: x.ms, t2: arrMs, mu }],
    v2: x.v2, midDv: x.midDv, mid: { ms: x.ms, r: x.r },
    ...(ds ? { deepSpace: { ...info, heightDeg: ds.heightDeg, brokenDv: bp.cost, brokenMeanDv: ds.brokenMean, meanDv: ds.mean } } : { brokenPlane: info }),
  };
}

// ---------------- the deep-space burn ----------------

// The broken plane keeps B on the arc in the departure body's plane, so
// its burn can only turn the plane. Set free, B can go anywhere about the
// central body, and its burn reshapes the transfer too: a deep-space
// manoeuvre, two Lambert arcs joined by one impulse. B is four numbers: its
// angle along the departure body's orbit plane from r1, its distance and its
// height off that plane (both over |r1|), and the fraction of the flight
// time when it is reached. Nelder-Mead finds the cheapest, from the broken
// plane's B (so it never costs more), in rounds until a round saves under
// 0.1 m/s.
//
// The search prices the ends with each moon at its best phase (mean), not
// where it is on the day (cost). Leaving the Moon, the day's price swings
// with the Moon's phase, and steeply where its two hyperbolas out to the
// same excess velocity swap (transfers.js moonExcess; it once jumped 0.7
// km/s from one day of stay to the next, when a swing-by past the Earth
// was refused by a line). A search on that price bends the excess velocity
// at the Earth to whichever side of it is cheaper that day, and the plan's
// excess speed leaps by 0.2 km/s a day. On the mean price the shape is the
// heliocentric optimum, smooth in the dates; the day's phase is priced on
// top, and the best day for it is the phase option's job (phaseOption).
// For legs with no moon end the two prices are the same.
//
// At the optimum the burn meets Lawden's conditions for an optimal
// impulse, which the broken plane's does not (journey.test.mjs, primer
// vector). Returns brokenPlane's fields and { mean (its mean price),
// brokenMean (the broken plane's), heightDeg (B above the departure
// body's plane) }, or null.
const DSM_SCALE = [0.05, 0.02, 0.003, 0.03];
function deepSpaceBurn(a, b, depMs, arrMs, mu, mean, cost, bp) {
  const tof = (arrMs - depMs) / 1000, R = norm(a.r);
  const n = unit(cross(a.r, a.v)), u1 = unit(a.r), u2 = cross(n, u1);
  const at = (x) => {
    const [th, rho, z, tau] = x.map((v, i) => v * DSM_SCALE[i]);
    if (!(tau > 0.02 && tau < 0.98 && rho > 0.2)) return null;
    const B = scale(add(add(scale(u1, rho * Math.cos(th)), scale(u2, rho * Math.sin(th))), scale(n, z)), R), tB = tau * tof;
    const s1 = lambert(a.r, B, tB, mu, true), s2 = s1 && lambert(B, b.r, tof - tB, mu, true);
    if (!s2) return null;
    const midDv = norm(sub(s2.v1, s1.v2)), m = mean(s1.v1, s2.v2) + midDv;
    return Number.isFinite(m) ? { v1: s1.v1, v2: s2.v2, v1b: s2.v1, v2a: s1.v2, r: B, ms: depMs + tB * 1000, midDv, mean: m, tau } : null;
  };
  const f = (x) => at(x)?.mean ?? Infinity;
  const x0 = [Math.atan2(dot(bp.r, u2), dot(bp.r, u1)), Math.hypot(dot(bp.r, u1), dot(bp.r, u2)) / R, dot(bp.r, n) / R, bp.tau].map((v, i) => v / DSM_SCALE[i]);
  const brokenMean = f(x0);
  if (!Number.isFinite(brokenMean)) return null;
  let x = x0, v = brokenMean;
  for (let round = 0, step = 1; round < 4; round++, step *= 0.3) {
    const y = nelderMead(f, x, [step, step, step, step], { iterations: 50 }), w = f(y);
    if (!(w < v)) break;
    const saved = v - w;
    x = y; v = w;
    if (saved < 1e-4) break;
  }
  const s = at(x);
  if (!s) return null;
  const c = cost(s.v1, s.v2) + s.midDv;
  if (!Number.isFinite(c)) return null;
  return { ...s, cost: c, brokenMean, turnDeg: planeTurn(s), heightDeg: Math.asin(clampUnit(dot(s.r, n) / norm(s.r))) * 180 / Math.PI };
}

// The ratios a resonant return can take: N of the body's periods for M of
// the craft's, N and M up to 6, the craft's period from a third to six
// times the body's.
const RESONANCES = [];
for (let N = 1; N <= 6; N++) for (let M = 1; M <= 6; M++) if (N / M >= 1 / 3 && N / M <= 6 && gcd(N, M) === 1) RESONANCES.push([N, M]);
function gcd(a, b) { return b ? gcd(b, a % b) : a; }

// The body's own period about the central body, from its osculating orbit
// at the date (so the craft and the body both come round in it).
export function bodyPeriod(key, central, ms) {
  const s = relState(key, central, ms), mu = bodyInfo(central).mu;
  const a = 1 / (2 / norm(s.r) - dot(s.v, s.v) / mu);
  return 2 * Math.PI * Math.sqrt(a ** 3 / mu);
}

// When a body comes back nearest where it was at depMs, within 20 days of
// days later (golden section on the distance).
function bodyReturn(key, central, depMs, days) {
  const r0 = relState(key, central, depMs).r, d = (t) => norm(sub(relState(key, central, t).r, r0));
  let lo = depMs + (days - 20) * DAY_MS, hi = depMs + (days + 20) * DAY_MS;
  const g = (Math.sqrt(5) - 1) / 2;
  for (let i = 0; i < 60; i++) { const c = hi - g * (hi - lo), e = lo + g * (hi - lo); if (d(c) < d(e)) hi = e; else lo = c; }
  return Math.round((lo + hi) / 2);
}

// The resonant returns open to an excess speed vinf (null: any) at a body,
// with their flight times: [{ N, M, tofDays, theta }].
export function resonances(key, depMs, vinf = null) {
  const B = bodyInfo(key), central = B.parent, s = relState(key, central, depMs), TB = bodyPeriod(key, central, depMs), mu = bodyInfo(central).mu;
  return RESONANCES.map(([N, M]) => {
    const c = X.resonantCone({ r: norm(s.r), vB: s.v, mu, vinf: vinf ?? 1, N, M, TB });
    return { N, M, tofDays: c.tof / DAY, theta: c.theta, feasible: vinf === null || c.feasible };
  }).filter((x) => x.feasible).sort((a, b) => a.tofDays - b.tofDays);
}

// A return to the same body on a resonant orbit (the leg's two ends the
// same body, with a flyby at either). Its excess velocity lies on the
// cone for the ratio N:M (transfers.js resonantCone) at clock angle phi,
// chosen when the journey is solved so the flybys either side cost least;
// the arrival is the body's N periods later, and later waypoints keep
// their spacing. The ratio is the waypoint's `resonance` [N, M], or the
// one whose flight time is nearest the waypoint's date. vinf: the excess
// speed it leaves with (the flyby's; without one, a guess for now).
function solveResonantLeg(P, Q, depMs, arrMs, g, out, { resonance = null, vinf = null, phi = 0 }) {
  const C = bodyInfo(g.central), mu = C.mu, a = relState(P.body, g.central, depMs);
  const v = vinf ?? 5;
  const open = resonances(P.body, depMs, v);
  const pick0 = resonance ? open.find((x) => x.N === resonance[0] && x.M === resonance[1]) : open.reduce((best, x) => (!best || Math.abs(x.tofDays * DAY_MS - (arrMs - depMs)) < Math.abs(best.tofDays * DAY_MS - (arrMs - depMs)) ? x : best), null);
  if (!pick0) return { ...out, error: resonance ? `no ${resonance[0]}:${resonance[1]} resonant orbit at ${v.toFixed(2)} km/s` : `no resonant return at ${v.toFixed(2)} km/s` };
  // The body's real return: its osculating period on the day is off by up
  // to a day in two years (the Moon swings the Earth), so the leg ends when
  // the body comes back nearest where it was, within 20 days of N periods,
  // and the craft's period is set from that (N T / M).
  const ret = bodyReturn(P.body, g.central, depMs, pick0.tofDays);
  const TB = (ret - depMs) / 1000 / pick0.N;
  const cone = X.resonantCone({ r: norm(a.r), vB: a.v, mu, vinf: v, N: pick0.N, M: pick0.M, TB });
  if (!cone.feasible) return { ...out, error: `no ${pick0.N}:${pick0.M} resonant orbit at ${v.toFixed(2)} km/s` };
  const pick = { ...pick0, theta: cone.theta, tofDays: (ret - depMs) / DAY_MS };
  const vinfDep = X.resonantVinf({ rB: a.r, vB: a.v, vinf: v, theta: pick.theta, phi });
  const t2 = ret, v1 = add(a.v, vinfDep);
  const end = propagate(a.r, v1, pick.tofDays * DAY, mu), b = relState(Q.body, g.central, t2);
  if (!end) return { ...out, error: 'the resonant orbit could not be flown' };
  out.arcs.push({ r1: a.r, v1, t1: depMs, t2, mu });
  out.vinfDep = vinfDep; out.vinfArr = sub(end.v, b.v);
  out.depDv = departCost(P, v, g.A); out.arrDv = arriveCost(Q, norm(out.vinfArr), g.B);
  return { ...out, arrMs: t2, tofDays: pick.tofDays, ok: true, revs: pick.M - 1, endA: P.body, endB: Q.body, resonance: { N: pick.N, M: pick.M, theta: pick.theta, phi, vinf: v, missKm: norm(sub(end.r, b.r)) } };
}

// A bi-elliptic leg between two bodies about the Sun (or a planet): out to
// a far apoapsis opposite the departure, a burn there, then on to the
// target: two Lambert arcs, the second ending at the target's position.
function solveBiEllipticLeg(P, Q, depMs, arrMs, g, a, b, out, mA = null, mB = null) {
  const C = bodyInfo(g.central), mu = C.mu, rA = norm(a.r), rC = norm(b.r);
  const rB = biEllipticApoapsis(g.central, rA, rC);
  const T1 = Math.PI * Math.sqrt(((rA + rB) / 2) ** 3 / mu), tMid = depMs + T1 * 1000;
  if (!(tMid < arrMs)) return { ...out, error: 'too short for a bi-elliptic transfer' };
  const n = unit(cross(a.r, a.v)), apo = scale(unit(a.r), -rB);
  // The apoapsis point a little off opposite (an arc of exactly 180 degrees
  // has no plane), in the departure body's orbit plane.
  const apoPt = add(scale(apo, Math.cos(0.01)), scale(cross(n, unit(apo)), rB * Math.sin(0.01)));
  const s1 = bestArc(a.r, apoPt, T1, mu, (v1) => norm(sub(v1, a.v)), 0);
  const s2 = s1 && bestArc(apoPt, b.r, (arrMs - tMid) / 1000, mu, (v1, v2) => norm(sub(v1, s1.v2)) + norm(sub(v2, b.v)), 1);
  if (!s1 || !s2) return { ...out, error: 'no bi-elliptic arcs between these dates' };
  out.arcs.push({ r1: a.r, v1: s1.v1, t1: depMs, t2: tMid, mu }, { r1: apoPt, v1: s2.v1, t1: tMid, t2: arrMs, mu });
  out.vinfDep = sub(s1.v1, a.v); out.vinfArr = sub(s2.v2, b.v);
  out.depDv = departCost(P, out.vinfDep, g.A, mA);
  out.arrDv = arriveCost(Q, out.vinfArr, g.B, mB);
  out.midDv = norm(sub(s2.v1, s1.v2));
  out.mid = { ms: tMid, r: apoPt };
  out.moonDep = moonEnd(mA, out.vinfDep, P.body, false);
  out.moonArr = moonEnd(mB, out.vinfArr, Q.body, true);
  return { ...out, ok: true, revs: 0, endA: g.endA, endB: g.endB };
}

// The far apoapsis a bi-elliptic transfer uses: half the central body's
// sphere of influence for orbits about a planet; about the Sun, three
// times the outer orbit.
export function biEllipticApoapsis(central, r1, r2) {
  return central === 'sun' ? 3 * Math.max(r1, r2) : 0.5 * sphereOfInfluence(central);
}

// An orbit change about one body: Hohmann (or bi-elliptic, or phasing)
// between circular orbits at the two stops' altitudes; the arrival is the
// transfer's own time.
function solveLocal(P, Q, depMs, g, via, out) {
  const B = g.A, mu = B.mu, r1 = B.radius + P.altKm, r2 = B.radius + Q.altKm;
  const o = localOption(via, mu, r1, r2, Q, B);
  const u = [1, 0, 0], w = [0, 1, 0];
  const arcs = [];
  let t = depMs;
  // Draw the transfer ellipses in the body's ecliptic plane from +x.
  const halves = via === 'bielliptic' ? [[r1, o.rB], [o.rB, r2]] : via === 'phasing' ? [] : [[r1, r2]];
  let dir = 1;
  for (const [ra, rb] of halves) {
    const a = (ra + rb) / 2, v = X.visViva(mu, ra, a), T = Math.PI * Math.sqrt(a ** 3 / mu);
    arcs.push({ r1: scale(u, ra * dir), v1: scale(w, v * dir), t1: t, t2: t + T * 1000, mu });
    t += T * 1000; dir = -dir;
  }
  if (via === 'phasing') arcs.push({ r1: scale(u, r1), v1: scale(w, X.visViva(mu, r1, o.a2)), t1: t, t2: t + o.tof * 1000, mu });
  const res = { ...out, arcs, arrMs: depMs + o.tof * 1000, tofDays: o.tof / DAY, depDv: o.dv1, arrDv: o.dvLast, midDv: o.dvMid ?? 0, ok: o.ok, error: o.ok ? undefined : o.error, local: o };
  // Down to the ground from the orbit change's last orbit (the landing's
  // "orbit before"), or up from it, as arriveCost and departCost price them
  // after a leg between bodies. Airless: a descent of the orbit's circular
  // speed, ideal (no gravity losses). Through an atmosphere: the transfer's
  // first burn already brings the periapsis down to the orbit before's
  // height, and the entry from there is free, so there is no circularising
  // burn. An ascent costs the orbit's circular speed either way.
  if (Q.kind === 'land') {
    if (B.atmosphere) res.arrDv = 0;
    else { res.descentDv = X.circularSpeed(mu, r2); res.arrDv += res.descentDv; }
  }
  if (P.kind === 'land') { res.ascentDv = X.circularSpeed(mu, r1); res.depDv += res.ascentDv; }
  return res;
}
function localOption(via, mu, r1, r2, Q, B) {
  if (via === 'bielliptic') {
    const rB = Math.max(biEllipticApoapsis(B.key, r1, r2), 1.01 * Math.max(r1, r2));
    const b = X.biElliptic(mu, r1, rB, r2);
    return { dv1: b.dv1, dvMid: b.dv2, dvLast: b.dv3, tof: b.tof, rB, ok: true };
  }
  if (via === 'phasing') {
    const T1 = X.orbitPeriod(mu, r1), p = X.phasing({ mu, rp: r1, ra: r1, lead: ((Q.leadDeg ?? 0) / 360) * T1, revs: Q.revs || 1, rMin: B.radius });
    if (!p) return { dv1: 0, dvLast: 0, tof: 0, ok: false, error: 'no phasing orbit' };
    return { dv1: p.dv1, dvLast: p.dv2, tof: p.tof, a2: p.a2, ok: p.feasible, error: p.feasible ? undefined : 'the phasing orbit dips into the body' };
  }
  const di = ((Q.incDeg ?? 0) - (Q.prevIncDeg ?? Q.incDeg ?? 0)) * Math.PI / 180;
  if (via === 'planechange' && di) {
    const h = X.hohmannPlaneChange(mu, r1, r2, Math.abs(di));
    return { dv1: h.dv1, dvLast: h.dv2, tof: h.tof, split: h.split, ok: true };
  }
  const h = X.hohmannCircular(mu, r1, r2);
  return { dv1: h.dv1, dvLast: h.dv2, tof: h.tof, ok: true };
}

// From a craft's own state (heliocentric, or about a planet if it is in
// orbit there: the journey's start body): the first leg is a Lambert arc
// from where it is, the burn the change of velocity. To a body round the
// central one (a planet about the Sun, a moon about its planet) near 180
// degrees, a deep-space burn or a broken plane as between bodies
// (halfTurn), the in-plane reference the craft's own orbit plane. via
// ('lambert', 'direct', 'brokenplane'), revs and dsm as solveLeg's.
export function solveCraftLeg(P, Q, depMs, arrMs, { via = 'lambert', revs, dsm = true } = {}) {
  const s = P.state;
  if (!s) return { ok: false, error: 'no craft state', arcs: [], from: P.body, to: Q.body, depMs, arrMs };
  const g = legGeometry(P.body, Q.body), central = g.kind === 'local' ? P.body : g.central;
  const c = central === 'sun' ? { r: [0, 0, 0], v: [0, 0, 0] } : stateOf(central, depMs);
  const r1 = sub(s.r, c.r), v0 = sub(s.v, c.v), mu = bodyInfo(central).mu, tof = (arrMs - depMs) / 1000;
  const b = Q.body === central ? null : relState(Q.body === central ? central : (g.endB ?? Q.body), central, arrMs);
  const B = bodyInfo(Q.body);
  const mB = moonAt(g.viaB, Q.body, arrMs);
  const ends = (m) => (v1, v2) => norm(sub(v1, v0)) + arriveCost(Q, sub(v2, b.v), B, m);
  const cost = ends(mB), mean = g.viaB ? ends(g.viaB) : cost;
  const sol = b && bestArc(r1, b.r, tof, mu, cost, revs ?? 0);
  const base = { geometry: 'craft', central, from: P.body, to: Q.body, depMs, arrMs, tofDays: tof / DAY, arcs: [], vinfDep: null, vinfArr: null, depDv: 0, arrDv: 0, midDv: 0 };
  if (b && g.kind === 'between') {
    base.transferDeg = transferAngle(r1, b.r) * 180 / Math.PI;
    const h = halfTurn({ r: r1, v: v0 }, b, depMs, arrMs, mu, cost, mean, sol, { via, dsm, pick: revs ? { revs } : null });
    if (h) {
      const { v2, ...legFields } = h;
      return { ...base, ...legFields, vinfArr: sub(v2, b.v), depDv: norm(sub(h.arcs[0].v1, v0)), arrDv: arriveCost(Q, sub(v2, b.v), B, mB), moonArr: moonEnd(mB, sub(v2, b.v), Q.body, true), ok: true, revs: 0, branch: 'single', endB: g.endB ?? Q.body };
    }
  }
  if (!sol) return { ...base, ok: false, error: 'no Lambert arc from the craft between these dates' };
  // (Reaching a moon via its planet, the excess about the moon, as
  // solveLeg's: the flight aims at the moon by it.)
  return { ...base, arcs: [{ r1, v1: sol.v1, t1: depMs, t2: arrMs, mu }], vinfArr: sub(sol.v2, b.v), depDv: norm(sub(sol.v1, v0)), arrDv: arriveCost(Q, sub(sol.v2, b.v), B, mB), moonArr: moonEnd(mB, sub(sol.v2, b.v), Q.body, true), ok: true, revs: sol.revs, branch: sol.branch, endB: g.endB ?? Q.body };
}
