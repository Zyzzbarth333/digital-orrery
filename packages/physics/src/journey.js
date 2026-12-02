// packages/physics/src/journey.js
//
// A journey of any number of legs, by patched conics (docs/physics/journey.md).
// Pure ES module: no three.js, React or DOM. km, km/s, s; dates in Unix ms;
// vectors heliocentric (or about a leg's central body) in ecliptic J2000.
//
// A journey is a start and a list of waypoints, in order:
//   start:     { body, kind: 'pad' | 'orbit' | 'craft', altKm, dateMs,
//                state?: { r, v } (a craft: heliocentric ecliptic, at dateMs) }
//   waypoint:  { id, body, kind: 'flyby' | 'orbit' | 'land', altKm,
//                stayDays, dateMs (arrival), via?, revs?, branch?, leadDeg?, incDeg? }
// Bodies are planets ('mars'), the Moon ('moon') and small bodies ('sb:433',
// registered from public/data/smallbodies.json). Each leg runs between two
// stops about the body they share: the Sun for planets and small bodies,
// a planet for its moons; a moon's leg to another planet is solved about
// the Sun from the moon's planet, with the moon's own escape or capture
// patched on (three-level patched conics).
//
//   solveJourney(journey)        every leg at the waypoints' dates, the flybys
//                                that join them, the burns, totals and a path
//   legOptions(journey, k)       the transfers that apply to leg k, compared
//   phaseOption(journey, k)      leaving a moon: the best day in the stay
//   planeOption(journey, k)      leaving a planet's (or the Moon's) orbit after a long stay:
//                                the day near the planned one its turned
//                                plane holds the way out, and the day the
//                                flight would wait for
//   applyOption(journey, k, o)   the journey re-timed to option o
//   defaultArrival(...)          a first guess at a new waypoint's date
//   legPhase(solution, k)        why leg k's window opens when it does: the
//                                target's lead at departure against a
//                                Hohmann transfer's, and the synodic period
//   journeyPath(solution)        points along every arc, for drawing
//
// The code, by job (each file's header says more):
//   journeyBodies.js   the bodies: GM, radius, orbit, state on a date,
//                      sphere of influence, how a leg's two stops relate
//   journeyLeg.js      one leg: the end burns, Lambert's arc, the broken
//                      plane, the deep-space burn, resonant, bi-elliptic,
//                      local and a craft's own first leg
//   journeyPlane.js    the parking orbit's plane over a stay, and a low
//                      lunar orbit's
//   journeyLedger.js   what each burn pays for, and the ledger
//   journeySolve.js    the journey solved, and why a leg's window opens
//   journeyOptions.js  a leg's options compared, the journey re-timed, a
//                      burn node aimed
//   journeyPath.js     the solution as points to draw
// This file holds the types and gives every public name from one place.

/** @typedef {{ id: number, ms: number, pro: number, nor: number, rad: number }} BurnNode */
/** @typedef {{ resonance?: [number, number], resonantPhi?: number, id: number, body: string, kind: 'flyby' | 'orbit' | 'land', altKm: number, stayDays?: number, dateMs: number, via?: string, chosen?: string, revs?: number, branch?: string, leadDeg?: number, incDeg?: number, nodes?: BurnNode[], aim?: { bT: number, bR: number } }} Waypoint */
/** @typedef {{ body: string, kind: 'pad' | 'orbit' | 'craft', altKm: number, dateMs: number, latDeg?: number, incDeg?: number, state?: { r: number[], v: number[] }, craftId?: number }} JourneyStart */
/** @typedef {{ start: JourneyStart, waypoints: Waypoint[] }} Journey */

export { registerSmallBodies, bodyInfo, journeyBodies, sphereOfInfluence, stateOf, relState, legGeometry, isResonant } from './journeyBodies.js';
export { solveLeg, resonances, BROKEN_BAND, BROKEN_ALWAYS } from './journeyLeg.js';
export { planePricer, MOON_LOW_KM } from './journeyPlane.js';
export { assistFrame, ledgerLines, km } from './journeyLedger.js';
export { solveJourney, legPhase, nodeFrame, shapeLeg } from './journeySolve.js';
export { legOptions, phaseOption, planeOption, applyOption, defaultArrival, aimNode } from './journeyOptions.js';
export { journeyPath } from './journeyPath.js';
