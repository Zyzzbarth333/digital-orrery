// packages/physics/src/journeyOptions.js
//
// What can be changed about a leg, compared (journey.js): each transfer
// that applies to it with its delta-v and dates (legOptions), the best day
// in a moon's stay for its phase (phaseOption) and in a planet's for the
// parking orbit's plane (planeOption); the journey re-timed to an option
// (applyOption), a first guess at a new waypoint's date (defaultArrival),
// and a burn node aimed at its leg's target (aimNode). km, km/s, s; dates
// in Unix ms; ecliptic J2000.

import { lambert } from './orbital.js';
import { nelderMead } from './trajsearch.js';
import * as X from './transfers.js';
import { bodyInfo, relState, legGeometry, isResonant } from './journeyBodies.js';
import { solveLeg, solveCraftLeg, departCost, arriveCost, excessIn, excessOut, resonances, bodyPeriod, biEllipticApoapsis } from './journeyLeg.js';
import { planeContext, planeAt, planePricer, PLANE_WAIT_DAYS } from './journeyPlane.js';
import { solveJourney } from './journeySolve.js';
import { dot, cross, norm, unit, sub, clampUnit } from './vec.js';

const DAY = 86400, DAY_MS = 86400e3, TWO_PI = 2 * Math.PI, RAD = 180 / Math.PI;

// The mean radius of a body's orbit about the leg's central body (or a
// stop's parking orbit when it is the central body itself).
function legRadii(g, P, Q) {
  const r = (b, stop, isEnd) => {
    if (g.kind === 'fromCentral' && !isEnd) return g.A.radius + stop.altKm;
    if (g.kind === 'toCentral' && isEnd) return g.B.radius + stop.altKm;
    const key = isEnd ? g.endB ?? b.key : g.endA ?? b.key;
    return bodyInfo(key).a;
  };
  return [r(g.A, P, false), r(g.B, Q, true)];
}
// The ecliptic longitude of an end about the central body.
const lon = (key, central, ms) => { const s = relState(key, central, ms); return Math.atan2(s.r[1], s.r[0]); };

// Each transfer that applies to leg k, with its delta-v (km/s, every burn
// of the leg; a flyby at either end is the flyby's own), time of flight,
// departure (the window) and arrival:
//   lambert     as scheduled, at the waypoints' dates
//   hohmann     two tangent burns between circular coplanar orbits, at the
//               next window (Curtis 8.13-8.16)
//   bielliptic  three burns via a far apoapsis, flagged where it beats Hohmann
//   planechange Hohmann with the planes' angle split between its burns
//   brokenplane near 180 degrees, where the leg is flown with a deep-space
//               burn: the broken plane, for comparison
//   direct      near 180 degrees (a deep-space burn or a broken plane): the
//               direct arc on one plane, for comparison
//   porkchop    the cheapest departure and flight time near the window
//               (a Lambert grid refined by Nelder-Mead, as trajsearch.js)
//   phasing     an orbit change in the same orbit: to a point leadDeg ahead
//   phase       leaving a moon via its planet: the best day in the stay for
//               the moon's phase
//   assist      for a leg that ends at a flyby: the flyby, not selectable
export function legOptions(journey, k, { search = true } = {}) {
  const sol = solveJourney(journey);
  const P = sol.stops[k], Q = sol.stops[k + 1];
  const g = legGeometry(P.body, Q.body, isResonant(P, Q)), C = bodyInfo(g.central), mu = C.mu;
  const earliest = P.depMs, fixed = P.kind === 'flyby' || P.kind === 'craft';
  const options = [];
  const asIs = sol.legs[k];
  // A leg that leaves a flyby also pays for the flyby that turns the
  // inbound excess velocity onto its own (poweredFlyby), so its options
  // are compared with that included.
  const inbound = k > 0 ? sol.legs[k - 1] : null, PB = bodyInfo(P.body);
  // (About the body flown by: excessIn, excessOut.)
  const vInbound = P.kind === 'flyby' ? excessIn(inbound) : null;
  const joinIn = (L) => (vInbound && excessOut(L)
    ? X.poweredFlyby({ vinfIn: vInbound, vinfOut: excessOut(L), mu: PB.mu, rpMin: PB.radius + (P.altKm ?? 300) }).dv : 0);
  // Leaving a planet's orbit after a long stay, the parking orbit's plane
  // as that day would have it (planePricer); the leg as scheduled has it
  // already.
  const plane = planePricer(sol, k);
  const legDv = (L) => L.depDv + L.arrDv + L.midDv + joinIn(L) + (plane && L !== asIs ? plane(L) : 0);
  // Near 180 degrees the leg is the planner's own choice (a deep-space burn
  // or a broken plane) unless one was chosen by hand (via 'direct',
  // 'brokenplane' or 'deepspace'). Each of the others is listed beside it,
  // and the planner's own choice is listed as 'lambert' (choosing it hands
  // the leg back to the planner), so a choice by hand can always be undone.
  const ms = (x) => `${(x * 1000).toFixed(0)} m/s`;
  const vinIn = vInbound ? norm(vInbound) : null;
  // (From a craft's own state, from where it is.)
  const legVia = (via) => (P.kind === 'craft' && k === 0 ? solveCraftLeg(P, Q, asIs.depMs, asIs.arrMs, { via }) : solveLeg(P, Q, asIs.depMs, asIs.arrMs, { via, vinfIn: vinIn }));
  const byHand = ['direct', 'brokenplane', 'deepspace'].includes(journey.waypoints[k]?.via) ? journey.waypoints[k].via : null;
  const auto = byHand && asIs.ok ? legVia('lambert') : asIs;
  const kindOf = (L) => (!L?.ok ? null : L.deepSpace ? 'deepspace' : L.brokenPlane ? 'brokenplane' : 'direct');
  const ds = asIs.ok ? asIs.deepSpace : null, bpl = asIs.ok ? asIs.brokenPlane : null;
  const near = ds ?? bpl ?? (auto?.ok ? auto.deepSpace ?? auto.brokenPlane : null);
  const directNote = near ? `its plane tilted ${near.directIncDeg?.toFixed(1)}° to the departure's: ill-defined this near 180°, and dear to fly` : null;
  const dsNote = (x) => `${x.angleDeg.toFixed(1)}° round the ${C.name}: ${ms(x.dv)} on ${new Date(x.ms).toISOString().slice(0, 10)}, ${x.heightDeg.toFixed(2)}° off the departure's plane, reshapes the transfer`;
  const bpNote = (x) => `${x.angleDeg.toFixed(1)}° round the ${C.name}: the plane turned ${x.turnDeg.toFixed(2)}° on the way, for ${ms(x.dv)}`;
  if (asIs.ok && g.kind !== 'local') {
    const k0 = near ? kindOf(asIs) : null;
    options.push({ type: byHand ?? 'lambert', name: asIs.resonance ? `As scheduled (resonant ${asIs.resonance.N}:${asIs.resonance.M})` : k0 === 'deepspace' ? 'Deep-space burn, as scheduled' : k0 === 'brokenplane' ? 'Broken plane, as scheduled' : k0 === 'direct' ? 'Direct, one plane, as scheduled' : 'Lambert, as scheduled', dv: legDv(asIs), tofDays: asIs.tofDays, depMs: asIs.depMs, arrMs: asIs.arrMs, revs: asIs.revs, branch: asIs.branch,
      ...(ds ? { note: dsNote(ds) } : bpl ? { note: bpNote(bpl) } : k0 === 'direct' ? { note: directNote } : {}) });
  }
  // The planner's own choice, when the leg was set by hand to another.
  if (byHand && auto?.ok && kindOf(auto) !== kindOf(asIs) && (auto.deepSpace || auto.brokenPlane)) {
    const x = auto.deepSpace ?? auto.brokenPlane;
    options.push({ type: 'lambert', name: auto.deepSpace ? 'Deep-space burn' : 'Broken plane', dv: legDv(auto), tofDays: auto.tofDays, depMs: auto.depMs, arrMs: auto.arrMs, revs: auto.revs, branch: auto.branch, note: `the planner's choice: ${auto.deepSpace ? dsNote(x) : bpNote(x)}` });
  }
  // The broken plane beside a deep-space burn, for comparison.
  const dsAny = ds ?? (auto?.ok ? auto.deepSpace : null);
  if (dsAny && kindOf(asIs) !== 'brokenplane') {
    const B = legVia('brokenplane');
    if (B.ok && B.brokenPlane) {
      const ref = kindOf(asIs) === 'deepspace' ? asIs : auto, d = legDv(B) - legDv(ref), mean = dsAny.brokenMeanDv - dsAny.meanDv;
      options.push({ type: 'brokenplane', name: 'Broken plane', dv: legDv(B), tofDays: B.tofDays, depMs: B.depMs, arrMs: B.arrMs, revs: 0, branch: 'single',
        note: `the plane turned ${B.brokenPlane.turnDeg.toFixed(2)}° on the way, for ${ms(B.brokenPlane.dv)}; ${d >= 0 ? `${ms(d)} dearer` : `${ms(-d)} cheaper on the day, for the ${bodyInfo(P.body).name}'s phase`}${g.viaA || g.viaB ? `, ${ms(mean)} dearer at the mean phase` : ''}` });
    }
  }
  // The direct arc on one plane, for comparison.
  if (near && kindOf(asIs) !== 'direct') {
    const D = legVia('direct');
    if (D.ok) options.push({ type: 'direct', name: 'Direct, one plane', dv: legDv(D), tofDays: D.tofDays, depMs: D.depMs, arrMs: D.arrMs, revs: D.revs, branch: D.branch, note: directNote });
  }

  if (g.kind === 'local') {
    for (const via of ['hohmann', 'bielliptic', ...(((Q.incDeg ?? 0) !== (P.incDeg ?? 0)) ? ['planechange'] : []), ...(Q.altKm === P.altKm && Q.leadDeg ? ['phasing'] : [])]) {
      const L = solveLeg(P, { ...Q, prevIncDeg: P.incDeg ?? 0 }, earliest, earliest, { via });
      if (!L.local) continue;
      const tilted = (Q.incDeg ?? 0) !== (P.incDeg ?? 0) && (via === 'hohmann' || via === 'bielliptic');
      options.push({ type: via, name: { hohmann: 'Hohmann', bielliptic: 'Bi-elliptic', planechange: 'Hohmann with plane change', phasing: `Phasing, ${Q.revs || 1} revolution${(Q.revs || 1) > 1 ? 's' : ''}` }[via], dv: legDv(L), tofDays: L.tofDays, depMs: earliest, arrMs: L.arrMs, ok: L.ok, note: L.error ?? (tilted ? `leaves the ${Math.abs((Q.incDeg ?? 0) - (P.incDeg ?? 0))}° plane change out` : undefined) });
    }
    flagBiElliptic(options);
    return { leg: asIs, options, geometry: g.kind, central: g.central };
  }

  if (g.resonant) {
    // Each resonant ratio open to the flyby's excess speed, costed by the
    // flybys it needs either side (the journey solved with that ratio).
    const vi = excessIn(inbound), vin = vi ? norm(vi) : null;
    const fbCost = (s2) => (s2.flybys[k - 1]?.dv ?? 0) + (s2.flybys[k]?.dv ?? 0);
    for (const r of resonances(P.body, P.depMs, vin).slice(0, 8)) {
      const j2 = { ...journey, waypoints: journey.waypoints.map((x, i) => (i === k ? { ...x, resonance: [r.N, r.M] } : x)) };
      const s2 = solveJourney(j2), L = s2.legs[k];
      if (!L?.ok) continue;
      options.push({ type: 'resonance', name: `Resonant ${r.N}:${r.M}`, dv: L.depDv + L.arrDv + fbCost(s2), tofDays: L.tofDays, depMs: L.depMs, arrMs: L.arrMs, resonance: [r.N, r.M], note: `${r.N} of ${bodyInfo(P.body).name}'s orbits, ${r.M} of the craft's; the flybys either side ${(fbCost(s2) * 1000).toFixed(0)} m/s` });
    }
    const fb = sol.flybys[k];
    if (fb) options.push(assistOption(fb, Q));
    return { leg: asIs, options, geometry: 'resonant', central: g.central };
  }
  const [r1, r2] = legRadii(g, P, Q);
  const vinfCosts = (v1, v2) => {
    const A = g.kind === 'fromCentral' ? null : g.A, B = g.kind === 'toCentral' ? null : g.B;
    const d = A ? departCost(P, v1, A, g.viaA) : v1;
    const a = B ? arriveCost(Q, v2, B, g.viaB) : (Q.kind === 'land' && C.atmosphere ? 0 : v2);
    return d + a;
  };
  // Hohmann, ideal: circular coplanar orbits at the mean radii.
  const h = X.hohmannCircular(mu, r1, r2), win = X.hohmannWindow(mu, r1, r2);
  let wait = 0, windowNote = 'any day: where in the parking orbit it burns sets the aim';
  if (g.kind === 'between') {
    wait = X.windowWait(lon(g.endB, g.central, earliest) - lon(g.endA, g.central, earliest), win.phase0, win.n1, win.n2);
    windowNote = null;
  }
  const hDep = earliest + wait * 1000;
  options.push({ type: 'hohmann', name: 'Hohmann', ideal: true, dv: vinfCosts(h.dv1, h.dv2), tofDays: h.tof / DAY, depMs: hDep, arrMs: hDep + h.tof * 1000, windowNote, unreachable: fixed && wait > DAY, synodicDays: g.kind === 'between' ? win.synodic / DAY : null });

  // Bi-elliptic, ideal, at its own window (the target must come round to
  // the departure's longitude: it flies a full turn).
  if (g.kind === 'between' || g.kind === 'fromCentral' || g.kind === 'toCentral') {
    const rB = biEllipticApoapsis(g.central, r1, r2);
    if (rB > Math.max(r1, r2)) {
      const b = X.biElliptic(mu, r1, rB, r2);
      let bw = 0;
      if (g.kind === 'between') bw = X.windowWait(lon(g.endB, g.central, earliest) - lon(g.endA, g.central, earliest), ((-win.n2 * b.tof) % TWO_PI + TWO_PI) % TWO_PI, win.n1, win.n2);
      const bDep = earliest + bw * 1000;
      options.push({ type: 'bielliptic', name: 'Bi-elliptic', ideal: true, dv: vinfCosts(b.dv1, b.dv3) + b.dv2, tofDays: b.tof / DAY, depMs: bDep, arrMs: bDep + b.tof * 1000, rB, unreachable: fixed && bw > DAY, flyable: g.kind === 'between' });
    }
  }

  // The planes: the angle between the two orbits (or the parking orbit and
  // the moon's), split between the Hohmann burns where it costs least.
  if (g.kind === 'between') {
    const a = relState(g.endA, g.central, earliest), b = relState(g.endB, g.central, earliest);
    const di = Math.acos(clampUnit(dot(unit(cross(a.r, a.v)), unit(cross(b.r, b.v)))));
    if (di > 1e-4) {
      const pc = X.hohmannPlaneChange(mu, r1, r2, di);
      options.push({ type: 'planechange', name: 'Hohmann with plane change', ideal: true, dv: vinfCosts(pc.dv1, pc.dv2), tofDays: pc.tof / DAY, depMs: hDep, arrMs: hDep + pc.tof * 1000, note: `${(di * 180 / Math.PI).toFixed(2)}° between the orbits: ${(pc.split * 180 / Math.PI).toFixed(2)}° at departure, the rest on arrival`, unreachable: fixed && wait > DAY });
    }
  }

  // The porkchop optimum: a grid of departure (from the earliest, across a
  // synodic period, or fixed after a flyby) by flight time (0.5 to 1.6 of
  // Hohmann's), then Nelder-Mead from the best cell.
  if (search) {
    // (Leaving a moon via its planet, a departure every day: its phase
    // ripples the price over a month.)
    const span = g.kind === 'between' ? Math.min(win.synodic / DAY, 800) : 30;
    // (From a parking orbit the plan has captured into, where the craft is
    // on it sets the price: a departure every sixth of a turn.)
    const parkedN = P.parked ? Math.min(2000, Math.ceil((span * DAY) / (X.orbitPeriod(mu, P.parked.rc) / 6))) : null;
    const tH = h.tof / DAY, o = porkchopSearch(P, Q, g, earliest, fixed, tH * 0.5, tH * 1.6, legDv, span, parkedN ?? (g.viaA || g.viaB ? Math.ceil(span) : null));
    if (o) options.push(o);
  }

  // Leaving a moon via its planet: the best day in the stay for the moon's
  // phase (phaseOption).
  if (search) { const o = phaseOption(journey, k, { sol, legDv }); if (o) options.push(o); }
  // Leaving a planet's orbit after a long stay: the day its plane holds the
  // way out (planeOption).
  if (search) { const o = planeOption(journey, k, { sol }); if (o) options.push(o); }

  // The assist at a flyby this leg ends in.
  const fb = sol.flybys[k];
  if (fb) options.push(assistOption(fb, Q));

  flagBiElliptic(options);
  return { leg: asIs, options, geometry: g.kind, central: g.central };
}

// Leaving a moon for another planet, the price swings with the moon's phase
// over a month (where the moon is, and which way it is going, against the
// way out), so the best day to leave in the stay: from the arrival (or the
// start date) to the planned departure, or a whole turn of the moon if the
// stay is shorter, every day's best flight time (the porkchop search over
// that span). Returns the option, or null for a leg that does not leave a
// moon via its planet or whose departure is fixed.
export function phaseOption(journey, k, { sol = null, legDv = null } = {}) {
  sol ??= solveJourney(journey);
  const P = sol.stops[k], Q = sol.stops[k + 1];
  if (!P || !Q || P.kind === 'flyby' || P.kind === 'craft') return null;
  const g = legGeometry(P.body, Q.body, isResonant(P, Q));
  if (g.kind !== 'between' || !g.viaA || g.resonant) return null;
  const C = bodyInfo(g.central), [r1, r2] = legRadii(g, P, Q), tH = X.hohmannCircular(C.mu, r1, r2).tof / DAY;
  const from = k === 0 ? P.depMs : P.arrMs, month = bodyPeriod(P.body, g.A.parent, from) / DAY;
  const span = Math.max((P.depMs - from) / DAY_MS, month);
  const dvOf = legDv ?? ((L) => L.depDv + L.arrDv + L.midDv);
  const o = porkchopSearch(P, Q, g, from, false, tH * 0.5, tH * 1.6, dvOf, span, Math.ceil(span * 2));
  if (!o) return null;
  const L = solveLeg(P, Q, o.depMs, o.arrMs, { maxRevs: 1, revs: o.revs, branch: o.branch });
  const name = bodyInfo(P.body).name, d = Math.round((o.depMs - P.depMs) / DAY_MS);
  return { ...o, type: 'phase', name: `Best phase of the ${name === 'Moon' ? 'Moon' : name}`, depDv: L.ok ? L.depDv : null, moonAngleDeg: L.moonDep?.angleDeg ?? null,
    note: `leave ${d === 0 ? 'as planned' : d > 0 ? `${d} d later` : `${-d} d earlier`}: ${name}'s velocity ${L.moonDep ? L.moonDep.angleDeg.toFixed(0) : '?'}° off the way out` };
}
const assistOption = (fb, Q) => ({ type: 'assist', name: `Gravity assist at ${bodyInfo(Q.body).name}`, selectable: false, dv: fb.dv, gain: fb.gain, delta: fb.delta, rp: fb.rp, bT: fb.bT, bR: fb.bR, tooTight: fb.tooTight, vinf: fb.vinf, about: fb.about });

// A grid of departure (span days from the earliest; none if fixed) by
// flight time (tMin to tMax days), then Nelder-Mead from the best cell.
// (The grid and the search price a leg near 180 degrees on its broken
// plane, a fortieth of the cost; the optimum found is priced with its
// deep-space burn.)
function porkchopSearch(P, Q, g, earliest, fixed, tMin, tMax, legDv, span = 0, nDep = null) {
  const legAt = (dep, tofD, dsm = false) => solveLeg(P, Q, dep, dep + tofD * DAY_MS, { maxRevs: g.kind === 'between' ? 1 : 0, dsm });
  const f = (dep, tofD) => { if (!(tofD > 0.5) || dep < earliest || dep > earliest + span * DAY_MS + 1) return Infinity; const L = legAt(dep, tofD); return L.ok ? legDv(L) : Infinity; };
  if (fixed) span = 0;
  const nD = span > 0 ? (nDep ?? (g.kind === 'between' ? 28 : 10)) : 1, nT = g.kind === 'between' ? 24 : 10;
  let best = null;
  for (let i = 0; i < nD; i++) for (let j = 0; j < nT; j++) {
    const dep = earliest + (nD > 1 ? (span * i) / (nD - 1) : 0) * DAY_MS, tofD = tMin + ((tMax - tMin) * j) / (nT - 1);
    const v = f(dep, tofD);
    if (v < (best?.v ?? Infinity)) best = { dep, tofD, v };
  }
  if (!best) return null;
  const dT = (tMax - tMin) / nT;
  const p = nD === 1 ? nelderMead(([t]) => f(earliest, t), [best.tofD], [dT]) : nelderMead(([d, t]) => f(d * DAY_MS, t), [best.dep / DAY_MS, best.tofD], [span / nD, dT]);
  const dep = nD === 1 ? earliest : p[0] * DAY_MS, tofD = nD === 1 ? p[0] : p[1];
  const L = legAt(dep, tofD, true);
  return L.ok ? { type: 'porkchop', name: 'Porkchop optimum', dv: legDv(L), tofDays: tofD, depMs: dep, arrMs: dep + tofD * DAY_MS, revs: L.revs, branch: L.branch } : null;
}

function flagBiElliptic(options) {
  const h = options.find((o) => o.type === 'hohmann'), b = options.find((o) => o.type === 'bielliptic');
  if (h && b) b.beatsHohmann = b.dv < h.dv;
}

// The journey re-timed to option o for leg k: the leg's departure moves to
// the option's (the previous stay, or the start, takes up the difference),
// its arrival to the option's, and every later waypoint keeps its spacing.
export function applyOption(journey, k, o) {
  const j = { start: { ...journey.start }, waypoints: journey.waypoints.map((w) => ({ ...w })) };
  const w = j.waypoints[k];
  w.via = o.type === 'porkchop' || o.type === 'phase' || o.type === 'plane' || o.type === 'hohmann' || o.type === 'planechange' || o.type === 'resonance' ? 'lambert' : o.type;
  if (o.type === 'resonance') w.resonance = o.resonance;
  w.chosen = o.type;
  w.revs = o.revs; w.branch = o.branch;
  if (o.type === 'lambert' || o.type === 'direct' || o.type === 'brokenplane' || o.type === 'deepspace') return j;
  const sol = solveJourney(journey), P = sol.stops[k];
  if (k === 0) j.start.dateMs = o.depMs;
  else if (P.kind !== 'flyby') j.waypoints[k - 1].stayDays = Math.max(0, (o.depMs - P.arrMs) / DAY_MS);
  const shift = o.arrMs - sol.stops[k + 1].arrMs;
  for (let i = k; i < j.waypoints.length; i++) j.waypoints[i].dateMs = sol.stops[i + 1].arrMs + shift;
  return j;
}

// A first guess at the arrival date of a waypoint added after stop P: its
// departure plus the Hohmann time between the two orbits.
export function defaultArrival(P, body, altKm = 300, kind = 'orbit') {
  const g = legGeometry(P.body, body, isResonant(P, { body, kind })), mu = bodyInfo(g.central).mu;
  if (g.resonant) return P.depMs + X.orbitPeriod(mu, g.A.a) * 1000;
  const Q = { body, altKm, kind: 'orbit' };
  const [r1, r2] = g.kind === 'local' ? [g.A.radius + P.altKm, g.A.radius + altKm] : legRadii(g, P, Q);
  return P.depMs + X.hohmannCircular(mu, r1, r2).tof * 1000;
}

// Leaving a planet's orbit after a stay of more than 30 days, the day near
// the planned one (up to 30 days either side, in half days, the arrival
// kept) when the leg costs least with the plane as the stay would turn it
// (a later departure is a longer stay, and the capture holds that day's way
// out); and what the flight does as planned: from the capture's plane,
// waiting (up to 30 days) for the cheapest moment, the cheapest half day
// refined within half a day either side, where it saves more than 2 %, as
// the flight does (journeyEvents.js depart). Returns the option (type 'plane'),
// or null where the plane is not priced or the capture is aimed for it.
export function planeOption(journey, k, { sol = null } = {}) {
  sol ??= solveJourney(journey);
  const S = sol.stops, L = sol.legs[k], P = S[k], Q = S[k + 1];
  if (!L?.plane?.priced || L.plane.aimed) return null;
  const ctx = planeContext(S, sol.legs, k);
  if (!ctx || ctx.why) return null;
  const legAt = (ms) => solveLeg(P, Q, ms, Q.arrMs), wOf = ctx.moon ? ctx.wayOut : (Lx) => Lx.vinfDep;
  // As planned: the flight's wait, the cheapest of the half days, refined
  // by golden section within half a day either side, taken where it saves
  // more than 2 % on the planned day's burn.
  const waitAt = (h) => {
    const ms = L.depMs + h * DAY_MS, Lh = legAt(ms), p = Lh.ok && wOf(Lh) ? planeAt(ctx, ms, wOf(Lh), ctx.n0) : null;
    return p ? { ms, waitDays: h, dv: p.dv, angleDeg: p.angle * RAD } : null;
  };
  const onDay = { ms: L.depMs, waitDays: 0, dv: L.plane.dv, angleDeg: L.plane.angleDeg };
  let flight = onDay;
  // (Leaving the Moon for another planet, via the Earth, the flight does
  // not wait: journeyPlan.js.)
  for (let h = 0.5; h <= (ctx.via ? 0 : PLANE_WAIT_DAYS); h += 0.5) { const q = waitAt(h); if (q && q.dv < flight.dv) flight = q; }
  if (flight.dv < onDay.dv * 0.98) {
    const g = (Math.sqrt(5) - 1) / 2, f = (h) => waitAt(h)?.dv ?? Infinity;
    let a = Math.max(0, flight.waitDays - 0.5), b = Math.min(PLANE_WAIT_DAYS, flight.waitDays + 0.5), c1 = b - g * (b - a), c2 = a + g * (b - a), f1 = f(c1), f2 = f(c2);
    for (let i = 0; i < 16; i++) {
      if (f1 < f2) { b = c2; c2 = c1; f2 = f1; c1 = b - g * (b - a); f1 = f(c1); } else { a = c1; c1 = c2; f1 = f2; c2 = a + g * (b - a); f2 = f(c2); }
    }
    const q = waitAt((a + b) / 2);
    if (q && q.dv < flight.dv) flight = q;
  } else flight = onDay;
  // Re-timed: the best day either side. (At the Moon, the days scanned
  // with the quick plane, every day's own capture plane its own trial, and
  // the three cheapest priced again in the whole field.)
  let best = null;
  const lo = Math.max(-PLANE_WAIT_DAYS, -Math.floor(((L.depMs - P.arrMs) / DAY_MS) * 2) / 2), seen = [];
  const priceAt = (d, quick) => {
    const ms = L.depMs + d * DAY_MS, Ld = d === 0 ? null : legAt(ms);
    if (Ld && !Ld.ok) return null;
    const p = d === 0 && !quick ? { dv: L.plane.dv, angle: L.plane.angleDeg / RAD, extra: L.plane.extraDv, aimed: false } : wOf(Ld ?? L) ? planeAt(ctx, ms, wOf(Ld ?? L), null, quick) : null;
    if (!p) return null;
    const dv = d === 0 && !quick ? L.depDv + L.arrDv + L.midDv : (Ld ?? L).depDv - (d === 0 ? L.plane.extraDv : 0) + p.extra + (Ld ?? L).arrDv + (Ld ?? L).midDv;
    return { d, ms, dv, depDv: dv - (Ld ?? L).arrDv - (Ld ?? L).midDv, angleDeg: p.angle * RAD, aimed: p.aimed };
  };
  for (let d = lo; d <= PLANE_WAIT_DAYS; d += 0.5) {
    const q = priceAt(d, !!ctx.moon);
    if (q) seen.push(q);
  }
  if (ctx.moon) {
    seen.sort((x, y) => x.dv - y.dv);
    for (const q of [...seen.slice(0, 3).map((x) => x.d), 0]) { const r = priceAt(q, false); if (r && (!best || r.dv < best.dv - 1e-9)) best = r; }
  } else for (const q of seen) if (!best || q.dv < best.dv - 1e-9) best = q;
  if (!best) return null;
  const name = bodyInfo(P.body).name;
  return {
    type: 'plane', name: `The orbit's plane at ${name}`, dv: best.dv, depDv: best.depDv, tofDays: (Q.arrMs - best.ms) / DAY_MS, depMs: best.ms, arrMs: Q.arrMs,
    waitDays: best.d, angleDeg: best.angleDeg, aimed: best.aimed, flight,
    note: `leave ${best.d === 0 ? 'as planned' : best.d > 0 ? `${best.d} d later` : `${-best.d} d earlier`}: the plane ${best.aimed ? 'aimed for it at the capture' : `${best.angleDeg.toFixed(1)}° off the way out`} (on the planned day ${L.plane.angleDeg.toFixed(1)}°)`,
  };
}

// The burn at node id that brings leg k's free arc to its target at the
// arrival date (Lambert's arc from the node's place): the journey with that
// node's prograde, normal and radial set. Later nodes on the leg are left
// as they are, so it aims the last one best.
export function aimNode(journey, k, id) {
  const sol = solveJourney(journey), leg = sol.legs[k];
  const n = leg?.nodes?.find((x) => x.id === id);
  if (!n) return journey;
  // (On a leg of two arcs, a node before the break aims at the break point,
  // from where the burn there takes the craft on.)
  const brk = !!leg.mid && n.ms < leg.mid.ms;
  const plan = brk ? solveJourney({ ...journey, waypoints: journey.waypoints.map((x, i) => (i === k ? { ...x, nodes: [] } : x)) }).legs[k] : null;
  const atEnd = relState(leg.endB ?? leg.to, leg.central, leg.arrMs), target = brk ? plan.mid.r : leg.ringArr ?? atEnd.r;
  const s = lambert(n.r, target, ((brk ? plan.mid.ms : leg.arrMs) - n.ms) / 1000, bodyInfo(leg.central).mu, true);
  if (!s) return journey;
  const d = sub(s.v1, n.v);
  const w = journey.waypoints[k];
  return { ...journey, waypoints: journey.waypoints.map((x, i) => (i === k ? { ...w, nodes: (w.nodes ?? []).map((m) => (m.id === id ? { ...m, pro: dot(d, n.frame.T), nor: dot(d, n.frame.N), rad: dot(d, n.frame.R) } : m)) } : x)) };
}
