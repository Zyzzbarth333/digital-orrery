// src/scene/units.ts
//
// The scene's units. Positions are kept in km (heliocentric ecliptic
// J2000) and handed to the GPU camera-relative in render units of
// UNIT_KM, with render (x, y, z) = ecliptic (x, z, -y) (OrreryScene.ts).

import * as THREE from 'three';
import { eqjToEcl } from '@digital-orrery/physics/ephemeris.js';

// One render unit, km.
export const UNIT_KM = 1000;

// An ecliptic km vector in render units (unitKm km each), into out.
export function toRender(a: ArrayLike<number>, out: THREE.Vector3, unitKm = UNIT_KM): THREE.Vector3 {
  return out.set(a[0] / unitKm, a[2] / unitKm, -a[1] / unitKm);
}

// J2000 equatorial -> render axes: through the ecliptic (eqjToEcl), then
// render (x, y, z) = ecliptic (x, z, -y).
export function eqjToRenderMatrix(): THREE.Matrix3 {
  const c = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((b) => eqjToEcl(b));
  return new THREE.Matrix3().set(c[0][0], c[1][0], c[2][0], c[0][2], c[1][2], c[2][2], -c[0][1], -c[1][1], -c[2][1]);
}
