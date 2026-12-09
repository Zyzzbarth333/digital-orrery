// src/scene/groundAim.ts
//
// Where a chosen target is in the ground view's sky (docs/frontend/ground-view.md):
// its azimuth and altitude from the eye's site, geometric and with refraction,
// from its geocentric position in the scene's frame (ecliptic, km). A star
// has no place, only a direction, so it is put 1e12 km out along it, as the
// plan does: its parallax from the Earth's size there is about 1.3 arcsec,
// below a pixel at the narrowest field.

import { topocentric } from '@digital-orrery/physics/observer.js';
import { eclToEqj } from '@digital-orrery/physics/ephemeris.js';

type Vec3 = [number, number, number];
type Site = Parameters<typeof topocentric>[0];

const STAR_KM = 1e12;

/** The geocentric position of a star in a direction (ecliptic unit vector). */
export function starGeo(dirEcl: readonly number[]): Vec3 {
  return [dirEcl[0] * STAR_KM, dirEcl[1] * STAR_KM, dirEcl[2] * STAR_KM];
}

/** A geocentric ecliptic position (km) in the sky of a site at a UTC time. */
export function skyOf(site: Site, utcMs: number, geoEclKm: readonly number[]): { azDeg: number; trueAltDeg: number; apparentAltDeg: number } {
  const t = topocentric(site, utcMs, eclToEqj(geoEclKm as Vec3));
  return { azDeg: t.azDeg, trueAltDeg: t.trueAltDeg, apparentAltDeg: t.apparentAltDeg };
}
