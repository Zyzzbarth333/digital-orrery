// src/app/journey.worker.ts
//
// The journey flown by the n-body kernel, off the page's thread: the
// planner's patched-conic solution turned into departures, aimed
// corrections, captures and landings (journeyFlight.js), flown through it. Its burns
// come back for "Fly this journey", its path for drawing beside the plan,
// and each waypoint's closest approach for the planner's readout.

import { solveJourney, registerSmallBodies } from '@digital-orrery/physics/journey.js';
import { planFlight, flyPlanned } from '@digital-orrery/physics/journeyFlight.js';
import { legProfile, assess } from '@digital-orrery/physics/feasibility.js';
import { remedies } from '@digital-orrery/physics/remedies.js';
import { solarSystemBodies } from '@digital-orrery/physics/bodies.js';
import { KERNEL_EPOCH_MS } from '@digital-orrery/physics/kernelHost.js';
import { helioStateEqj } from '@digital-orrery/physics/ephemeris.js';
import { sub } from '@digital-orrery/physics/vec.js';
import { loadDeTable } from '../browser/deLoad.js';
import { eqjToEclFast } from '../scene/craftPaths';
import type { Journey } from '@digital-orrery/physics/journey.js';

const ready = loadDeTable();
let sys: ReturnType<typeof solarSystemBodies> | null = null;

export interface FlightRequest { type?: 'flight' | 'profiles'; journey: Journey; named: unknown[]; forVersion: number }
// What to change where the GO board reads NO GO (remedies.js), for the
// journey, its profiles, the budget and the kernel's flight as they were
// when asked; key names that state, so a stale answer is dropped.
export interface RemediesRequest { type: 'remedies'; journey: Journey; named: unknown[]; key: string; budget: number; profiles: (LegProfile | null)[]; flight: Pick<FlightReply, 'impact' | 'arrivals' | 'correctionsDv'> | null }
export interface RemedyOption { label: string; total: number; delta?: number; journey?: Journey; budget?: number }
export interface Remedy { why: string | null; options: RemedyOption[] }
export type Remedies = Record<'trajectory' | 'windows' | 'dv' | 'shaping' | 'orbits' | 'flybys' | 'launch', Remedy | null>;
export interface RemediesReply { type: 'remedies'; key: string; remedies: Remedies | null }
interface ProfilePoint { ms: number; dv: number; tofDays: number }
export interface LegProfile { k: number; fromMs: number; points: ProfilePoint[]; best: ProfilePoint | null; stepDays: number; phase: { ms: number; dv: number; tofDays: number; arrMs: number; angleDeg: number | null } | null;
  plane?: { ms: number; dv: number; tofDays: number; arrMs: number; angleDeg: number; aimed: boolean; waitDays: number; flight: { ms: number; waitDays: number; dv: number; angleDeg: number } } | null }
export interface ProfilesReply { type: 'profiles'; forVersion: number; profiles: (LegProfile | null)[] }
export interface Arrival { waypoint: number; body: string; closest: number; plannedRp: number; missKm: number; at: number; central: boolean }
export interface Landing { body: string; waypoint: number; t: number; local: number[]; how: 'descent' | 'entry' | 'setdown'; speed: number; lat: number; lon: number; until: number | null; dv?: number; ascentDv?: number; entryKm?: number }
interface PlannedBurn { t0: number; t1: number; dir: number[]; F: number; m0: number; mdot: number; scripted: boolean; frame?: string; about?: string }
export interface FlightReply {
  forVersion: number; error?: string; frame: string; pathEcl: number[][]; arrivals: Arrival[]; burns: PlannedBurn[];
  start: { r: number[]; v: number[]; ms: number } | null; unsupported: string[]; log: string[]; impact: { body: string; t: number } | null; ms: number; correctionsDv: number;
  landings: Landing[];
  // The model the flight was worked out in (journeyFlight.js flyPlanned):
  // the full one, or the planner's bare one as a fallback, and why.
  model: 'full' | 'bare'; bareWhy: string | null; fullTrouble?: string[];
}

self.onmessage = async (e: MessageEvent<FlightRequest | RemediesRequest>) => {
  await ready;
  if (e.data.type === 'remedies') {
    const q = e.data;
    if (q.named?.length) registerSmallBodies(q.named as never);
    try {
      const sol = solveJourney(q.journey);
      const lamps = assess(q.journey, sol as never, { budget: q.budget, profiles: q.profiles as never });
      self.postMessage({ type: 'remedies', key: q.key, remedies: remedies(q.journey, sol as never, { budget: q.budget, profiles: q.profiles as never, lamps: lamps as never, flight: q.flight as never }) as Remedies } satisfies RemediesReply);
    } catch (err) {
      console.warn('journey: what to change was not worked out', err);
      self.postMessage({ type: 'remedies', key: q.key, remedies: null } satisfies RemediesReply);
    }
    return;
  }
  const q = e.data, t0 = performance.now();
  if (q.type === 'profiles') {
    // Each leg's cheapest delta-v by departure date (feasibility.js).
    if (q.named?.length) registerSmallBodies(q.named as never);
    try {
      const sol = solveJourney(q.journey);
      const profiles = q.journey.waypoints.map((_, k) => legProfile(q.journey, k, { sol: sol as never }) as LegProfile | null);
      self.postMessage({ type: 'profiles', forVersion: q.forVersion, profiles } satisfies ProfilesReply);
    } catch { self.postMessage({ type: 'profiles', forVersion: q.forVersion, profiles: [] } satisfies ProfilesReply); }
    return;
  }
  try {
    if (q.named?.length) registerSmallBodies(q.named as never);
    sys ??= solarSystemBodies({ epochMs: KERNEL_EPOCH_MS });
    const sol = solveJourney(q.journey);
    const plan = planFlight(sol) as { start: FlightReply['start']; unsupported: string[] };
    const f = flyPlanned(sys, plan as never) as { burns: PlannedBurn[]; path: { t: number; r: number[] }[]; arrivals: Arrival[]; log: string[]; impact: FlightReply['impact']; correctionsDv: number; landings: Landing[]; model: 'full' | 'bare'; bareWhy: string | null; fullTrouble?: string[] };
    // Drawn about the journey's frame: the Sun, or Earth for a journey that
    // never leaves it.
    const centrals = new Set(sol.legs.map((l: { central: string }) => l.central));
    const frame = centrals.size === 1 ? [...centrals][0] as string : 'sun';
    const pathEcl = f.path.map((p) => {
      if (frame === 'sun') return eqjToEclFast(p.r);
      const c = helioStateEqj(frame, new Date(sys!.msAt(p.t))).r;
      return eqjToEclFast(sub(p.r, c));
    });
    const reply: FlightReply = { forVersion: q.forVersion, frame, pathEcl, arrivals: f.arrivals, burns: f.burns, start: plan.start, unsupported: plan.unsupported, log: f.log, impact: f.impact, ms: performance.now() - t0, correctionsDv: f.correctionsDv, landings: f.landings, model: f.model, bareWhy: f.bareWhy, fullTrouble: f.fullTrouble };
    self.postMessage(reply);
  } catch (err) {
    self.postMessage({ forVersion: q.forVersion, error: String((err as Error)?.message ?? err), frame: 'sun', pathEcl: [], arrivals: [], burns: [], start: null, unsupported: [], log: [], impact: null, ms: 0, correctionsDv: 0, landings: [], model: 'full', bareWhy: null } satisfies FlightReply);
  }
};
