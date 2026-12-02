// @ts-check
// packages/physics/src/journeyFlight.js
//
// A journey (journey.js, patched conics) flown by the n-body kernel
// (docs/physics/journey.md#flying-it). Pure ES module: heliocentric J2000
// equatorial (EQJ) km, km/s, kernel seconds; the craft's burns as
// kernelHost.stepCraft takes them, so the app's Craft flies the same list.
//
//   planFlight(sol)              the start state and the schedule
//                                (journeyPlan.js: its events listed there)
//   flyJourney(sys, plan, opts)  flies it: the burns it made, the path, and
//                                the closest approach to each waypoint; in
//                                the full model (environment.js) or bare
//   flyPlanned(sys, plan)        the full model, bare only as a fallback
//                                where its aims can't converge
//
// The code, by job: journeyPlan.js the schedule; journeyCraft.js the craft
// as flown, its tools and records; journeyEvents.js each event flown;
// journeyOrbit.js the two-body sums they share. This file flies the plan
// one event at a time and judges the flight.

import { kernelSeconds } from './kernelHost.js';
import { bodyInfo } from './journeyBodies.js';
import { makeFlight, newFlight } from './journeyCraft.js';
import { flyEvent } from './journeyEvents.js';

export { planFlight } from './journeyPlan.js';

/** @import { BodySet } from './kernelHost.js' */
/** @import { Plan } from './journeyPlan.js' */
/** @import { Env, Flight } from './journeyCraft.js' */

const DAY = 86400;
// The craft a journey is flown as, in the full model: the app's Craft
// defaults (craft.js), which mission.ts gives a journey's craft, so the
// environment sees the same craft headless and live. Its scripted burns
// draw nothing from its tank, so its mass stays dryMass + fuel.
export const JOURNEY_CRAFT = { dryMass: 1000, fuel: 500, area: 5, cr: 1.3, cd: 2.2 };
/** @type {Env} */
export const JOURNEY_ENV = { mass: JOURNEY_CRAFT.dryMass + JOURNEY_CRAFT.fuel, area: JOURNEY_CRAFT.area, cr: JOURNEY_CRAFT.cr, cd: JOURNEY_CRAFT.cd };

// A waypoint the flight missed: more than 50 km or 2 % of the planned
// periapsis off, whichever is more (a capture hundreds of thousands of
// kilometres out is aimed to kilometres, not metres), and not a landing,
// whose approach ends on the ground. The one rule for the craft's Model row
// (flightTrouble) and the GO board's Trajectory row (remedies.js
// flightVerdict). An arrival the flight never reached (missKm Infinity, the
// flight cut short) is missed.
/** @param {{ missKm: number, plannedRp: number, landed?: boolean }} a */
export const arrivalMissed = (a) => !a.landed && a.missKm > Math.max(50, 0.02 * a.plannedRp);

// What went wrong in a flight, as reasons for the craft's Model row: the
// troubles it logged (an aim, a departure, a descent or an ascent it could
// not work out), a crash, a landing it planned and did not make, or a
// waypoint missed (arrivalMissed). (A waypoint never reached is not listed
// as missed: what cut the flight short is.)
/** @param {Plan} plan @param {Flight} f */
export function flightTrouble(plan, f) {
  const out = [...(f.trouble ?? [])];
  if (f.impact) out.push(`it hits ${bodyInfo(f.impact.body).name}`);
  const lands = plan.events.filter((e) => e.kind === 'land');
  for (const e of lands) if (!f.landings.some((l) => l.waypoint === e.waypoint)) out.push(`the landing on ${bodyInfo(e.body).name} is not made`);
  for (const a of f.arrivals) if (Number.isFinite(a.missKm) && arrivalMissed(a)) out.push(`${bodyInfo(a.body).name} is missed by ${a.missKm.toFixed(0)} km`);
  return [...new Set(out)];
}

// The journey flown as the app will fly its craft: in the full model, and
// in the planner's bare model only as a fallback, when the full model's
// flight has trouble (flightTrouble) and the bare one has none. Returns the
// flight with model ('full' | 'bare') and, for a fallback, bareWhy (the
// full model's trouble, for the craft's Model row).
// deadlineMs: the full model's flight is given up past this much wall time
// (a long stay in a low lunar orbit, at degree 50, can take minutes), and
// that is its trouble.
/** @param {BodySet} sys @param {Plan} plan @param {{ samples?: number, env?: Env | null, deadlineMs?: number }} [options] */
export function flyPlanned(sys, plan, { deadlineMs = 60e3, ...opts } = {}) {
  const full = flyJourney(sys, plan, { ...opts, model: 'full', deadlineMs }), why = flightTrouble(plan, full);
  if (!why.length) return { ...full, bareWhy: null };
  const bare = flyJourney(sys, plan, { ...opts, model: 'bare' });
  if (flightTrouble(plan, bare).length) return { ...full, bareWhy: null, fullTrouble: why };
  return { ...bare, bareWhy: why.join('; ') };
}

// Fly the plan through the kernel (sys: bodies.solarSystemBodies at the
// kernel's epoch). Returns { burns (the craft's scripted burns), path
// ([{ ms, r }] EQJ heliocentric), arrivals ([{ waypoint, body, closest (km
// from its centre), plannedRp, missKm, at (ms) }]), log, impact }.
/** @param {BodySet} sys @param {Plan} plan @param {{ samples?: number, model?: 'full' | 'bare', env?: Env | null, deadlineMs?: number }} [options] @returns {Flight} */
export function flyJourney(sys, plan, { samples = 400, model = 'full', env: envIn = null, deadlineMs = Infinity } = {}) {
  // The model it is flown in: 'full', the environment (environment.js: the
  // Earth's and the Moon's gravity fields, the tides, drag, sunlight and
  // relativity) on the kernel's point masses and zonal terms, as the app's
  // Craft flies; 'bare', those alone (the planner's own model).
  const env = model === 'bare' ? null : (envIn ?? JOURNEY_ENV);
  if (!plan.start) return newFlight(env);
  const craft = makeFlight(sys, plan, { samples, env, deadlineMs }), { out, watches } = craft;
  // The events in turn (journeyEvents.js), until the craft hits something
  // or the flight is given up.
  for (const e of plan.events) {
    if (out.impact || out.gaveUp) break;
    if (flyEvent(craft, e)) break;
  }
  if (!out.impact && !out.gaveUp) craft.flyTo(Math.max(craft.s.t, craft.tEnd - DAY + 3600, ...watches.map((w) => w.t1), ...watches.map((w) => (w.onToMs ? kernelSeconds(new Date(w.onToMs)) : -Infinity))));
  // missKm: for a flyby or capture, the closest approach less the planned
  // periapsis; home to a central body, the distance from the aimed point.
  out.arrivals = watches.map((w) => ({ waypoint: w.waypoint, body: w.body, closest: w.best, plannedRp: w.plannedRp, missKm: w.pointMiss ?? Math.abs(w.best - w.plannedRp), at: w.at, central: w.central, landed: out.landings.some((l) => l.waypoint === w.waypoint) }));
  return out;
}
