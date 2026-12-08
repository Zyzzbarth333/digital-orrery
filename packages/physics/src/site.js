// packages/physics/src/site.js
//
// A place on the Earth: a point on the WGS-84 ellipsoid (geodetic latitude,
// longitude east, height above the ellipsoid), its Earth-fixed (ITRF)
// position and local axes, and where an Earth-fixed point is in its sky.
// The satellite passes (passes.js) and the observer on the ground
// (observer.js) share it.
//
//   siteOf(latDeg, lonDeg, heightKm)   -> site: ITRF position and local axes
//   lookAngles(site, rItrf)            -> { azDeg, elDeg, rangeKm }
//   subPoint(rItrf)                    -> { latDeg, lonDeg, heightKm } geodetic
//
// Elevation is the angle above the plane normal to the ellipsoid at the
// site, azimuth clockwise from north: the geometric direction, without
// refraction (observer.js adds it).

import { dot, clampUnit } from './vec.js';

const DEG = Math.PI / 180;
const WGS84_A = 6378.137, WGS84_F = 1 / 298.257223563;
const E2 = WGS84_F * (2 - WGS84_F);

/**
 * A place on the Earth: its ITRF position (km) and the local east, north
 * and up axes, the up axis normal to the WGS-84 ellipsoid.
 * @typedef {{ latDeg: number, lonDeg: number, heightKm: number, r: number[], E: number[], N: number[], U: number[] }} Site
 */
/** @returns {Site} */
export function siteOf(latDeg, lonDeg, heightKm = 0) {
  const p = latDeg * DEG, l = lonDeg * DEG;
  const sp = Math.sin(p), cp = Math.cos(p), sl = Math.sin(l), cl = Math.cos(l);
  const Nr = WGS84_A / Math.sqrt(1 - E2 * sp * sp);      // prime vertical radius of curvature
  const r = [(Nr + heightKm) * cp * cl, (Nr + heightKm) * cp * sl, (Nr * (1 - E2) + heightKm) * sp];
  return { latDeg, lonDeg, heightKm, r, E: [-sl, cl, 0], N: [-sp * cl, -sp * sl, cp], U: [cp * cl, cp * sl, sp] };
}

// Geodetic latitude, longitude and height of an ITRF point (Bowring's
// iteration, to 1e-12 rad in three steps for any height a satellite has).
export function subPoint(r) {
  const p = Math.hypot(r[0], r[1]), lonDeg = Math.atan2(r[1], r[0]) / DEG;
  let lat = Math.atan2(r[2], p * (1 - E2)), Nr = WGS84_A;
  for (let k = 0; k < 4; k++) {
    const s = Math.sin(lat);
    Nr = WGS84_A / Math.sqrt(1 - E2 * s * s);
    lat = Math.atan2(r[2] + E2 * Nr * s, p);
  }
  const s = Math.sin(lat), c = Math.cos(lat);
  const heightKm = Math.abs(c) > 1e-9 ? p / c - Nr : Math.abs(r[2]) / Math.abs(s) - Nr * (1 - E2);
  return { latDeg: lat / DEG, lonDeg, heightKm };
}

/** Azimuth (clockwise from north) and elevation, degrees, and range (km) of an ITRF point from a site. */
export function lookAngles(site, rItrf) {
  const d = [rItrf[0] - site.r[0], rItrf[1] - site.r[1], rItrf[2] - site.r[2]];
  const rangeKm = Math.hypot(d[0], d[1], d[2]);
  const e = dot(d, site.E), n = dot(d, site.N), u = dot(d, site.U);
  let azDeg = Math.atan2(e, n) / DEG;
  if (azDeg < 0) azDeg += 360;
  return { azDeg, elDeg: Math.asin(clampUnit(u / rangeKm)) / DEG, rangeKm };
}
