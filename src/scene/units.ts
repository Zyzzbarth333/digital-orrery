// src/scene/units.ts
//
// The scene's units. Positions are kept in km (heliocentric ecliptic
// J2000) and handed to the GPU camera-relative in render units of
// UNIT_KM, with render (x, y, z) = ecliptic (x, z, -y) (OrreryScene.ts).

import type * as THREE from 'three';

// One render unit, km.
export const UNIT_KM = 1000;

// An ecliptic km vector in render units (unitKm km each), into out.
export function toRender(a: ArrayLike<number>, out: THREE.Vector3, unitKm = UNIT_KM): THREE.Vector3 {
  return out.set(a[0] / unitKm, a[2] / unitKm, -a[1] / unitKm);
}
