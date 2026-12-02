// packages/physics/src/journeyPlane.js
//
// The parking orbit's plane over a stay (journey.js): the capture's plane,
// turned by the planet's J2 (parkingPlane.js) or flown through the Moon's
// whole field and the tides (lunarPlane.js), what leaving out of it costs
// on the day, and whether a low lunar orbit holds through the stay. The
// journey's solution prices it on each leg that leaves after a stay
// (journeySolve.js); the window strip and the porkchop search price it on
// other dates (planePricer). km, km/s, s; dates in Unix ms; ecliptic
// J2000.

import { eqjToEcl, eclToEqj } from './ephemeris.js';
import { MOON_KEYS } from './moons.js';
import { MOON_DATA } from './moons.data.js';
import { bodyConstants, MU_SUN, ZONAL } from './bodies.js';
import { bodyAxesEqj } from './orientation.js';
import { nodeRate, flownNodeRate, turnPlane, leaveCircularDv, planeAngle, flownParking, perpBasis } from './parkingPlane.js';
import { moonPlaneTrack, moonEccentricityTrack } from './lunarPlane.js';
import * as X from './transfers.js';
import { bodyInfo, stateOf, legGeometry, isResonant, MOON_A } from './journeyBodies.js';
import { km } from './journeyLedger.js';
import { dot, cross, norm, unit, sub, scale, clampUnit, wrapPi } from './vec.js';

const DAY = 86400, DAY_MS = 86400e3;

// A stay in a planet's orbit turns the orbit's plane: the planet's J2
// regresses its node (parkingPlane.js; at the Moon, its whole field and the
// Earth's tide, lunarPlane.js), so on the day the next leg leaves,
// the plane may no longer hold the way out, and the burn leaves out of it.
// The flight (journeyFlight.js) captures into the plane that holds the way
// in and the planned way out; for a stay of up to 30 days it aims the
// capture so that the turned plane holds the way out on the day (no extra
// here), and beyond that, where the plane goes round many times, the
// departure waits for the plane (up to 30 days) or burns out of it.
const PLANE_AIMED_DAYS = 30;
export const PLANE_WAIT_DAYS = 30;
// At the Moon the plane is priced for a stay of up to 120 days: beyond, the
// eccentricity the field's odd degrees raise (which lunarPlane.js leaves
// out) has grown to several hundredths, and many low orbits have fallen.
// (It also bounds the window strip's work: a trial plane per date.)
export const MOON_PLANE_MAX_DAYS = 120;
// The Moon's field to degree 30 for the plane (lunarPlane.js): within 0.1
// degree of the kernel's over 90 days where the eccentricity stays small;
// degree 20, 0.25 degrees.
const MOON_PLANE_DEGREE = 30;
// J2 is taken to rule where every other body's tide on the orbit is under
// 5 % of J2's pull.
const PLANE_TIDE_MAX = 0.05;
// A body's pole at ms, as an ecliptic unit vector.
const poleEcl = (key, ms) => unit(eqjToEcl(bodyAxesEqj(key, new Date(ms))[2]));
// The parking orbit as fly (parkingPlane.js flownParking, flownNodeRate)
// flies it in the body's zonal field, started circular at the periapsis
// point (d, a unit vector; rp) going round n0. Started there its mean
// semi-major axis is not rp but off by J2's terms within a turn, so the
// start is moved by that and the orbit flown again, twice at most.
function atMeanRadius(fly, B, z, pole, n0, d, rp) {
  const at = (r0) => fly({ mu: B.mu, j2: z.j2, jn: z.jn ?? null, R: z.rJ2, pole, r: scale(d, r0), v: scale(unit(cross(n0, d)), Math.sqrt(B.mu / r0)) });
  let r0 = rp, o = at(r0);
  for (let it = 0; it < 2 && o && Math.abs(o.aMean - rp) > 1e-3; it++) { r0 -= o.aMean - rp; o = at(r0); }
  return o;
}

// The parking orbit at stop k that leg k leaves for the planet's own moon,
// as the flight captures into it: the hyperbola from the way in, in the
// plane the flight gives it with no way out to hold (journeyFlight.js
// periapsisOffset: the way in and the ecliptic's north), into the circular
// orbit at its periapsis, at the planned mean radius; flown on in the
// planet's zonal field (flownParking). { t0, rc, orbit }, or null: no
// capture before the stay, a leg that is not to the planet's moon, or a
// body with no zonal field.
const parkedCache = new Map();
export function parkedContext(S, legs, k) {
  const P = S[k], Q = S[k + 1], inLeg = legs[k - 1];
  if (k === 0 || P.kind !== 'orbit' || !Q || !inLeg?.ok || !inLeg.vinfArr || inLeg.ringArr || inLeg.moonArr || inLeg.geometry === 'local' || inLeg.geometry === 'craft') return null;
  if (legGeometry(P.body, Q.body, isResonant(P, Q)).kind !== 'fromCentral') return null;
  const B = bodyInfo(P.body), z = ZONAL[P.body];
  if (!z) return null;
  const rp = B.radius + P.altKm, vin = inLeg.vinfArr;
  const key = `${P.body}|${rp}|${P.arrMs}|${vin.map((x) => x.toFixed(12)).join(',')}`;
  if (parkedCache.has(key)) return parkedCache.get(key);
  const uin = unit(vin), zp = sub([0, 0, 1], scale(uin, uin[2]));
  const n0 = norm(zp) > 1e-9 ? unit(zp) : [1, 0, 0];
  const uout = X.rotate(uin, n0, X.turnAngle(rp, norm(vin), B.mu)), d = unit(sub(uin, uout));
  // (At its mean radius, as planeContext's.)
  const orbit = atMeanRadius(flownParking, B, z, poleEcl(P.body, P.arrMs), n0, d, rp);
  const ctx = { t0: P.arrMs, rc: rp, orbit };
  if (parkedCache.size > 500) parkedCache.clear();
  parkedCache.set(key, ctx);
  return ctx;
}

// What the plane at stop k (the stop leg k leaves) is priced from: the
// capture's way in and plane, the planet's pole, the orbit, and the rate's
// correction (flownNodeRate over eq. (4.52)); { why } where it is not priced,
// null where there is nothing to price (no capture before the stay, or a
// leg that does not leave the planet itself for another body about the Sun).
export function planeContext(S, legs, k) {
  const P = S[k], L = legs[k], inLeg = legs[k - 1];
  if (k === 0 || P.kind !== 'orbit' || !L?.ok || !inLeg?.ok || L.resonance || !(L.vinfDep || L.moonDep)) return null;
  if (!inLeg.vinfArr || inLeg.ringArr || inLeg.geometry === 'local' || inLeg.geometry === 'craft') return null;
  // The Moon: J2 alone is not the plane's motion there (PR #81: a week in
  // a low lunar orbit turned it 4 degrees the other way), so the plane is
  // flown through the stay in the Moon's whole field and the Earth's and
  // the Sun's tides, averaged over each turn (lunarPlane.js).
  if (P.body === 'moon') return moonPlaneContext(P, L, inLeg);
  if (L.geometry !== 'between' || (L.endA && L.endA !== P.body) || !L.vinfDep) return null;
  const B = bodyInfo(P.body);
  const z = ZONAL[P.body];
  if (B.kind !== 'planet' || !z) return null;
  const rp = B.radius + P.altKm;
  // Where J2 rules: the tide of the Sun, of the Earth's Moon and of each
  // of the planet's moons beyond the orbit, mu_3 r / d^3, against J2's
  // pull, 3/2 mu J2 R^2 / r^4; a moon within the orbit by the J2 it adds,
  // (1/2)(mu_3/mu)(d/R)^2, against the planet's own.
  const j2Acc = 1.5 * B.mu * z.j2 * z.rJ2 ** 2 / rp ** 4;
  const others = [{ name: 'the Sun', mu: MU_SUN, d: norm(stateOf(P.body, P.arrMs).r) }];
  if (P.body === 'earth') others.push({ name: 'the Moon', mu: bodyConstants('moon').mu, d: MOON_A });
  for (const m of MOON_KEYS) if (MOON_DATA[m]?.planet === P.body) others.push({ name: MOON_DATA[m].name, mu: MOON_DATA[m].gm, d: MOON_DATA[m].a });
  for (const q of others) {
    const share = rp < q.d ? (q.mu * rp) / q.d ** 3 / j2Acc : (0.5 * (q.mu / B.mu) * (q.d / z.rJ2) ** 2) / z.j2;
    if (share > PLANE_TIDE_MAX) return { why: `${km(P.altKm)} km over ${B.name}, ${q.name}'s pull turns the plane as well as J2` };
  }
  const vin = inLeg.vinfArr, w = L.vinfDep, h = cross(vin, w);
  if (norm(h) < 1e-9 * norm(vin) * norm(w)) return null;
  // The capture as the flight flies it: the hyperbola from the way in, in
  // the plane holding the way out, into the circular orbit at its periapsis.
  const n0 = unit(h), uin = unit(vin), uout = X.rotate(uin, n0, X.turnAngle(rp, norm(vin), B.mu));
  const d = unit(sub(uin, uout));
  const pole = poleEcl(P.body, P.arrMs);
  // The flight leaves the capture circular at the planned *mean* radius
  // (journeyFlight.js: the osculating semi-major axis averaged over a turn),
  // so the trial orbit is too: started circular at the periapsis point, its
  // mean semi-major axis is not rp but off by J2's terms within a turn (as
  // where it starts, 0.2 % of the node's rate 400 km over Mars), so the
  // starting radius is moved by that and the orbit flown again. The factor
  // is the flown rate over eq. (4.52)'s at rp.
  const flown = atMeanRadius(flownNodeRate, B, z, pole, n0, d, rp);
  const first = nodeRate(B.mu, z.j2, z.rJ2, rp, 0, Math.acos(clampUnit(dot(n0, pole))));
  return { body: P.body, B, z, rp, vin, pole, arrMs: P.arrMs, n0, factor: flown ? flown.rate / first : 1, aMean: flown?.aMean };
}

// The way out about the Moon for a leg leaving it: to the Earth, the leg's
// own excess velocity; for another planet (via the Earth), the excess
// about the Moon its excess about the Earth needs where the Moon is
// (journeyLeg.js moonEnd).
const moonWayOut = (L) => (L?.ok ? (L.moonDep?.vinf ?? (L.geometry !== 'between' || !L.endA || L.endA === 'moon' ? L.vinfDep : null)) : null);
// The parking orbit's plane at the Moon (planeContext): the capture's way
// in, the circular orbit's radius, the Moon's pole, and the plane flown
// through the stay as lunarPlane.js has it, each start plane's track kept.
// via: the leg leaves for another planet via the Earth, and the flight does
// not wait for the plane (the Moon's phase prices each day differently).
function moonPlaneContext(P, L, inLeg) {
  const vin = inLeg.moonArr?.vinf ?? inLeg.vinfArr, w = moonWayOut(L);
  if (!vin || !w) return null;
  const h = cross(vin, w);
  if (norm(h) < 1e-9 * norm(vin) * norm(w)) return null;
  const B = bodyInfo('moon'), rp = B.radius + P.altKm;
  const pole = poleEcl('moon', P.arrMs);
  const tracks = new Map();
  // The plane at ms from the capture's (n, ecliptic): its track from the
  // arrival, kept for the next ask. quick: the field's quadrupole and the
  // tides alone (lunarPlane.js degree 2, 0.5 ms for 120 days, against 8 at
  // degree 30), for the searches that price thousands of days and flight
  // times (the window strip, the porkchop, the best phase).
  const turned = (n, ms, quick = false) => {
    const key = `${quick ? 'q' : 'f'}${n.map((x) => x.toFixed(9)).join(',')}`;
    let t = tracks.get(key);
    if (!t || t.toMs < ms) {
      // (Asked again further on, as the flight's wait is, flown on 30 days
      // more at once.)
      t = moonPlaneTrack({ n0: eclToEqj(n), a: rp, fromMs: P.arrMs, toMs: t ? ms + PLANE_WAIT_DAYS * DAY_MS : ms, degree: quick ? 2 : MOON_PLANE_DEGREE });
      if (tracks.size > 2000) tracks.clear();
      tracks.set(key, t);
    }
    return { n1: unit(eqjToEcl(t(ms))), track: t };
  };
  return { moon: true, body: 'moon', B, z: ZONAL.moon, rp, vin, pole, arrMs: P.arrMs, n0: unit(h), wayOut: moonWayOut, via: !!L.moonDep, turned };
}

// A stay in a low lunar orbit can end on the ground: the field's odd
// degrees raise the orbit's eccentricity (lunarPlane.js
// moonEccentricityTrack), near the equator by about 0.004 a day 100 km up,
// and Earth-to-Moon journeys arrive near it. So the stay's mean
// eccentricity is flown on the plane's track from the capture (circular)
// to the departure, or to MOON_STAY_MAX_DAYS. Returns { altKm, stayDays,
// toDays, iDeg, eMax, lowKm, lowMs, fallMs, fallDays, safeAltKm }: the
// highest mean e, the lowest mean periapsis over the ground and when, the
// day the mean periapsis reaches the ground (null if it does not in the
// stay), and where it falls or comes low, the lowest orbit 50 km higher
// at a time (up to 400 km more) that holds the stay with MOON_LOW_KM to
// spare (null if none does).
const MOON_STAY_MAX_DAYS = 365;
// The model's mean e is within 0.007 of the kernel's 100 km up (13 km of
// periapsis), so a stay whose mean periapsis comes within 20 km of the
// ground is flagged.
export const MOON_LOW_KM = 20;
const stays = new Map();
function moonStayAt(n0, pole, rp, R, arrMs, toMs, track) {
  const key = `${n0.map((x) => x.toFixed(9)).join(',')}:${rp}:${arrMs}:${toMs}`;
  let st = stays.get(key);
  if (st) return st;
  track ??= moonPlaneTrack({ n0: eclToEqj(n0), a: rp, fromMs: arrMs, toMs, degree: MOON_PLANE_DEGREE });
  const et = moonEccentricityTrack({ track, a: rp, toMs, ground: R });
  const fallMs = et.fall !== null && et.fall <= toMs ? et.fall : null;
  const n = Math.min(et.es.length - 1, Math.ceil(((fallMs ?? toMs) - arrMs) / et.dt));
  st = { altKm: rp - R, iDeg: Math.acos(clampUnit(dot(n0, pole))) * RAD, eMax: Math.max(...et.es.slice(0, n + 1)), lowKm: Math.max(0, et.low.km), lowMs: et.low.ms,
    fallMs, fallDays: fallMs === null ? null : (fallMs - arrMs) / DAY_MS };
  if (stays.size > 200) stays.clear();
  stays.set(key, st);
  return st;
}
export function moonStay(ctx, depMs) {
  const toMs = Math.min(depMs, ctx.arrMs + MOON_STAY_MAX_DAYS * DAY_MS), R = ctx.B.radius;
  if (!(toMs > ctx.arrMs + DAY_MS / 4)) return null;
  const st = moonStayAt(ctx.n0, ctx.pole, ctx.rp, R, ctx.arrMs, toMs, ctx.turned(ctx.n0, toMs).track);
  let safeAltKm;
  if (st.fallMs !== null || st.lowKm < MOON_LOW_KM) {
    safeAltKm = null;
    for (let alt = Math.ceil(st.altKm / 50 + 1e-9) * 50; alt <= st.altKm + 400; alt += 50) {
      const q = moonStayAt(ctx.n0, ctx.pole, R + alt, R, ctx.arrMs, toMs);
      if (q.fallMs === null && q.lowKm >= MOON_LOW_KM) { safeAltKm = alt; break; }
    }
  }
  return { ...st, stayDays: (depMs - ctx.arrMs) / DAY_MS, toDays: (toMs - ctx.arrMs) / DAY_MS, ...(safeAltKm !== undefined ? { safeAltKm } : {}) };
}

// The node of the plane n about the pole, rad, and its mean rate over a
// track from its start to ms (rad/s): the turns at each step summed.
function moonNodeRate(ctx, track, ms) {
  const p = ctx.pole, [f1, f2] = perpBasis(p);
  const nodeOf = (n) => { const q = cross(p, n); return Math.atan2(dot(q, f2), dot(q, f1)); };
  const end = Math.min(track.normals.length - 1, Math.max(1, Math.round((ms - ctx.arrMs) / track.dt)));
  let total = 0, prev = nodeOf(eqjToEcl(track.normals[0]));
  for (let i = 1; i <= end; i++) {
    const q = nodeOf(eqjToEcl(track.normals[i]));
    total += wrapPi(q - prev); prev = q;
  }
  return total / ((end * track.dt) / 1000);
}

// The plane on the day ms for a departure along w (about the planet): for a
// stay of up to 30 days, aimed (the capture is aimed for it); beyond, the
// capture's plane (n0, or the one holding the way in and w) turned by its
// node's rate over the stay, and the cheapest burn from it onto w
// (parkingPlane.js leaveCircularDv). Returns { aimed, stayDays, i, rate,
// angle, dv, extra } (rad, rad/s, km/s), extra over the burn in the plane.
export function planeAt(ctx, ms, w, n0 = null, quick = false) {
  const stayDays = (ms - ctx.arrMs) / DAY_MS, inPlane = X.departureDv(norm(w), ctx.B.mu, ctx.rp);
  const h = n0 ?? cross(ctx.vin, w);
  if (!(norm(h) > 0)) return null;
  const n = unit(h), i = Math.acos(clampUnit(dot(n, ctx.pole)));
  if (ctx.moon) {
    // The Moon: the plane flown through the stay (lunarPlane.js), its node's
    // mean rate over it for the record.
    if (stayDays <= PLANE_AIMED_DAYS) return { aimed: true, stayDays, i, rate: 0, angle: 0, dv: inPlane, extra: 0 };
    if (stayDays > MOON_PLANE_MAX_DAYS) return null;
    const { n1, track } = ctx.turned(n, ms, quick);
    const extra = Math.max(0, leaveCircularDv(n1, ctx.rp, ctx.B.mu, w).dv - inPlane);
    return { aimed: false, stayDays, i, rate: moonNodeRate(ctx, track, ms), angle: planeAngle(n1, w), dv: inPlane + extra, extra, n1 };
  }
  const rate = ctx.factor * nodeRate(ctx.B.mu, ctx.z.j2, ctx.z.rJ2, ctx.rp, 0, i);
  if (stayDays <= PLANE_AIMED_DAYS) return { aimed: true, stayDays, i, rate, angle: 0, dv: inPlane, extra: 0 };
  const n1 = turnPlane(n, ctx.pole, (rate * (ms - ctx.arrMs)) / 1000);
  const extra = Math.max(0, leaveCircularDv(n1, ctx.rp, ctx.B.mu, w).dv - inPlane);
  return { aimed: false, stayDays, i, rate, angle: planeAngle(n1, w), dv: inPlane + extra, extra };
}

const RAD = 180 / Math.PI;
export const planeSummary = (ctx, p) => ({
  priced: true, body: ctx.body, aimed: p.aimed, stayDays: p.stayDays, iDeg: p.i * RAD, rateDegDay: p.rate * DAY * RAD,
  firstOrderDegDay: nodeRate(ctx.B.mu, ctx.z.j2, ctx.z.rJ2, ctx.rp, 0, p.i) * DAY * RAD,
  angleDeg: p.angle * RAD, inPlaneDv: p.dv - p.extra, dv: p.dv, extraDv: p.extra,
  // The capture's plane the price starts from (ecliptic unit normal, the
  // way the craft goes round), the planet's pole and the node's rate
  // (rad/s): the flight's trims at the approach aim the node for them.
  normal: ctx.n0, pole: ctx.pole, rate: p.rate, arrMs: ctx.arrMs,
  // At the Moon the plane is flown, not turned about the pole: the trims at
  // the approach put the capture in the plan's plane itself.
  ...(ctx.moon ? { model: 'moon', iEndDeg: p.n1 ? Math.acos(clampUnit(dot(p.n1, ctx.pole))) * RAD : null } : {}),
});

// For leg k of a solved journey, the extra its departure pays for the
// parking orbit's plane, as a function of a solved leg (another date or
// flight time for it, its arrival kept), or null where the plane is not
// priced. Used by the window strip and the porkchop search.
export function planePricer(sol, k) {
  const ctx = planeContext(sol.stops, sol.legs, k);
  if (!ctx || ctx.why) return null;
  const wOf = ctx.moon ? ctx.wayOut : (L) => L.vinfDep;
  return (L) => { const w = L?.ok ? wOf(L) : null; return w ? planeAt(ctx, L.depMs, w, null, true)?.extra ?? 0 : 0; };
}
