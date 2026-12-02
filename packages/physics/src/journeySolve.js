// packages/physics/src/journeySolve.js
//
// The journey solved (journey.js): every leg at the waypoints' dates
// (journeyLeg.js), the resonant returns' clock angles, the legs shaped by
// burn nodes or a flyby aimed by hand, the parking orbits' planes
// (journeyPlane.js), the flybys that join the legs, and the burns and
// credits in order; and from a solution, why a leg's window opens when it
// does (legPhase). km, km/s, s; dates in Unix ms; ecliptic J2000.

import { propagate } from './orbital.js';
import * as X from './transfers.js';
import { bodyInfo, sphereOfInfluence, relState, legGeometry } from './journeyBodies.js';
import { solveLeg, solveCraftLeg, arriveCost, moonAt, excessIn, excessOut } from './journeyLeg.js';
import { parkedContext, planeContext, moonStay, planeAt, planeSummary, MOON_PLANE_MAX_DAYS } from './journeyPlane.js';
import { descentNote, ascentNote, entryNote, assistNote, poweredNote } from './journeyLedger.js';
import { dot, cross, norm, unit, add, sub, scale } from './vec.js';

const DAY = 86400, DAY_MS = 86400e3, TWO_PI = 2 * Math.PI;
const Z = [0, 0, 1];

// The journey's stops: the start, then each waypoint, with the dates it is
// reached and left (a flyby's the same).
const stops = (j) => {
  const s0 = { body: j.start.body, kind: j.start.kind === 'craft' ? 'craft' : 'orbit', altKm: j.start.altKm ?? 200, arrMs: j.start.dateMs, depMs: j.start.dateMs, incDeg: j.start.incDeg ?? 0, state: j.start.state };
  const out = [s0];
  for (const w of j.waypoints) {
    const prev = out[out.length - 1];
    out.push({ ...w, arrMs: w.dateMs, depMs: w.dateMs + (w.kind === 'flyby' ? 0 : (w.stayDays ?? 0) * DAY_MS), prevIncDeg: prev.incDeg ?? 0 });
  }
  return out;
};

// Solve every leg at the waypoints' dates and join them: a flyby between
// two legs is the powered flyby that turns one leg's arrival excess
// velocity into the next one's departure (unpowered if they match).
// Local legs (an orbit change) set their own arrival; later dates keep
// their spacing from it.
export function solveJourney(journey, { maxRevs = 0 } = {}) {
  const S = stops(journey);
  const legs = [], burns = [], flybys = [];
  let shift = 0;
  for (let k = 1; k < S.length; k++) {
    const P = S[k - 1], Q = S[k];
    Q.arrMs += shift; Q.depMs += shift;
    const w = journey.waypoints[k - 1];
    // A stay in a planet's orbit before its moon: where the craft is on it
    // (P.parked, set only there).
    const parked = parkedContext(S, legs, k - 1);
    if (parked) P.parked = parked;
    let leg;
    if (P.kind === 'craft' && k === 1) leg = solveCraftLeg(P, Q, P.depMs, Q.arrMs, { via: w.via ?? 'lambert', revs: w.revs });
    else {
      // (At a flyby, the excess speed about the body flown by: about a moon
      // reached via its planet, the moon's.)
      const prev = legs[k - 2], vin = P.kind === 'flyby' ? excessIn(prev) : null, vinfIn = vin ? norm(vin) : null;
      leg = solveLeg(P, Q, P.depMs, Q.arrMs, { via: w.via ?? 'lambert', revs: w.revs, branch: w.branch, maxRevs, vinfIn, resonance: w.resonance ?? null });
    }
    if ((leg.geometry === 'local' || leg.resonance) && leg.ok) {
      const d = leg.arrMs - Q.arrMs;
      Q.arrMs += d; Q.depMs += d; shift += d;
    }
    leg.index = k - 1;
    legs.push(leg);
  }
  // Resonant returns: the clock angle that makes the flybys either side
  // cheapest, with the excess speed of the flyby it leaves (or, leaving an
  // orbit, of the flyby it returns to).
  for (let k = 1; k < S.length; k++) {
    const leg = legs[k - 1];
    if (!leg.ok || !leg.resonance) continue;
    const P = S[k - 1], Q = S[k], w = journey.waypoints[k - 1];
    const vinIn = P.kind === 'flyby' ? excessIn(legs[k - 2]) : null;
    const vOut = Q.kind === 'flyby' ? excessOut(legs[k]) : null;
    const mag = vinIn ? norm(vinIn) : vOut ? norm(vOut) : leg.resonance.vinf;
    const B = bodyInfo(P.body), rpMin = B.radius + ((P.kind === 'flyby' ? P.altKm : Q.altKm) ?? 300);
    const at = (phi) => solveLeg(P, Q, P.depMs, Q.arrMs, { resonance: [leg.resonance.N, leg.resonance.M], vinfIn: mag, resonantPhi: phi });
    const cost = (L) => !L.ok ? Infinity
      : (vinIn ? X.poweredFlyby({ vinfIn: vinIn, vinfOut: L.vinfDep, mu: B.mu, rpMin: B.radius + (P.altKm ?? 300) }).dv : L.depDv)
        + (vOut ? X.poweredFlyby({ vinfIn: L.vinfArr, vinfOut: vOut, mu: B.mu, rpMin: B.radius + (Q.altKm ?? 300) }).dv : L.arrDv);
    let bi = 0, bv = Infinity;
    for (let i = 0; i < 72; i++) { const c = cost(at((2 * Math.PI * i) / 72)); if (c < bv) { bv = c; bi = i; } }
    let lo = (2 * Math.PI * (bi - 1)) / 72, hi = (2 * Math.PI * (bi + 1)) / 72;
    const gr = (Math.sqrt(5) - 1) / 2;
    for (let i = 0; i < 40; i++) { const c = hi - gr * (hi - lo), d = lo + gr * (hi - lo); if (cost(at(c)) < cost(at(d))) hi = d; else lo = c; }
    const L = at(w.resonantPhi ?? (lo + hi) / 2);
    if (L.ok) legs[k - 1] = { ...L, index: k - 1 };
    void rpMin;
  }
  // Shaped legs: burn nodes along a leg, or a flyby aimed by hand before
  // it, fly it free from there (shapeLeg).
  const aimed = [];
  for (let k = 1; k < S.length; k++) {
    const leg = legs[k - 1], w = journey.waypoints[k - 1], P = S[k - 1];
    const pw = k > 1 ? journey.waypoints[k - 2] : null;
    // (A leg that stays in a moon's planet's system leaves the moon with its
    // own excess about it, so the flyby aimed there turns the excess about
    // the moon, excessIn. One that leaves the moon via its planet would need
    // the excess about the planet the turned one gives, not worked out
    // here: it turns the planet's, as before.)
    const vinA = leg.moonDep ? legs[k - 2]?.ok && legs[k - 2].vinfArr : excessIn(legs[k - 2]);
    const from = P.kind === 'flyby' && pw?.aim && vinA ? { vinfIn: vinA, aim: pw.aim } : null;
    if (leg.ok && leg.geometry !== 'local' && leg.geometry !== 'craft' && (from || w.nodes?.length)) {
      const sh = shapeLeg(leg, S[k], w.nodes ?? [], from);
      legs[k - 1] = sh.leg;
      if (sh.flyby) aimed[k - 2] = sh.flyby;
    }
  }
  // The parking orbit's plane: a stay turns it, and the departure pays to
  // leave out of it (planeAt).
  for (let k = 1; k < legs.length; k++) {
    const ctx = planeContext(S, legs, k), L = legs[k];
    if (!ctx) continue;
    const stayDays = (L.depMs - S[k].arrMs) / DAY_MS;
    if (ctx.why) { L.plane = { priced: false, why: ctx.why, stayDays }; continue; }
    if (ctx.moon) L.stayOrbit = moonStay(ctx, L.depMs);
    if (ctx.moon && stayDays > MOON_PLANE_MAX_DAYS) { L.plane = { priced: false, why: `over ${MOON_PLANE_MAX_DAYS} days in lunar orbit the eccentricity the Moon's field raises turns the plane too, and a low orbit may fall`, stayDays }; continue; }
    const w = ctx.moon ? ctx.wayOut(L) : L.vinfDep, p = w ? planeAt(ctx, L.depMs, w) : null;
    if (!p) continue;
    L.plane = planeSummary(ctx, p);
    L.depDv += p.extra;
  }
  // Flybys: the turn between the legs either side, of the excess
  // velocities about the body flown by (excessIn, excessOut: about a moon
  // reached or left via its planet, the moon's, as the flight aims it).
  // about: the body the gain changes the orbit about, the Sun for a
  // planet, the planet for its moon.
  for (let k = 1; k < S.length; k++) {
    const Q = S[k];
    if (Q.kind !== 'flyby') continue;
    const inLeg = legs[k - 1], outLeg = legs[k];
    const B = bodyInfo(Q.body), rpMin = B.radius + (Q.altKm ?? 300), about = B.parent ?? 'sun';
    const vin = excessIn(inLeg), vout = excessOut(outLeg);
    if (!vin) continue;
    if (aimed[k - 1]) flybys[k - 1] = { ...aimed[k - 1], body: Q.body, about, ms: Q.arrMs, vinf: norm(vin) };
    else if (vout) {
      const f = X.poweredFlyby({ vinfIn: vin, vinfOut: vout, mu: B.mu, rpMin });
      flybys[k - 1] = { ...f, body: Q.body, about, ms: Q.arrMs, vinf: norm(vin), vinfOut: norm(vout) };
    } else {
      // The last stop, or a flyby before a free leg: unpowered at the
      // given altitude, the turn about the ecliptic-most axis.
      const n = unit(sub(Z, scale(unit(vin), dot(Z, unit(vin)))));
      const f = X.flyby({ vinfIn: vin, mu: B.mu, rp: rpMin, normal: n });
      const b = X.bPlane(vin, f.vinfOut, rpMin, B.mu);
      flybys[k - 1] = { delta: f.delta, rp: rpMin, dv: 0, periapsisDv: 0, steerDv: 0, gain: f.gain, bT: b.bT, bR: b.bR, aim: f.aim, body: Q.body, about, ms: Q.arrMs, vinf: norm(vin), unpoweredOnly: true };
    }
  }
  // The burns, in order.
  for (const leg of legs) {
    if (!leg.ok) continue;
    const P = S[leg.index], Q = S[leg.index + 1];
    const name = (k) => bodyInfo(k).name;
    const deorbit = leg.geometry === 'local' && Q.kind === 'land' && bodyInfo(Q.body).atmosphere && P.kind !== 'land';
    if (leg.depDv > 0) burns.push({ ms: leg.depMs, body: P.body, dv: leg.depDv, kind: P.kind === 'land' ? 'ascend' : 'depart', label: `${P.kind === 'land' ? 'Lift off from' : deorbit ? 'Deorbit at' : 'Leave'} ${name(P.body)}`, leg: leg.index,
      ...(P.kind === 'land' ? { note: ascentNote(leg, P) } : deorbit ? { note: `lowers the periapsis to ${Math.round(Q.altKm)} km, into the air, for the entry` } : {}) });
    if (leg.midDv > 0) burns.push({ ms: leg.mid?.ms ?? (leg.arcs[1]?.t1 ?? leg.depMs), body: leg.central, dv: leg.midDv, kind: 'mid', label: leg.geometry === 'local' ? 'Transfer burn' : leg.deepSpace ? 'Deep-space burn' : leg.brokenPlane ? 'Plane change' : 'Apoapsis burn', leg: leg.index });
    for (const n of leg.nodes ?? []) if (n.dv > 0) burns.push({ ms: n.ms, body: leg.central, dv: n.dv, kind: 'node', label: 'Node burn', leg: leg.index, node: n.id });
    const fb = flybys[leg.index];
    if (fb && fb.dv > 0) burns.push({ ms: fb.ms, body: Q.body, dv: fb.dv, kind: 'flyby', label: `Powered flyby of ${name(Q.body)}`, leg: leg.index, note: poweredNote(fb, Q) });
    if (leg.arrDv > 0) burns.push({ ms: leg.arrMs, body: Q.body, dv: leg.arrDv, kind: Q.kind === 'land' ? 'land' : 'capture', label: `${Q.kind === 'land' ? 'Land on' : leg.geometry === 'local' ? 'Circularise at' : 'Capture at'} ${name(Q.body)}`, leg: leg.index, ...(Q.kind === 'land' ? { note: descentNote(leg, Q) } : {}) });
  }
  // What costs nothing: each flyby's gravity assist, credited, and each
  // landing through an atmosphere (credits; ledgerLines puts them among
  // the burns).
  const credits = [];
  for (const leg of legs) {
    if (!leg.ok) continue;
    const Q = S[leg.index + 1], fb = flybys[leg.index], B = bodyInfo(Q.body);
    if (fb) credits.push({ ms: fb.ms, body: Q.body, kind: 'assist', dv: 0, gainDv: fb.gain, about: fb.about, creditDv: Math.max(0, fb.gain - fb.dv), label: `Gravity assist at ${B.name}`, leg: leg.index, note: assistNote(fb) });
    if (Q.kind === 'land' && B.atmosphere) credits.push({ ms: leg.arrMs, body: Q.body, kind: 'entry', dv: 0, label: `Land on ${B.name}`, leg: leg.index, note: entryNote(leg, Q, B) });
  }
  const totalDv = burns.reduce((a, b) => a + b.dv, 0);
  const end = S[S.length - 1];
  return {
    stops: S, legs, flybys, burns, credits, totalDv, creditDv: credits.reduce((a, c) => a + (c.creditDv ?? 0), 0),
    startMs: S[0].depMs, endMs: end.arrMs, durationDays: (end.arrMs - S[0].depMs) / DAY_MS,
    ok: legs.every((l) => l.ok),
  };
}

// ---------------- why a window opens: the phase angle ----------------

// For a leg between two bodies about one central body (two planets about
// the Sun; a moon's leg to a planet, from its planet), where the target
// stands against the body left on the day of departure, and where a
// Hohmann transfer would want it [1, Sec. 8.3]: on circular coplanar
// orbits of the bodies' mean distances, the transfer takes
// t_H = pi sqrt(((a_A + a_B) / 2)^3 / mu), the target moves n_B t_H in
// that time, and it must lead by phi_H = pi - n_B t_H to be there when the
// craft arrives. The same lead comes round once a synodic period,
// 1 / |1 / T_A - 1 / T_B|. A window opens near the day the real lead
// passes phi_H. Angles are measured in the ecliptic, prograde (about +z),
// in degrees, from -180 to 180; positive: the target ahead.
// Returns null for a leg that has no such geometry (an orbit change, a
// planet to its own moon, a resonant return, a craft's leg).
export function legPhase(sol, k) {
  const L = sol.legs[k];
  if (!L?.ok || L.geometry !== 'between' || L.resonance || !L.endA || !L.endB || L.endA === L.endB) return null;
  const A = bodyInfo(L.endA), B = bodyInfo(L.endB), mu = bodyInfo(L.central).mu;
  if (!A.a || !B.a) return null;
  const lon = (key, ms) => { const r = relState(key, L.central, ms).r; return Math.atan2(r[1], r[0]); };
  const wrap = (x) => { let d = x % TWO_PI; if (d > Math.PI) d -= TWO_PI; if (d <= -Math.PI) d += TWO_PI; return d; };
  const DEG = 180 / Math.PI;
  const TA = TWO_PI * Math.sqrt(A.a ** 3 / mu), TB = TWO_PI * Math.sqrt(B.a ** 3 / mu);
  const tH = Math.PI * Math.sqrt(((A.a + B.a) / 2) ** 3 / mu);
  const leadDeg = wrap(lon(L.endB, L.depMs) - lon(L.endA, L.depMs)) * DEG;
  const hohmannDeg = wrap(Math.PI - (TWO_PI / TB) * tH) * DEG;
  const synodicDays = Math.abs(TA - TB) > 1 ? 1 / Math.abs(1 / TA - 1 / TB) / DAY : null;
  return {
    leg: k, from: L.endA, to: L.endB, central: L.central, depMs: L.depMs, arrMs: L.arrMs,
    leadDeg, hohmannDeg, hohmannDays: tH / DAY, synodicDays,
    // How far round the central body the target moves in the flight, and
    // how far the craft goes (the transfer angle).
    targetMovesDeg: (((lon(L.endB, L.arrMs) - lon(L.endB, L.depMs)) % TWO_PI + TWO_PI) % TWO_PI) * DEG,
    transferDeg: L.transferDeg ?? null,
  };
}

// ---------------- shaping a leg: burn nodes and an aimed flyby ----------------

// The local frame of a state about a central body: prograde along v, normal
// along r x v, radial out (prograde x normal), as craft.js's manoeuvre
// nodes are.
export function nodeFrame(r, v) {
  const T = unit(v), N = unit(cross(r, v));
  return { T, N, R: cross(T, N) };
}

// A leg flown free instead of by Lambert's arc: from its departure (the
// planned arc's velocity, or, after a flyby aimed by hand, the flyby's own
// outgoing velocity), two-body about the central body, with each node's
// burn (prograde, normal, radial km/s) at its time. A leg of two arcs (a
// deep-space burn, a broken plane, or a bi-elliptic leg) keeps its burn at
// the break: there
// the craft is put on the planned second arc's velocity, whatever it came
// in with, so the burn costs what the nodes before it left it to do. It
// arrives where it arrives: the miss from the target at the arrival date
// is kept, and the arrival is costed with the velocity it has. Returns the
// new leg, and the aimed flyby (its turn, periapsis and aim) when there is
// one.
export function shapeLeg(leg, Q, nodes, from = null) {
  const mu = bodyInfo(leg.central).mu;
  const out = { ...leg, arcs: [], nodes: [] };
  let r = leg.arcs[0].r1, v = leg.arcs[0].v1, t = leg.depMs, flyby = null;
  if (from) {
    const P = bodyInfo(leg.from), p = relState(leg.endA ?? leg.from, leg.central, leg.depMs);
    const f = X.flybyFromB({ vinfIn: from.vinfIn, mu: P.mu, bT: from.aim.bT, bR: from.aim.bR });
    v = add(p.v, f.vinfOut);
    out.vinfDep = f.vinfOut; out.depDv = 0;
    flyby = { delta: f.delta, rp: f.rp, dv: 0, periapsisDv: 0, steerDv: 0, gain: norm(sub(f.vinfOut, from.vinfIn)), bT: from.aim.bT, bR: from.aim.bR, aim: Math.hypot(from.aim.bT, from.aim.bR), byHand: true, tooTight: f.rp < P.radius };
  }
  const list = nodes.filter((n) => n.ms > leg.depMs && n.ms < leg.arrMs).sort((a, b) => a.ms - b.ms);
  const brk = leg.mid && leg.arcs.length === 2 ? { ms: leg.arcs[1].t1, v: leg.arcs[1].v1 } : null;
  let midDv = leg.midDv ?? 0;
  const steps = [...list.map((n) => ({ ms: n.ms, n })), ...(brk ? [{ ms: brk.ms, brk }] : [])].sort((a, b) => a.ms - b.ms || (a.brk ? -1 : 1));
  for (const st of steps) {
    const x = propagate(r, v, (st.ms - t) / 1000, mu);
    if (!x) return { leg: { ...leg, ok: false, error: 'a node\'s arc could not be flown' }, flyby };
    out.arcs.push({ r1: r, v1: v, t1: t, t2: st.ms, mu });
    if (st.brk) {
      midDv = norm(sub(st.brk.v, x.v));
      out.mid = { ...leg.mid, r: x.r };
      r = x.r; v = st.brk.v; t = st.ms;
      continue;
    }
    const n = st.n, F = nodeFrame(x.r, x.v), dv = [0, 1, 2].map((i) => F.T[i] * n.pro + F.N[i] * n.nor + F.R[i] * n.rad);
    out.nodes.push({ id: n.id, ms: n.ms, r: x.r, v: x.v, frame: F, dv: norm(dv), dvVec: dv });
    r = x.r; v = add(x.v, dv); t = n.ms;
  }
  const end = propagate(r, v, (leg.arrMs - t) / 1000, mu);
  if (!end) return { leg: { ...leg, ok: false, error: 'the shaped arc could not be flown' }, flyby };
  out.arcs.push({ r1: r, v1: v, t1: t, t2: leg.arrMs, mu });
  const atEnd = relState(leg.endB ?? leg.to, leg.central, leg.arrMs);
  const target = leg.ringArr ?? atEnd.r;
  out.missKm = norm(sub(end.r, target));
  out.vinfArr = sub(end.v, leg.ringArr ? [0, 0, 0] : atEnd.v);
  const B = bodyInfo(leg.to), g = legGeometry(leg.from, leg.to, leg.from === leg.to);
  out.arrDv = leg.ringArr ? leg.arrDv : arriveCost(Q, out.vinfArr, B, moonAt(g.viaB, leg.to, leg.arrMs));
  out.midDv = midDv;
  if (out.brokenPlane) out.brokenPlane = { ...out.brokenPlane, dv: midDv };
  if (out.deepSpace) out.deepSpace = { ...out.deepSpace, dv: midDv };
  out.reaches = out.missKm < (leg.ringArr ? 0.05 * norm(target) : Math.max(sphereOfInfluence(leg.endB ?? leg.to), B.radius * 2));
  out.shaped = true;
  return { leg: out, flyby };
}
