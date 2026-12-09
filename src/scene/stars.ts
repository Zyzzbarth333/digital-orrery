// src/scene/stars.ts
//
// The star background: a sphere around the camera that looks up each view
// direction's J2000 right ascension and declination in an equirectangular
// star map (catalogue-based, so the stars are where they are). Drawn first,
// with no depth, at a fixed display brightness: a camera exposed for sunlit
// surfaces would record no stars at all, but an eye adapted to the dark
// does, and they are what you navigate by.

import * as THREE from 'three';
import { SKY_DETAIL_GLSL, SkyDetail, type SkyDetailEntry } from './skyDetail';
import { twinkleAt } from '@digital-orrery/physics/scintillation.js';
import { AIR_GLSL, airUniforms } from './air';

const vertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vDir;
void main() {
  vDir = position;                   // the sphere is centred on the camera
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}
`;

const fragment = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform sampler2D starMap;
uniform mat3 toEqj;          // render direction -> J2000 equatorial
uniform float raAtLeft;      // RA (rad) at the map's left edge
uniform float raDirection;   // +1 if RA increases to the right, -1 to the left
uniform float gain;
uniform float level;         // 1 / exposure: a display level through the HDR output
uniform float visibility;    // the eye's adaptation and the sky's brightness (OrreryScene.updateAdaptation)
varying vec3 vDir;
${SKY_DETAIL_GLSL}
#ifdef GROUND_AIR
${AIR_GLSL}
#endif
void main() {
  #include <logdepthbuf_fragment>
#ifdef GROUND_AIR
  // On the ground the light seen in a direction left the sky lower down
  // (air.ts), and the air dims it by k times the airmass there.
  float appAlt;
  vec3 d = normalize(toEqj * airLower(normalize(vDir), appAlt));
#else
  vec3 d = normalize(toEqj * vDir);
#endif
  float ra = atan(d.y, d.x);
  float dec = asin(clamp(d.z, -1.0, 1.0));
  float u = fract(raDirection * (ra - raAtLeft) / (2.0 * PI));
  vec2 uv = vec2(u, dec / PI + 0.5);
  vec2 uvB = vec2(fract(u + 0.5) - 0.5, uv.y);
  vec2 dxA = dFdx(uv), dyA = dFdy(uv), dxB = dFdx(uvB), dyB = dFdy(uvB);
  bool useB = abs(dxB.x) + abs(dyB.x) < abs(dxA.x) + abs(dyA.x);
  vec2 gx = useB ? dxB : dxA, gy = useB ? dyB : dyA;
  vec3 c = skyDetail(textureGrad(starMap, uv, gx, gy).rgb, uv, gx, gy);
  gl_FragColor = vec4(c * gain * level * visibility, 1.0);
#ifdef GROUND_AIR
  gl_FragColor.rgb *= pow(10.0, -0.4 * AIR_K * airmassAt(appAlt));
#endif
  #include <colorspace_fragment>
}
`;

// detail: the 16k tiles (skyDetail.ts) and the folder their paths are under.
export function makeStars(map: THREE.Texture, toEqj: THREE.Matrix3, raAtLeftDeg: number,
  raIncreasesRight: boolean, gain = 1, detail?: { entry: SkyDetailEntry; base: string }): THREE.Mesh {
  const raAtLeft = (raAtLeftDeg * Math.PI) / 180, raDirection = raIncreasesRight ? 1 : -1;
  const sky = new SkyDetail(detail?.entry ?? { tiles: '', width: 2, tile: 1, gutter: 0 }, detail?.base ?? '', toEqj, raAtLeft, raDirection);
  const mat = new THREE.ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: fragment,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    toneMapped: false,
    uniforms: {
      starMap: { value: map },
      toEqj: { value: toEqj },
      raAtLeft: { value: raAtLeft },
      raDirection: { value: raDirection },
      gain: { value: gain },
      level: { value: 1 },
      visibility: { value: 1 },
      ...airUniforms(),
      ...sky.uniforms,
    },
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), mat);
  mesh.renderOrder = -1000;
  mesh.frustumCulled = false;
  if (detail) {
    mesh.onBeforeRender = (renderer, _scene, camera) => sky.update(renderer, camera as THREE.PerspectiveCamera);
    mesh.userData.skyDetail = sky;
  }
  return mesh;
}

// After a lost context: the sky's detail tiles load again.
export function resetStars(mesh: THREE.Mesh): void {
  (mesh.userData.skyDetail as SkyDetail | undefined)?.reset();
}

// Stars as points (docs/frontend/lighting.md#stars): each a Gaussian of
// fixed width in device pixels, centred on its true sub-pixel position (so
// its light is the same wherever it falls, and it neither shimmers nor
// vanishes as the view turns), with a peak of 10^(-0.4 V) times a display
// level and the colour of its B-V. They are added in HDR before the bloom,
// so the brightest saturate and bloom a little, as in a photograph. Each
// sprite is only as wide as its star's glow above 1/512 of white, so the
// tens of thousands of faint stars cost few fragments.
// On the ground (docs/frontend/ground-view.md#the-air) each star is lifted
// toward the zenith by refraction and dimmed by k times the airmass at its
// apparent altitude (air.ts), the numbers observer.js gives. That code is
// compiled only on the ground (GROUND_AIR, air.ts setAir), as the Milky
// Way's is: off it both shaders are the orbit view's own text.
// Twinkling (docs/frontend/lighting.md#twinkling, packages/physics/src/scintillation.js):
// only while the camera looks up through the Earth's lower atmosphere.
// Each star's light is multiplied by a log-normal factor with mean 1,
// exp(s n - s^2 / 2), n a smooth random signal of unit variance with its
// own phase per star, changing over the eye's 0.1 s; s^2 = ln(1 + v), v
// the scintillation index the eye sees at the star's zenith angle. Low in
// the sky the blue and red light take paths far enough apart that their
// twinkling no longer matches: the channels share n by sqrt(1 - d^2) and
// add their own by d.
const pointVertex = /* glsl */ `
attribute float mag;
attribute vec3 tint;
uniform float twOn;         // 1 while the camera is in the lower atmosphere
uniform vec3 twUp;          // the local zenith, render axes
uniform float twR0;         // Rytov variance at the zenith, at the camera's height
uniform float twTau;        // the eye's share of the variance at the zenith
uniform float twDisp;       // colour paths' separation over a Fresnel zone, at the zenith
uniform float twTime;       // s
#ifdef GROUND_AIR
${AIR_GLSL}
#define STAR_AT lifted
#else
#define STAR_AT position
#endif
float twHash(float n) { return fract(sin(n) * 43758.5453123); }
// About unit variance: three uniforms summed (variance 1/4), interpolated
// in time with a smoothstep (which keeps about 0.7 of it).
float twNoise(float seed, float t) {
  float i = floor(t), f = t - i, s = f * f * (3.0 - 2.0 * f);
  float a = twHash(seed + i * 17.13) + twHash(seed + i * 31.7 + 5.1) + twHash(seed + i * 47.3 + 9.7) - 1.5;
  float b = twHash(seed + (i + 1.0) * 17.13) + twHash(seed + (i + 1.0) * 31.7 + 5.1) + twHash(seed + (i + 1.0) * 47.3 + 9.7) - 1.5;
  return mix(a, b, s) * 2.39;
}
uniform float peak0;        // peak display value of a magnitude-0 star
uniform float peakScale;    // < 1 when sigma is held at its floor (setStarScale)
uniform float level;        // 1 / exposure
uniform float visibility;   // the eye's adaptation: 1 dark-adapted, less beside bright light
uniform float sigma;        // device px
uniform float size;         // largest sprite, device px
varying vec3 vColour;
varying float vSize;
void main() {
#ifdef GROUND_AIR
  float appAlt;
  vec3 lifted = airLift(position, appAlt);
  float peak = peak0 * peakScale * pow(10.0, -0.4 * (mag + AIR_K * airmassAt(appAlt))) * visibility;
#else
  float peak = peak0 * peakScale * pow(10.0, -0.4 * mag) * visibility;
#endif
  vec3 tw = vec3(1.0);
  if (twOn > 0.5) {
    float cz = dot(normalize(STAR_AT), twUp);
    if (cz > 0.0) {
      // Airmass: the plane-parallel sec z, capped near the horizon's 38.
      float sec = min(1.0 / max(cz, 1e-3), 38.0), tz = sqrt(max(sec * sec - 1.0, 0.0));
      float sR2 = twR0 * pow(sec, 11.0 / 6.0), sR = pow(sR2, 1.2);
      float sI2 = exp(0.49 * sR2 / pow(1.0 + 1.11 * sR, 7.0 / 6.0) + 0.51 * sR2 / pow(1.0 + 0.69 * sR, 5.0 / 6.0)) - 1.0;
      float v = sI2 * min(1.0, twTau * sqrt(sec));
      float s = sqrt(log(1.0 + v));
      float d = clamp(twDisp * sqrt(sec) * tz, 0.0, 1.0), c = sqrt(1.0 - d * d);
      float seed = float(gl_VertexID) * 0.6180339887, t = twTime / 0.1;
      float n = twNoise(seed, t);
      vec3 nc = c * n + d * vec3(twNoise(seed + 101.0, t), twNoise(seed + 211.0, t), twNoise(seed + 307.0, t));
      tw = exp(s * nc - 0.5 * s * s);
    }
  }
  float brightest = peak * max(tw.r, max(tw.g, tw.b));
  if (brightest * 512.0 < 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }   // too faint to show
  gl_Position = projectionMatrix * viewMatrix * vec4(STAR_AT, 1.0);
  vColour = tint * tw * (peak * level);
  float r = sigma * sqrt(2.0 * log(brightest * 512.0));
  vSize = min(size, 2.0 * ceil(r) + 1.0);
  gl_PointSize = vSize;
}
`;

const pointFragment = /* glsl */ `
uniform float sigma;
varying vec3 vColour;
varying float vSize;
void main() {
  vec2 d = (gl_PointCoord - 0.5) * vSize;
  gl_FragColor = vec4(vColour * exp(-dot(d, d) / (2.0 * sigma * sigma)), 1.0);
}
`;

// B-V to linear sRGB at luminance 1: Ballesteros's (2012) temperature, a
// Planck spectrum integrated with the CIE 1931 colour-matching functions
// (Wyman, Sloan and Shirley's 2013 multi-lobe fit), then XYZ to linear sRGB.
function lobe(x: number, mu: number, s1: number, s2: number): number {
  const t = (x - mu) / (x < mu ? s1 : s2);
  return Math.exp(-0.5 * t * t);
}

export function bvToRgb(bv: number): [number, number, number] {
  const T = 4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62));
  let X = 0, Y = 0, Z = 0;
  for (let l = 380; l <= 780; l += 5) {
    const m = l * 1e-9;
    const B = 1 / (m ** 5 * (Math.exp(1.4387769e-2 / (m * T)) - 1));
    X += B * (1.056 * lobe(l, 599.8, 37.9, 31.0) + 0.362 * lobe(l, 442.0, 16.0, 26.7) - 0.065 * lobe(l, 501.1, 20.4, 26.2));
    Y += B * (0.821 * lobe(l, 568.8, 46.9, 40.5) + 0.286 * lobe(l, 530.9, 16.3, 31.1));
    Z += B * (1.217 * lobe(l, 437.0, 11.8, 36.0) + 0.681 * lobe(l, 459.0, 26.0, 13.8));
  }
  X /= Y; Z /= Y; Y = 1;
  const rgb: [number, number, number] = [
    Math.max(0, 3.2406 * X - 1.5372 * Y - 0.4986 * Z),
    Math.max(0, -0.9689 * X + 1.8758 * Y + 0.0415 * Z),
    Math.max(0, 0.0557 * X - 0.2040 * Y + 1.0570 * Z),
  ];
  const lum = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  return [rgb[0] / lum, rgb[1] / lum, rgb[2] / lum];
}

// data: int16 per star x, y, z (J2000 equatorial unit vector x 32767),
// V x 1000, B-V x 1000 (-32768: none, taken as the Sun's 0.65).
// eqjToRender: the inverse of the background's toEqj.
export function makeStarPoints(data: Int16Array, eqjToRender: THREE.Matrix3, dpr: number): THREE.Points {
  const n = Math.floor(data.length / 5);
  const pos = new Float32Array(n * 3), mag = new Float32Array(n), tint = new Float32Array(n * 3);
  const lut = new Map<number, [number, number, number]>();
  const v = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const o = 5 * i;
    v.set(data[o], data[o + 1], data[o + 2]).applyMatrix3(eqjToRender).normalize();
    pos.set([v.x, v.y, v.z], 3 * i);
    mag[i] = data[o + 3] / 1000;
    const bvKey = data[o + 4] === -32768 ? 33 : Math.max(-20, Math.min(100, Math.round(data[o + 4] / 20)));   // 0.02-wide bins
    let c = lut.get(bvKey);
    if (!c) { c = bvToRgb(bvKey * 0.02); lut.set(bvKey, c); }
    // A little less saturated: the eye sees star colours faintly.
    tint.set([0.65 * c[0] + 0.35, 0.65 * c[1] + 0.35, 0.65 * c[2] + 0.35], 3 * i);
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geom.setAttribute('mag', new THREE.BufferAttribute(mag, 1));
  geom.setAttribute('tint', new THREE.BufferAttribute(tint, 3));
  const mat = new THREE.ShaderMaterial({
    vertexShader: pointVertex,
    fragmentShader: pointFragment,
    // Opaque pass, drawn just after the background: bodies drawn later cover
    // them (a transparent material would be drawn over the bodies).
    transparent: false,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      peak0: { value: 30 },
      peakScale: { value: 1 },
      level: { value: 1 },
      visibility: { value: 1 },
      sigma: { value: 1 },
      size: { value: 8 },
      twOn: { value: 0 },
      twUp: { value: new THREE.Vector3(0, 1, 0) },
      twR0: { value: 0 },
      twTau: { value: 0 },
      twDisp: { value: 0 },
      twTime: { value: 0 },
      ...airUniforms(),
    },
  });
  const pts = new THREE.Points(geom, mat);
  pts.frustumCulled = false;
  pts.renderOrder = -999;
  setStarScale(pts, dpr, dpr);
  return pts;
}

// A star's width is fixed on screen: sigma = 0.55 + 0.35 x the device's
// pixel ratio, in device pixels. Sprites are drawn in the canvas's own
// pixels, which the adaptive render scale (renderScale.ts) makes coarser,
// so sigma there is scaled by renderRatio / deviceRatio. Below 0.8 of a
// canvas pixel it is held at 0.8 and the peak lowered by the area ratio,
// so each star keeps its light.
export function setStarScale(points: THREE.Points, deviceRatio: number, renderRatio: number): void {
  const u = (points.material as THREE.ShaderMaterial).uniforms;
  const want = (0.55 + 0.35 * deviceRatio) * (renderRatio / deviceRatio);
  const sigma = Math.max(0.8, want);
  u.sigma.value = sigma;
  u.size.value = Math.ceil(7 * sigma) + 1;
  u.peakScale.value = (want / sigma) ** 2;
}

// Twinkling for a camera heightKm above the Earth's surface, with the
// local zenith in render axes (null: not near the Earth). Off above 30 km
// and when the viewer asks for reduced motion. The profile's numbers are
// worked out again only when the height changes by 50 m.
let twCache: { h: number; t: ReturnType<typeof twinkleAt> } | null = null;
export function setStarTwinkle(points: THREE.Points, heightKm: number | null, up: THREE.Vector3 | null, timeS: number, reducedMotion: boolean): void {
  const u = (points.material as THREE.ShaderMaterial).uniforms;
  const on = heightKm !== null && up !== null && heightKm < 30 && !reducedMotion;
  u.twOn.value = on ? 1 : 0;
  if (!on) return;
  const h = Math.max(0, heightKm * 1000);
  if (!twCache || Math.abs(twCache.h - h) > 50) twCache = { h, t: twinkleAt(h) };
  u.twR0.value = twCache.t.R0;
  u.twTau.value = twCache.t.tau;
  u.twDisp.value = twCache.t.disp;
  (u.twUp.value as THREE.Vector3).copy(up);
  u.twTime.value = timeS % 300;         // keeps the hash's arguments small
}
