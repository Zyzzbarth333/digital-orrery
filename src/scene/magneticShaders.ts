// src/scene/magneticShaders.ts
//
// The magnetic layer's shaders and the materials made from them
// (magnetic.ts and its parts): field lines shaded by |B| on the console's
// ramp, tinted lines, auroral emission, radiation-belt shells and Mars's
// crust.

import * as THREE from 'three';

// The ramp spans DECADES decades of |B| (1000:1), up from a body's
// strongest surface field; fmtGauss writes a strength for a legend.
export const DECADES = 3;
export const fmtGauss = (nT: number) => {
  const G = nT / 1e5;
  return G >= 1 ? `${G.toPrecision(3)} G` : G >= 0.01 ? `${G.toFixed(3)} G` : `${(nT).toFixed(0)} nT`;
};

// Lines shaded along the console's ramp (planner-panel.tsx's porkchop):
// strong sheen, then phosphor amber, key orange, engraving.
const lineVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute float strength;
attribute vec3 bounce;      // the bounce coordinate x, the display period (s, 0: none), a phase offset
varying float vS;
varying vec3 vB;
void main() {
  vS = strength;
  vB = bounce;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}
`;
const lineFragment = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform float level;
uniform float opacity;
uniform float time;         // seconds of pulse motion (held while time is held)
uniform float pulse;        // the pulses' strength: 0 with reduced motion
varying float vS;
varying vec3 vB;
vec3 ramp(float s) {
  vec3 c0 = vec3(0.604, 0.196, 0.086), c1 = vec3(0.851, 0.325, 0.122), c2 = vec3(1.0, 0.698, 0.180), c3 = vec3(0.961, 0.941, 0.894);
  float f = clamp(s, 0.0, 1.0) * 3.0;
  return f < 1.0 ? mix(c0, c1, f) : f < 2.0 ? mix(c1, c2, f - 1.0) : mix(c2, c3, f - 2.0);
}
void main() {
  #include <logdepthbuf_fragment>
  float a = opacity * (0.22 + 0.6 * clamp(vS, 0.0, 1.0));
  // The particle's place on the line: there and back between the mirror
  // points (x = 0 and 1) once a period.
  float glow = 0.0;
  if (vB.y > 0.0 && pulse > 0.0) {
    float x = 1.0 - abs(1.0 - 2.0 * fract(time / vB.y + vB.z));
    float d = (vB.x - x) / 0.035;
    glow = pulse * exp(-d * d);
  }
  vec3 c = mix(ramp(vS), ramp(1.0), 0.6 * glow);
  a *= 1.0 + 1.8 * glow;
  gl_FragColor = vec4(c * a * level, a);
}
`;

// Auroral emission: a colour per vertex, faded on the day side for Earth.
// The Sun's current sheet and spiral lines: a colour per vertex, scaled
// by the display level like the field lines.
const tintVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec3 tint;
varying vec3 vT;
void main() {
  vT = tint;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}
`;
const tintFragment = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform float level;
uniform float opacity;
varying vec3 vT;
void main() {
  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(vT * opacity * level, opacity);
}
`;

const auroraVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec3 emission;
uniform vec3 sunDir;        // body-fixed
uniform float dayFade;      // 1: fade where the Sun is up
varying vec3 vE;
void main() {
  float sunUp = dot(normalize(position), sunDir);
  vE = emission * mix(1.0, smoothstep(0.12, -0.18, sunUp), dayFade);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}
`;
const auroraFragment = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform float level;
varying vec3 vE;
void main() {
  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(vE * level, 1.0);
}
`;

// Radiation belts: shells along L-shells, glowing where seen edge-on, so
// they read as a volume (a weight per vertex for the band's profile and
// the fall-off away from the magnetic equator).
const beltVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute float weight;
varying float vW;
varying vec3 vN;
varying vec3 vV;
void main() {
  vW = weight;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}
`;
const beltFragment = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 colour;
uniform float level;
uniform float fade;         // 0 as the camera comes inside this shell
varying float vW;
varying vec3 vN;
varying vec3 vV;
void main() {
  #include <logdepthbuf_fragment>
  float edge = 1.0 - abs(dot(normalize(vN), normalize(vV)));
  float a = fade * vW * (0.05 + 0.3 * edge * edge);
  if (a < 0.004) discard;   // no blending for what cannot be seen
  gl_FragColor = vec4(colour * a * level, a);
}
`;

// Mars's crust: the radial field from a byte map (marsCrustal.js's asinh
// scale), blue inward, amber outward, on a shell just above the surface;
// and, with the auroras on, a violet glow on the night side over the
// strongest fields, where Mars's discrete aurora is seen.
const marsVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vP;
void main() {
  vP = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}
`;
const marsFragment = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform sampler2D map;
uniform vec3 sunDir;
uniform float showField;
uniform float showAurora;
uniform float level;
varying vec3 vP;
void main() {
  #include <logdepthbuf_fragment>
  float lat = asin(clamp(vP.z, -1.0, 1.0)), lon = atan(vP.y, vP.x);
  vec2 uv = vec2(fract(lon / (2.0 * PI)), (0.5 * PI - lat) / PI);
  float t = (texture2D(map, uv).r * 255.0 - 128.0) / 127.0;   // -1..1 on the asinh scale
  float a = 0.0;
  vec3 c = vec3(0.0);
  if (showField > 0.5) {
    float m = pow(abs(t), 0.8);
    c = mix(vec3(0.0), t < 0.0 ? vec3(0.184, 0.561, 0.69) : vec3(1.0, 0.698, 0.18), m);
    a = 0.85 * m;
  }
  if (showAurora > 0.5) {
    float night = smoothstep(0.05, -0.15, dot(vP, sunDir));
    float e = night * smoothstep(0.45, 0.8, abs(t));
    c += vec3(0.42, 0.34, 1.0) * e * 0.8;
    a = max(a, e * 0.8);
  }
  if (a < 0.01) discard;
  gl_FragColor = vec4(c * level, a);
}
`;

const additive = { transparent: true, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending } as const;

// Field lines at an opacity; with pulses, the trapped particles' bounces.
export function lineMaterial(opacity: number, pulses = false): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: lineVertex, fragmentShader: lineFragment, ...additive,
    uniforms: { level: { value: 1 }, opacity: { value: opacity }, ...(pulses ? { time: { value: 0 }, pulse: { value: 1 } } : {}) },
  });
}

// A colour per vertex (the Sun's current sheet and spiral lines).
export function tintMaterial(opacity: number, side: THREE.Side): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({ vertexShader: tintVertex, fragmentShader: tintFragment, ...additive, side, uniforms: { level: { value: 1 }, opacity: { value: opacity } } });
}

// Auroral emission, faded where the Sun is up (dayFade 1) or not (0).
export function auroraMaterial(dayFade: number, sunDir = new THREE.Vector3()): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: auroraVertex, fragmentShader: auroraFragment, ...additive, side: THREE.DoubleSide,
    uniforms: { level: { value: 1 }, sunDir: { value: sunDir }, dayFade: { value: dayFade } },
  });
}

// A radiation belt's shell in a colour.
export function beltMaterial(colour: THREE.Color): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: beltVertex, fragmentShader: beltFragment, ...additive, side: THREE.FrontSide,
    uniforms: { colour: { value: colour }, level: { value: 1 }, fade: { value: 1 } },
  });
}

// Mars's crustal field from its byte map.
export function marsMaterial(map: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: marsVertex, fragmentShader: marsFragment, transparent: true, depthWrite: false, toneMapped: false,
    uniforms: { map: { value: map }, sunDir: { value: new THREE.Vector3(1, 0, 0) }, showField: { value: 0 }, showAurora: { value: 0 }, level: { value: 1 } },
  });
}
