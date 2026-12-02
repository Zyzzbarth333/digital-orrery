// src/scene/bodyState.ts
//
// Where the bodies and barycentres are, heliocentric ecliptic J2000 (km
// and km/s), as the scene draws them, and their positions about their
// orbit lines' origins. The ephemeris (ephemeris.js) places each planet
// with moons at its system's barycentre; the scene draws the planet at its
// own centre and each moon about it (moons.js).

import { helioStateEcl, eqjToEcl } from '@digital-orrery/physics/ephemeris.js';
import { systemEqj, moonPositionEqj, MOONS_OF } from '@digital-orrery/physics/moons.js';
import { baryStateEqj } from '@digital-orrery/physics/barycentres.js';
import { add, sub } from '@digital-orrery/physics/vec.js';
import { BODY_BY_KEY, isPlanetMoon, type BaryKey, type BodyKey, type FocusKey } from './catalogue';

type Vec3 = [number, number, number];

export interface BodyState { r: Vec3; v: Vec3 }

// Planets whose moons are drawn (moons.js). The ephemeris places each at
// its system barycentre; the scene draws the planet at its own centre,
// offset from that by its moons' pull (2,100 km for Pluto), and each moon
// about that centre.
export const SYSTEMS: ReadonlySet<BodyKey> = new Set(Object.keys(MOONS_OF) as BodyKey[]);

function addEcl(base: BodyState, rel: { r: number[]; v: number[] }): BodyState {
  const r = eqjToEcl(rel.r), v = eqjToEcl(rel.v);
  return { r: add(base.r, r), v: add(base.v, v) };
}

// A planet (at its centre), its moons and its system's barycentre,
// heliocentric ecliptic J2000.
export function systemStates(planet: BodyKey, date: Date): Partial<Record<FocusKey, BodyState>> {
  const bary = helioStateEcl(planet, date) as BodyState;
  const { moons, offset } = systemEqj(planet, date);
  const centre = addEcl(bary, offset);
  const out: Partial<Record<FocusKey, BodyState>> = { [planet]: centre, [`${planet}-bary`]: bary };
  for (const [k, st] of Object.entries(moons) as [BodyKey, { r: number[]; v: number[] }][]) out[k] = addEcl(centre, st);
  return out;
}

export function bodyState(key: BodyKey, date: Date): BodyState {
  if (key === 'sun') return { r: [0, 0, 0], v: [0, 0, 0] };
  if (isPlanetMoon(key)) return systemStates(BODY_BY_KEY[key].parent!, date)[key]!;
  if (SYSTEMS.has(key)) return systemStates(key, date)[key]!;
  return helioStateEcl(key, date) as BodyState;
}

// A barycentre, heliocentric ecliptic J2000 (barycentres.js).
export function baryState(key: BaryKey, date: Date): BodyState {
  if (key.endsWith('-bary')) return helioStateEcl(key.replace('-bary', ''), date) as BodyState;
  const s = baryStateEqj(key, date);
  return { r: eqjToEcl(s.r) as Vec3, v: eqjToEcl(s.v) as Vec3 };
}

// The frame orbits and distances are given in: the Sun's centre, or the
// solar system barycentre (the Sun then has a path of its own about it).
export type Frame = 'sun' | 'ssb';

// The Sun's path about the SSB is drawn over two of Jupiter's years.
const SUN_PATH_DAYS = 2 * 4332.59;
// The SSB for orbit lines and the SSB frame, as barycentres.js gives it:
// DE442's own (one series) inside its table, blended at its ends into the
// sum over every body used outside it. The line's origin is this same
// point, so the line still passes through its body.
export function ssbForLines(date: Date): Vec3 {
  return eqjToEcl(baryStateEqj('ssb', date).r) as Vec3;
}

// Where a body's orbit line is centred, and over how many days it runs.
export function orbitOrigin(key: BodyKey, frame: Frame): BodyKey | 'ssb' | null {
  const parent = BODY_BY_KEY[key].parent;
  if (frame === 'ssb' && (parent === 'sun' || key === 'sun')) return 'ssb';
  return parent;
}
export function orbitDays(key: BodyKey, frame: Frame): number | null {
  if (key === 'sun') return frame === 'ssb' ? SUN_PATH_DAYS : null;
  return BODY_BY_KEY[key].periodDays;
}

// A body's position about its line's origin (km, ecliptic): a moon's
// straight from its model, without the planet's heliocentric state.
export function relativePosition(key: BodyKey, date: Date, frame: Frame): Vec3 {
  if (isPlanetMoon(key)) return eqjToEcl(moonPositionEqj(key, date)) as Vec3;
  const origin = orbitOrigin(key, frame)!;
  if (origin === 'ssb') return sub(key === 'sun' ? [0, 0, 0] : bodyState(key, date).r, ssbForLines(date));
  return sub(bodyState(key, date).r, bodyState(origin, date).r);
}
