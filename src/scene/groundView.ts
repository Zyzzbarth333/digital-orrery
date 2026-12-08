// src/scene/groundView.ts
//
// The camera standing on the Earth (docs/frontend/ground-view.md,
// docs/frontend/camera.md#on-the-ground): an eye 1.7 m above the WGS-84
// ellipsoid at a place, carried round by the Earth's body-fixed frame and
// aimed by azimuth and altitude in the place's east-north-up frame, with
// the field of view as the zoom. Under it, the horizon mask: a dark disc on
// the plane tangent to the ellipsoid, whose edge sits at the horizon's dip
// below level, outlined, with the cardinal points on it. Over it, as a
// switch, an altitude-azimuth grid.
//
// Over the sky, the twilight dome (TwilightDome): the air's own light by
// the Sun's altitude, black at night, through the twilight stages to a
// flat pale sky by day, whose brightness dims the stars (skyDimMag).
//
// The Earth's mesh turns with the body-fixed frame (lighting.ts orient):
// its local axes are the ITRF's, the frame site.js places the observer in.
// The eye is placed from the mesh's position and quaternion, not its
// matrix, which carries the ellipsoid's scale. Mask, grid and camera all
// take the same frame, so the horizon holds still on the screen while the
// sky turns.

import * as THREE from 'three';
import { siteOf } from '@digital-orrery/physics/site.js';
import type { Place } from '../app/place';
import { ScreenLines } from './screenLines';
import { UNIT_KM } from './units';

const DEG = Math.PI / 180;
// The eye above the ellipsoid, km: the spec's 1.7 m, until terrain gives a ground.
const EYE_KM = 0.0017;
const WGS84_A = 6378.137, WGS84_F = 1 / 298.257223563, E2 = WGS84_F * (2 - WGS84_F);
// The look's limits (the spec's): altitude, and the field of view as the zoom.
const ALT_MIN = -5, ALT_MAX = 90, FOV_MIN = 10, FOV_MAX = 100;
// The grid's sphere, km: inside the mask's edge (2.3 km for a 1.7 m eye),
// so the mask never hides it, and in front of everything else drawn.
const GRID_KM = 1;
// Circles drawn as chords this many degrees long: at a 10 deg field their
// sag is under 2 px.
const STEP_DEG = 2;
const GRID_ALT_TOP = 80;               // the meridians stop at the 80 deg circle, short of the zenith
// DESIGN.md: the bezel round the sky for the ground, label-dim for its marks.
const MASK_COLOUR = new THREE.Color(0x1b1a17);
const LINE_COLOUR = 0xb9ad92;
const EDGE_HALF_PX = 0.6, EDGE_ALPHA = 0.7;
const GRID_HALF_PX = 0.5, GRID_ALPHA = 0.3;
const CARDINALS: [string, string][] = [['N', 'North'], ['E', 'East'], ['S', 'South'], ['W', 'West']];

// The twilight dome's colours by the Sun's true altitude (deg), DESIGN.md
// tokens: black at astronomical dusk (-18) and below, the chart tints'
// indigo (#24204a) at nautical dusk (-12) and their blue (#2c4a7c) at civil
// dusk (-6), and the sky's pale blue-grey (#8fa9bf, its names' colour) at
// sunset (0) and all day. Between them the light is mixed linearly.
const TWILIGHT: readonly (readonly [number, number])[] = [[-18, 0x000000], [-12, 0x24204a], [-6, 0x2c4a7c], [0, 0x8fa9bf]];
// The stars dimmed by the sky's light (mag) at the same altitudes: none in
// the dark, 2 and 5 through twilight (the faintest seen 6.5, then about
// 4.5 and 1.5), and 12 at sunset and by day, which leaves none drawn (the
// point layer draws to 1/512 of white, about magnitude 10.5 in the dark).
const SKY_DIM: readonly (readonly [number, number])[] = [[-18, 0], [-12, 2], [-6, 5], [0, 12]];
// Toward the horizon and the Sun's azimuth the dome shows the stage the
// Sun reaches this much higher (deg), fading upward over GLOW_FALL.
const GLOW_DEG = 6, GLOW_FALL = 15;
// The dome's radius, km: beyond the mask's edge (2.3 km), nearer than any
// satellite or body, so the depth test keeps it off the ground and puts
// it in front of everything in the sky.
const DOME_KM = 50;
// With the Sun up, only the Sun, the Moon and planets brighter than this
// (V, after extinction) are shown.
export const DAY_MAG = -1;

// A table of [altitude, value] at the twilight altitudes, read linearly,
// held at its ends.
function along(t: readonly (readonly [number, number])[], alt: number): number {
  if (alt <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++) {
    if (alt <= t[i][0]) return t[i - 1][1] + (t[i][1] - t[i - 1][1]) * (alt - t[i - 1][0]) / (t[i][0] - t[i - 1][0]);
  }
  return t[t.length - 1][1];
}

// How far the sky's light dims the stars (mag) with the Sun at a true
// altitude (deg).
function skyDimMag(sunAltDeg: number): number { return along(SKY_DIM, sunAltDeg); }

const domeVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vDir;
void main() {
  vDir = position;                   // the sphere is centred on the eye
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}
`;
const domeFragment = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 zenith;          // the local up, render axes
uniform vec3 sunDir;          // the Sun's true direction, render axes
uniform float sunAlt;         // its true altitude, deg
uniform float level;          // 1 / exposure: a display level through the HDR output
uniform vec3 c18, c12, c6, c0;
varying vec3 vDir;
vec3 stage(float alt) {
  vec3 c = mix(c18, c12, clamp((alt + 18.0) / 6.0, 0.0, 1.0));
  c = mix(c, c6, clamp((alt + 12.0) / 6.0, 0.0, 1.0));
  return mix(c, c0, clamp((alt + 6.0) / 6.0, 0.0, 1.0));
}
void main() {
  #include <logdepthbuf_fragment>
  vec3 d = normalize(vDir);
  float s = dot(d, zenith);
  vec3 hd = d - s * zenith, hs = sunDir - dot(sunDir, zenith) * zenith;
  float toward = length(hd) > 1e-6 && length(hs) > 1e-6 ? 0.5 + 0.5 * dot(normalize(hd), normalize(hs)) : 0.5;
  float low = exp(-max(degrees(asin(clamp(s, -1.0, 1.0))), 0.0) / ${GLOW_FALL.toFixed(1)});
  gl_FragColor = vec4(stage(sunAlt + ${GLOW_DEG.toFixed(1)} * low * toward * toward) * level, 1.0);
  #include <colorspace_fragment>
}
`;

// The twilight dome: a sphere about the eye whose light is added to all
// that the sky shows, as the air's own light is: to the Milky Way and the
// stars (for added light, the same as lying behind them), and to the
// bodies' discs, so the dark part of a crescent Moon by day takes the
// sky's colour rather than standing black on it. Drawn after the opaque
// pass and depth tested, it stays off the ground (the mask). Its colour
// is the twilight stage of the Sun's true altitude (TWILIGHT), flat by
// day; in twilight the sky toward the Sun's azimuth and near the horizon
// shows the stage a little further on. Not drawn while it would add
// nothing.
class TwilightDome {
  readonly mesh: THREE.Mesh;
  private material: THREE.ShaderMaterial;

  constructor() {
    const [c18, c12, c6, c0] = TWILIGHT.map(([, c]) => ({ value: new THREE.Color(c) }));
    this.material = new THREE.ShaderMaterial({
      vertexShader: domeVertex, fragmentShader: domeFragment,
      side: THREE.BackSide, transparent: true, depthWrite: false, toneMapped: false,
      blending: THREE.AdditiveBlending,
      uniforms: { zenith: { value: new THREE.Vector3(0, 0, 1) }, sunDir: { value: new THREE.Vector3(0, 0, -1) }, sunAlt: { value: -90 }, level: { value: 1 }, c18, c12, c6, c0 },
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(DOME_KM / UNIT_KM, 64, 32), this.material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  // Each frame on the ground: the zenith and the Sun's true direction
  // (render axes, unit) and altitude (deg), and the display level.
  update(zenith: THREE.Vector3, sunDir: THREE.Vector3, sunAltDeg: number, level: number, on: boolean): void {
    const u = this.material.uniforms;
    (u.zenith.value as THREE.Vector3).copy(zenith);
    (u.sunDir.value as THREE.Vector3).copy(sunDir);
    u.sunAlt.value = sunAltDeg;
    u.level.value = level;
    this.mesh.visible = on && sunAltDeg + GLOW_DEG > TWILIGHT[0][0];
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}

export class GroundView {
  // Where the camera looks: azimuth clockwise from north, altitude above
  // level, and the vertical field of view, all degrees.
  look = { azDeg: 0, altDeg: 0, fovDeg: 60 };
  place: Place = { lat: 0, lon: 0, heightM: 0 };
  private site = siteOf(0, 0, EYE_KM);
  private enu = new THREE.Quaternion();          // east, north, up (x, y, z) -> ITRF
  private frame = new THREE.Quaternion();        // east, north, up -> render, this frame
  private up = new THREE.Vector3(0, 0, 1);       // the local up in render axes, this frame
  private eye = new THREE.Vector3();
  private view = new THREE.Quaternion();
  private lookQ = new THREE.Quaternion();
  private toLocal = new THREE.Quaternion();
  private m = new THREE.Matrix4();
  private v = new THREE.Vector3();
  private w = new THREE.Vector3();
  private group = new THREE.Group();
  private disc: THREE.Mesh;
  private discMaterial: THREE.MeshBasicMaterial;
  private edge = new ScreenLines(360 / STEP_DEG, LINE_COLOUR);
  private grid = new ScreenLines(8 * (360 / STEP_DEG) + 24 * (GRID_ALT_TOP / STEP_DEG + 1), LINE_COLOUR);
  private marks: HTMLDivElement[] = [];
  private dip = 0;                               // the horizon's dip, rad
  private rimUnits = 1;                          // the mask's radius, render units
  private dome = new TwilightDome();
  private sunDir = new THREE.Vector3(0, 0, -1);  // the Sun's true direction, render axes (setSun)
  // The Sun's true altitude, deg, as of the last setSun.
  sunAltDeg = -90;

  constructor(scene: THREE.Scene, overlay?: HTMLElement) {
    // The mask: opaque and writing depth, drawn after the sky's layers
    // (which are drawn first and write none), so it covers the stars and
    // the depth test hides any body or satellite beyond it.
    this.discMaterial = new THREE.MeshBasicMaterial({ color: MASK_COLOUR.clone(), side: THREE.DoubleSide, toneMapped: false });
    this.disc = new THREE.Mesh(new THREE.CircleGeometry(1, 256), this.discMaterial);
    this.disc.frustumCulled = false;
    // The outline is drawn over the mask's own edge, which it would fight.
    this.edge.material.depthTest = false;
    this.edge.mesh.renderOrder = 1;
    this.grid.mesh.visible = false;
    this.group.add(this.disc, this.edge.mesh, this.grid.mesh);
    this.group.visible = false;
    scene.add(this.group, this.dome.mesh);
    // The cardinal points, labelled as the constellations' names are.
    if (overlay) {
      this.marks = CARDINALS.map(([text, name], i) => {
        const el = document.createElement('div');
        el.className = 'sky-name cardinal';
        el.textContent = text;
        el.title = `${name}, azimuth ${i * 90}°`;
        el.hidden = true;
        overlay.appendChild(el);
        return el;
      });
    }
    this.setPlace(this.place);
  }

  // The local up in render axes, as of the last pose.
  get zenith(): THREE.Vector3 { return this.up; }

  // The eye's place on the Earth (site.js): its ITRF position (km) and
  // local axes.
  get eyeSite(): Readonly<ReturnType<typeof siteOf>> { return this.site; }

  // Stand at a place: the eye 1.7 m over the ellipsoid there, whatever
  // height the place keeps (that feeds the satellite plate's passes).
  setPlace(p: Place): void {
    this.place = { lat: p.lat, lon: p.lon, heightM: p.heightM };
    this.site = siteOf(p.lat, p.lon, EYE_KM);
    const { E, N, U } = this.site;
    this.m.makeBasis(this.v.fromArray(E), this.w.fromArray(N), new THREE.Vector3().fromArray(U));
    this.enu.setFromRotationMatrix(this.m);
    this.dip = this.horizonDipDeg(EYE_KM * 1000) * DEG;
    // The disc's edge at the dip: as far out as the eye's height over tan(dip).
    this.rimUnits = EYE_KM / Math.tan(this.dip) / UNIT_KM;
    const h = EYE_KM / UNIT_KM;
    this.disc.scale.set(this.rimUnits, this.rimUnits, 1);
    this.disc.position.set(0, 0, -h);
    this.buildLines();
  }

  // The horizon's geometric dip (deg) for an eye this high (m) above the
  // ellipsoid: acos(R / (R + h)), R the ellipsoid's radius of curvature in
  // the meridian at the place's latitude.
  horizonDipDeg(eyeHeightM: number): number {
    const s = Math.sin(this.place.lat * DEG);
    const R = (WGS84_A * (1 - E2)) / Math.pow(1 - E2 * s * s, 1.5);
    const h = eyeHeightM / 1000;
    return Math.atan2(Math.sqrt(h * (2 * R + h)), R) / DEG;
  }

  // The camera this frame, in the scene's render axes: the eye, and the
  // turn that aims the camera's -z along the look with its +y up the
  // vertical. earthMesh: the Earth's mesh, placed and turned for the
  // frame's time (utcMs) already. The objects returned are reused.
  pose(_utcMs: number, earthMesh: THREE.Object3D): { position: THREE.Vector3; quaternion: THREE.Quaternion } {
    const q = earthMesh.quaternion;
    this.eye.fromArray(this.site.r).multiplyScalar(1 / UNIT_KM).applyQuaternion(q).add(earthMesh.position);
    this.frame.copy(q).multiply(this.enu);
    this.up.set(0, 0, 1).applyQuaternion(this.frame);
    this.group.position.copy(this.eye);
    this.group.quaternion.copy(this.frame);
    this.group.updateMatrixWorld(true);
    // The camera's right, up and back (-forward) as columns, in east-north-up.
    const az = this.look.azDeg * DEG, alt = this.look.altDeg * DEG;
    const sz = Math.sin(az), cz = Math.cos(az), sa = Math.sin(alt), ca = Math.cos(alt);
    this.m.set(
      cz, -sa * sz, -ca * sz, 0,
      -sz, -sa * cz, -ca * cz, 0,
      0, ca, -sa, 0,
      0, 0, 0, 1);
    this.lookQ.setFromRotationMatrix(this.m);
    this.view.copy(this.frame).multiply(this.lookQ);
    return { position: this.eye, quaternion: this.view };
  }

  // Turn the look by degrees: the azimuth wraps, the altitude is held
  // between -5 and 90.
  turn(dAzDeg: number, dAltDeg: number): void {
    this.look.azDeg = (((this.look.azDeg + dAzDeg) % 360) + 360) % 360;
    this.look.altDeg = Math.max(ALT_MIN, Math.min(ALT_MAX, this.look.altDeg + dAltDeg));
  }

  // Widen (factor > 1) or narrow the field of view, held between 10 and 100 deg.
  zoom(factor: number): void {
    this.look.fovDeg = Math.max(FOV_MIN, Math.min(FOV_MAX, this.look.fovDeg * factor));
  }

  // Turn the look to an azimuth and altitude (deg), the altitude held as
  // turn holds it. below: the asked altitude is under the horizon.
  aimAt(azDeg: number, altDeg: number): { below: boolean } {
    this.look.azDeg = ((azDeg % 360) + 360) % 360;
    this.look.altDeg = Math.max(ALT_MIN, Math.min(ALT_MAX, altDeg));
    return { below: altDeg < 0 };
  }

  // Look toward a direction in render axes (its altitude held as turn holds it).
  lookToward(d: THREE.Vector3): void {
    const l = this.v.copy(d).normalize().applyQuaternion(this.toLocal.copy(this.frame).invert());
    this.look.azDeg = ((Math.atan2(l.x, l.y) / DEG) + 360) % 360;
    this.look.altDeg = Math.max(ALT_MIN, Math.min(ALT_MAX, Math.asin(Math.max(-1, Math.min(1, l.z))) / DEG));
  }

  // Whether a direction from the eye (render axes) is under the mask's
  // edge, as of the last pose.
  belowHorizon(d: THREE.Vector3): boolean {
    return d.dot(this.up) / d.length() < -Math.sin(this.dip);
  }

  // How much of a disc of this angular radius (rad), centred in a
  // direction (render axes), is above the mask's edge: 0 to 1.
  shareAbove(d: THREE.Vector3, radius: number): number {
    const alt = Math.asin(Math.max(-1, Math.min(1, d.dot(this.up) / d.length())));
    return Math.max(0, Math.min(1, (alt + this.dip + radius) / (2 * radius)));
  }

  setVisible(on: boolean): void {
    this.group.visible = on;
    if (!on) { this.dome.mesh.visible = false; for (const el of this.marks) el.hidden = true; }
  }

  // The Sun's true (geometric) direction from the eye this frame (render
  // axes), after pose: the twilight stage. Returns how much the sky's
  // light leaves of the stars, 10^(-0.4 skyDimMag), for the visibility
  // the sky's layers take.
  setSun(dir: THREE.Vector3): number {
    this.sunDir.copy(dir).normalize();
    this.sunAltDeg = Math.asin(Math.max(-1, Math.min(1, this.sunDir.dot(this.up)))) / DEG;
    return 10 ** (-0.4 * skyDimMag(this.sunAltDeg));
  }

  setGrid(on: boolean): void { this.grid.mesh.visible = on; }

  // Each frame in ground mode, after pose: the marks at the display level
  // (1 / the exposure the output pass applies), as the sky's lines are.
  draw(cssWidth: number, level: number): void {
    this.dome.update(this.up, this.sunDir, this.sunAltDeg, level, this.group.visible);
    this.discMaterial.color.copy(MASK_COLOUR).multiplyScalar(level);
    for (const l of [this.edge, this.grid]) {
      l.setViewWidth(cssWidth);
      l.material.uniforms.level.value = level;
    }
  }

  // The cardinal points at their places on the mask's edge, once the
  // camera is turned for the frame (w, h: the sky's CSS pixels).
  label(camera: THREE.Camera, w: number, h: number): void {
    const eye = EYE_KM / UNIT_KM;
    this.marks.forEach((el, i) => {
      const az = i * 90 * DEG;
      const p = this.v.set(this.rimUnits * Math.sin(az), this.rimUnits * Math.cos(az), -eye).applyMatrix4(this.group.matrixWorld);
      if (this.w.copy(p).applyMatrix4(camera.matrixWorldInverse).z >= 0) { el.hidden = true; return; }
      p.project(camera);
      const x = ((p.x + 1) / 2) * w, y = ((1 - p.y) / 2) * h;
      el.hidden = x < -40 || x > w + 40 || y < -40 || y > h + 40;
      if (!el.hidden) el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    });
  }

  dispose(): void {
    this.group.removeFromParent();
    this.disc.geometry.dispose();
    this.discMaterial.dispose();
    this.edge.dispose();
    this.grid.dispose();
    this.dome.dispose();
    for (const el of this.marks) el.remove();
  }

  // The mask's outline at its edge, and the grid: circles every 10 deg of
  // altitude to 80, and meridians every 15 deg of azimuth from the edge up
  // to the 80 deg circle, in the place's east-north-up frame.
  private buildLines(): void {
    const eye = EYE_KM / UNIT_KM, r = GRID_KM / UNIT_KM, n = 360 / STEP_DEG;
    const a = new THREE.Vector3(), b = new THREE.Vector3();
    const onRim = (azDeg: number, out: THREE.Vector3) => out.set(this.rimUnits * Math.sin(azDeg * DEG), this.rimUnits * Math.cos(azDeg * DEG), -eye);
    for (let i = 0; i < n; i++) this.edge.set(i, onRim(i * STEP_DEG, a), onRim((i + 1) * STEP_DEG, b), EDGE_HALF_PX, EDGE_HALF_PX, EDGE_ALPHA, EDGE_ALPHA);
    this.edge.commit();
    const onSphere = (azDeg: number, altDeg: number, out: THREE.Vector3) => {
      const az = azDeg * DEG, alt = altDeg * DEG;
      return out.set(r * Math.cos(alt) * Math.sin(az), r * Math.cos(alt) * Math.cos(az), r * Math.sin(alt));
    };
    let k = 0;
    const seg = (az0: number, alt0: number, az1: number, alt1: number) =>
      this.grid.set(k++, onSphere(az0, alt0, a), onSphere(az1, alt1, b), GRID_HALF_PX, GRID_HALF_PX, GRID_ALPHA, GRID_ALPHA);
    for (let alt = 10; alt <= GRID_ALT_TOP; alt += 10) for (let i = 0; i < n; i++) seg(i * STEP_DEG, alt, (i + 1) * STEP_DEG, alt);
    const edgeAlt = -this.dip / DEG;
    for (let az = 0; az < 360; az += 15) {
      seg(az, edgeAlt, az, STEP_DEG);
      for (let alt = STEP_DEG; alt < GRID_ALT_TOP; alt += STEP_DEG) seg(az, alt, az, alt + STEP_DEG);
    }
    for (; k < this.grid.capacity; k++) this.grid.clear(k);
    this.grid.commit();
  }
}
