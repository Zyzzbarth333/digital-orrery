// packages/physics/src/journeyLedger.js
//
// What each burn of a journey pays for, and what is free (journey.js): the
// notes on a landing, an ascent, an entry and a flyby that the delta-v
// ledger shows beside each line, and the ledger itself in time order.
// km/s; dates in Unix ms.

import * as X from './transfers.js';
import { bodyInfo } from './journeyBodies.js';
import { dot } from './vec.js';

const kms = (x) => `${x.toFixed(2)} km/s`, ms0 = (x) => `${Math.round(x * 1000).toLocaleString('en-AU')} m/s`;
// A distance in whole km, grouped as en-AU writes it (the plane's notes,
// remedies.js and feasibility.js take it too).
export const km = (x) => Math.round(x).toLocaleString('en-AU');
// A landing on an airless body: the capture (or the orbit change) into the
// orbit before, then a powered descent of that orbit's circular speed,
// ideal (arriveCost, solveLocal).
export function descentNote(leg, Q) {
  const B = bodyInfo(Q.body);
  if (B.atmosphere) return '';
  const descent = X.circularSpeed(B.mu, B.radius + Q.altKm), first = leg.arrDv - descent;
  const before = first > 5e-4 ? `${leg.geometry === 'local' ? 'the orbit change' : `capture into a ${Math.round(Q.altKm)} km orbit`} ${kms(first)}, then ` : '';
  return `${before}powered descent ${kms(descent)} from ${Math.round(Q.altKm)} km: no air to brake in, so the engine takes off the orbit's speed (ideal, no gravity losses)`;
}
// Off the ground: an ascent to the orbit before, of its circular speed
// (departCost), then whatever leaving it costs.
export function ascentNote(leg, P) {
  const B = bodyInfo(P.body), up = X.circularSpeed(B.mu, B.radius + P.altKm), rest = leg.depDv - up;
  return `powered ascent to a ${Math.round(P.altKm)} km orbit ${kms(up)} (ideal, no losses)${rest > 5e-4 ? `, then ${kms(rest)} to leave it` : ''}`;
}
// A landing through an atmosphere: the entry and parachutes (or, on a
// giant, an entry probe) brake it, at no propulsive cost here.
export function entryNote(leg, Q, B) {
  const v = leg.vinfArr ? Math.sqrt(dot(leg.vinfArr, leg.vinfArr) + 2 * B.mu / (B.radius + Q.altKm)) : null;
  const at = v ? `in at ${kms(v)}, ` : '';
  if (['jupiter', 'saturn', 'uranus', 'neptune'].includes(Q.body)) return `${at}an entry probe, no propulsive Δv: the air brakes it, and there is no surface`;
  const tail = Q.body === 'mars' ? '. The thin air leaves a lander falling fast under its parachute; real ones finish on retro-rockets or airbags, not costed here'
    : '. A last touchdown burn, if the lander has one, is not costed';
  return `${at}entry and parachutes, no propulsive Δv${tail}`;
}
// A flyby's gravity assist: the velocity it changes, |v_inf,out - v_inf,in|
// about the body flown by (the body's own velocity cancels: Curtis Sec.
// 8.9), which a burn would have to buy. The credit is that less the burn
// at the flyby, if it is powered. A planet's (or a small body's) is a
// change about the Sun; a moon's, about its planet: the craft is in the
// planet's well there, and the turn changes its orbit about the planet.
// (A change of velocity is the same vector in any frame; the frame named
// is the orbit it changes.)
export const assistFrame = (about) => (about === 'sun' ? 'heliocentric' : `about ${bodyInfo(about).name}`);
export function assistNote(fb) {
  const turn = `turns the path ${(fb.delta * 180 / Math.PI).toFixed(1)}° (v∞ ${kms(fb.vinf)} about ${bodyInfo(fb.body).name})`;
  const change = `${kms(fb.gain)} of ${fb.about === 'sun' ? 'heliocentric change' : `change ${assistFrame(fb.about)}`}`;
  return fb.dv > 0
    ? `${turn}, ${change} for a ${ms0(fb.dv)} burn: ${kms(Math.max(0, fb.gain - fb.dv))} the engine did not have to give`
    : `${turn}, ${change}, free (unpowered): ${kms(fb.gain)} the engine did not have to give`;
}
// Why a flyby is powered: the pull turns the path but cannot change the
// speed about the planet (a hyperbola's v_inf is the same in and out), so
// legs whose excess speeds differ need a burn at periapsis for the rest
// (poweredFlyby); a turn wider than the lowest pass gives is steered at
// the edge of the sphere of influence.
export function poweredNote(fb, Q) {
  const out = [];
  if (fb.periapsisDv > 5e-4) out.push(`v∞ ${kms(fb.vinf)} in, ${fb.vinfOut ? kms(fb.vinfOut) : 'another'} out; the pull turns the path but cannot change that speed, so ${ms0(fb.periapsisDv)} at periapsis makes up the difference`);
  if (fb.steerDv > 5e-4) out.push(`a pass above ${km(Q.altKm ?? 300)} km cannot turn it far enough, so ${ms0(fb.steerDv)} steers the rest`);
  return out.join('; ');
}

// Every line of the delta-v ledger in time order: the burns (paid) and the
// credits (a flyby's assist, a landing through the air: free).
export function ledgerLines(sol) {
  return [...(sol.burns ?? []).map((b) => ({ ...b, paid: true })), ...(sol.credits ?? []).map((c) => ({ ...c, paid: false }))]
    .sort((a, b) => a.ms - b.ms || (a.paid === b.paid ? 0 : a.paid ? 1 : -1));
}
