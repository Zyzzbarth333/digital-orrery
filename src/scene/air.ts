// src/scene/air.ts
//
// The air in the ground view's picture (docs/frontend/ground-view.md#the-air):
// refraction lifts each drawn direction toward the zenith by observer.js's
// refractionDeg of its true altitude, keeping its azimuth, and extinction
// dims a star by k times the airmass at its apparent altitude
// (observer.js's airmass and extinctionMag, k = 0.2 mag per airmass in V).
//
// The same expressions twice: in GLSL for the sky's shaders (the stars'
// points and their background in stars.ts, the constellations' lines in
// skyLayer.ts), and here for what is placed on the CPU (the bodies, the
// star picked, its ring and tag, the constellations' names). Each shader
// takes the uniform zenithRender (the place's up, render axes, unit). The
// camera sits at the render origin, so a position is its direction from
// the eye. The sky's shaders (the stars', the Milky Way's, the lines')
// include the air under #ifdef GROUND_AIR, a define setAir adds only on
// the ground, so in orbit they are the same text as before the ground view
// (docs/frontend/ground-view.md#the-air says why); the satellites' points
// branch on the uniform refractOn (1 on the ground) instead.

import * as THREE from 'three';
import { refractionDeg, trueAltDeg } from '@digital-orrery/physics/observer.js';

const DEG = Math.PI / 180;

// observer.js extinctionMag's default k, mag per airmass in V.
const EXTINCTION_K = 0.2;

export const AIR_GLSL = /* glsl */ `
uniform float refractOn;      // 1 on the ground: refraction and extinction
uniform vec3 zenithRender;    // the local zenith, render axes, unit
const float AIR_K = ${EXTINCTION_K.toFixed(3)};   // mag per airmass, V
// observer.js refractionDeg: Saemundsson's formula as astronomy-engine's
// Refraction('normal', h) has it, h the true altitude (deg).
float airRefractionDeg(float h) {
  if (h < -90.0 || h > 90.0) return 0.0;
  float hd = max(h, -1.0);
  float r = 1.02 / tan(radians(hd + 10.3 / (hd + 5.11))) / 60.0;
  return h < -1.0 ? r * ((h + 90.0) / 89.0) : r;
}
// observer.js airmass: Kasten and Young at an apparent altitude a (deg);
// 1e9 below -1 deg (observer.js: Infinity).
float airmassAt(float a) {
  if (a < -1.0) return 1e9;
  float z = 90.0 - a;
  return 1.0 / (cos(radians(z)) + 0.50572 * pow(96.07995 - z, -1.6364));
}
// A direction from the eye (any length, kept), lifted toward the zenith by
// refraction at its true altitude; appAlt: its apparent altitude, deg.
vec3 airLift(vec3 p, out float appAlt) {
  float len = length(p);
  vec3 d = p / len;
  float s = dot(d, zenithRender);
  vec3 hz = d - s * zenithRender;
  float hl = length(hz);
  float h = degrees(atan(s, hl));
  appAlt = h + airRefractionDeg(h);
  if (hl < 1e-7) return p;
  float a = radians(appAlt);
  return len * (cos(a) * (hz / hl) + sin(a) * zenithRender);
}
// A drawn (apparent) direction, unit, lowered to the true one it shows
// (refraction undone, four fixed-point steps: within 5.3e-4 deg, 1.9
// arcsec, the worst at an apparent -0.29 deg); appAlt: its apparent
// altitude, deg.
vec3 airLower(vec3 d, out float appAlt) {
  float s = dot(d, zenithRender);
  vec3 hz = d - s * zenithRender;
  float hl = length(hz);
  appAlt = degrees(atan(s, hl));
  if (hl < 1e-7) return d;
  float h = appAlt;
  for (int i = 0; i < 4; i++) h = appAlt - airRefractionDeg(h);
  float t = radians(h);
  return cos(t) * (hz / hl) + sin(t) * zenithRender;
}
`;

// The uniforms AIR_GLSL declares, off.
export function airUniforms(): { refractOn: THREE.IUniform<number>; zenithRender: THREE.IUniform<THREE.Vector3> } {
  return { refractOn: { value: 0 }, zenithRender: { value: new THREE.Vector3(0, 0, 1) } };
}

// A material's air on (up: the zenith, render axes, unit) or off (null);
// the shader is rebuilt when GROUND_AIR comes or goes.
export function setAir(m: THREE.ShaderMaterial, up: THREE.Vector3 | null): void {
  m.uniforms.refractOn.value = up ? 1 : 0;
  if (up) (m.uniforms.zenithRender.value as THREE.Vector3).copy(up);
  if (('GROUND_AIR' in m.defines) !== (up !== null)) {
    if (up) m.defines.GROUND_AIR = '';
    else delete m.defines.GROUND_AIR;
    m.needsUpdate = true;
  }
}

const hz = new THREE.Vector3();

// A direction from the eye (render axes, any length, kept) lifted toward
// the zenith up (unit) by refraction at its true altitude, into out (which
// may be p). Returns its apparent altitude, deg.
export function airLift(p: THREE.Vector3, up: THREE.Vector3, out: THREE.Vector3): number {
  const len = p.length();
  const s = p.dot(up) / len;
  hz.copy(p).multiplyScalar(1 / len).addScaledVector(up, -s);
  const hl = hz.length();
  const h = Math.atan2(s, hl) / DEG;
  const a = h + refractionDeg(h);
  if (hl < 1e-12) { out.copy(p); return a; }
  out.copy(hz).multiplyScalar(len * Math.cos(a * DEG) / hl).addScaledVector(up, len * Math.sin(a * DEG));
  return a;
}

// A drawn (apparent) direction lowered to the true one (observer.js
// trueAltDeg), into out (which may be d), its length kept. Returns its
// apparent altitude, deg.
export function airLower(d: THREE.Vector3, up: THREE.Vector3, out: THREE.Vector3): number {
  const len = d.length();
  const s = d.dot(up) / len;
  hz.copy(d).multiplyScalar(1 / len).addScaledVector(up, -s);
  const hl = hz.length();
  const a = Math.atan2(s, hl) / DEG;
  if (hl < 1e-12) { out.copy(d); return a; }
  const h = trueAltDeg(a) * DEG;
  out.copy(hz).multiplyScalar(len * Math.cos(h) / hl).addScaledVector(up, len * Math.sin(h));
  return a;
}
