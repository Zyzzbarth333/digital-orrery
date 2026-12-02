// src/scene/magnetic.ts
//
// The planets' magnetic fields and their auroras, two switches in the
// rail's Guides section, off by default (docs/physics/magnetic-fields.md):
//
//   magnetic  field lines of Earth (IGRF-14), Jupiter (JRM33 + con2020),
//             Saturn (Cassini 11), Uranus and Neptune (Voyager's offset
//             tilted dipoles), traced from the surface in the body's own
//             frame and shaded by |B| on the console's ramp, sheen where
//             strong to engraving where weak; the dipole's axis through its
//             centre, and a legend for the focused body.
//   aurora    the Earth's ovals from Starkov's model driven by the day's Kp,
//             green 557.7 nm low and red 630.0 nm higher, on the night side;
//             Jupiter's main emission and Io's footprint spot, and Saturn's
//             main oval, in false colour (they shine in the ultraviolet).
//
// The lines are fixed in each body's frame, so they are traced once (a few
// milliseconds a frame until done, focused body first) and then only
// turned with the body. The physics loads the first time either is on.
//
// Field lines do not move; what moves along them is trapped particles.
// Each closed line carries a faint pulse, a particle bouncing between its
// mirror points at the speed the kept magnetic moment allows (bounceTrack:
// fast over the equator, slowing to a stop where it mirrors). Real bounces
// take a fraction of a second to minutes; here each takes seconds, longer
// on longer lines (as the square root of the real period's path, so the
// outer lines still move). The pulses stop while time is held and are not
// drawn at all with reduced motion.
//
// This file traces the planets' field lines and draws their magnetopauses
// and bow shocks; its parts draw the auroras (auroraLayer.ts), the
// radiation belts (beltLayer.ts), the Sun's field (sunFieldLayer.ts) and
// Mars's crust (marsCrustLayer.ts), with the shaders in magneticShaders.ts.

import * as THREE from 'three';
import { BODY_BY_KEY, type BodyKey } from './catalogue';
import { getJson } from '../browser/fetchData.js';
import { UNIT_KM } from './units';
import { fillLegend, pxPerRad } from './view';
import { TagPool } from './tagPool';
import { norm } from '@digital-orrery/physics/vec.js';
import { AU_KM } from '@digital-orrery/physics/constants.js';
import { DECADES, fmtGauss, lineMaterial } from './magneticShaders';
import { Auroras } from './auroraLayer';
import { Belts } from './beltLayer';
import { SunField } from './sunFieldLayer';
import { MarsCrust } from './marsCrustLayer';

export type MagneticKey = 'magnetic' | 'aurora' | 'belts';
// The physics the layer and its parts use, loaded the first time a switch
// goes on.
export interface Mods {
  mag: typeof import('@digital-orrery/physics/magnetic.js');
  aur: typeof import('@digital-orrery/physics/aurora.js');
  belts: typeof import('@digital-orrery/physics/belts.js');
  ov: typeof import('@digital-orrery/physics/ovation.js');
  rc: typeof import('@digital-orrery/physics/ringCurrent.js');
  sf: typeof import('@digital-orrery/physics/sunField.js');
  t89: typeof import('@digital-orrery/physics/t89.js');
  bnd: typeof import('@digital-orrery/physics/boundaries.js');
}
type Bnd = Mods['bnd'];
export type Model = NonNullable<ReturnType<Mods['mag']['magneticModel']>>;
type V3 = [number, number, number];

const BODIES: BodyKey[] = ['mercury', 'earth', 'jupiter', 'saturn', 'uranus', 'neptune', 'ganymede'];
const BUDGET_MS = 3;                       // tracing per frame
// Seed latitudes (magnetic, toward the end field lines leave) per body.
const SEEDS: Record<string, number[]> = {
  mercury: [20, 35, 45, 55, 62, 68], ganymede: [15, 30, 40, 50, 60, 68], earth: [20, 35, 45, 55, 62, 68], jupiter: [15, 30, 45, 55, 62, 68, 74], saturn: [20, 35, 45, 55, 62, 68],
  uranus: [15, 30, 45, 55, 62, 68], neptune: [15, 30, 45, 55, 62, 68],
};
const N_LON = 12;
const PULSE_S = 1.6;                       // a bounce's display period per square root of its path in radii

export interface BodyLines {
  model: Model;
  // The model the lines are traced in: model itself, or for the Earth IGRF
  // with T89 for the Sun direction lineSun; built once its lines are drawn
  // (the last set stays up while the next is traced).
  lineModel: Model; lineSun: V3 | null; built: boolean;
  surface: { eq: number; pol: number };
  seeds: { p: V3; keepOpenOnly: boolean }[];
  next: number;
  pos: number[]; str: number[]; index: number[];
  bnc: number[];              // per point: bounce coordinate, display period, phase
  bRef: number;
  mesh: THREE.LineSegments | null;
  axis: THREE.LineSegments | null;
  range: [number, number];
}

// Past a planet's own field, what each body's lines include.
const EXTERNAL: Partial<Record<BodyKey, string>> = {
  earth: 'T89 bends the lines with the magnetopause, tail and ring currents; they end at the magnetopause of the date’s solar wind (Shue et al. 1998), drawn with the bow shock ahead of it.',
  jupiter: 'Internal field and the current sheet; the magnetopause and bow shock drawn for a quiet solar wind (Rutala et al. 2025).',
  saturn: 'Internal field and the ring current; the magnetopause drawn for a quiet solar wind (Pilkington et al. 2015).',
  ganymede: 'Its own dipole in a uniform field, Jupiter’s at its place.',
};
// The Earth's T89 lines are retraced after it has turned 7.5 deg under the Sun.
const COS_RETRACE = Math.cos((7.5 * Math.PI) / 180);
// Sun-fixed boundaries are redrawn after the body turns a quarter degree.
const COS_BND = Math.cos((0.25 * Math.PI) / 180);

export class MagneticLayer {
  readonly on: Record<MagneticKey, boolean> = { magnetic: false, aurora: false, belts: false };
  private mods: Mods | null = null;
  private loading: Promise<void> | null = null;
  private lines = new Map<BodyKey, BodyLines>();
  private earthYear = NaN;
  private lineMat = lineMaterial(1, true);
  private pulseTime = 0;
  private lastFrame = NaN;
  private reduced = matchMedia('(prefers-reduced-motion: reduce)');
  private axisMat = lineMaterial(0.9);
  // The auroras, radiation belts, the Sun's field and Mars's crust.
  private auroras = new Auroras();
  private belts = new Belts();
  private sunField: SunField;
  private marsCrust: MarsCrust;
  private groups = new Map<BodyKey, THREE.Group>();
  private legend: HTMLDivElement;
  private legendFor: string | null = null;
  private tags: TagPool;
  private m3 = new THREE.Matrix3();
  private m4 = new THREE.Matrix4();
  private v = new THREE.Vector3();
  private sunB = new THREE.Vector3();
  private w = new THREE.Vector3();
  // Kp drives the Earth's ovals and its T89 magnetosphere.
  private kpLoaded = false;

  constructor(private scene: THREE.Scene, overlay: HTMLElement, private baseUrl: string, sunAxes: (date: Date) => THREE.Matrix3) {
    this.tags = new TagPool(overlay);
    this.sunField = new SunField(scene, baseUrl, this.lineMat, sunAxes);
    this.marsCrust = new MarsCrust(scene, baseUrl);
    this.legend = document.createElement('div');
    this.legend.className = 'field-legend mag-legend';
    this.legend.hidden = true;
    overlay.appendChild(this.legend);
    for (const k of BODIES) {
      const g = new THREE.Group();
      g.matrixAutoUpdate = false;
      g.visible = false;
      g.renderOrder = 3;
      scene.add(g);
      this.groups.set(k, g);
    }
  }

  set(key: MagneticKey, on: boolean): void {
    this.on[key] = on;
    if (on && !this.loading) {
      this.loading = Promise.all([import('@digital-orrery/physics/magnetic.js'), import('@digital-orrery/physics/aurora.js'), import('@digital-orrery/physics/belts.js'), import('@digital-orrery/physics/ovation.js'), import('@digital-orrery/physics/ringCurrent.js'), import('@digital-orrery/physics/sunField.js'), import('@digital-orrery/physics/t89.js'), import('@digital-orrery/physics/boundaries.js')])
        .then(([mag, aur, belts, ov, rc, sf, t89, bnd]) => { this.mods = { mag, aur, belts, ov, rc, sf, t89, bnd }; })
        // A failed load (a redeploy renamed its chunks under an open tab, the
        // network dropped) is tried again the next time a layer goes on.
        .catch((e) => { console.warn('magnetic layer: not loaded:', e); this.loading = null; this.kpLoaded = false; throw e; });
    }
    if ((key === 'aurora' || key === 'magnetic') && on && !this.kpLoaded) {
      this.kpLoaded = true;
      void this.loading!.then(() => getJson(`${this.baseUrl}data/kp.json`))
        .then((j) => this.mods!.aur.installKp(j)).catch((e) => { console.warn('kp.json:', e); this.kpLoaded = false; });
    }
  }

  update(f: {
    camera: THREE.PerspectiveCamera; meshes: Map<BodyKey, THREE.Mesh>; materials: Map<BodyKey, THREE.ShaderMaterial>;
    focus: BodyKey | null; width: number; height: number; level: number; date: Date; running: boolean;
  }): void {
    this.tags.begin();
    const any = this.on.magnetic || this.on.aurora || this.on.belts;
    const m = this.mods;
    if (!any || !m) {
      for (const g of this.groups.values()) g.visible = false;
      this.sunField.hide();
      this.marsCrust.hide();
      this.legend.hidden = true; this.legendFor = null;
      this.hideTags();
      return;
    }
    const { mag, aur } = m;
    const scale = pxPerRad(f.camera.fov, f.height);
    const sunPos = f.meshes.get('sun')?.position;
    const order = [...BODIES].sort((a, b) => (a === f.focus ? -1 : b === f.focus ? 1 : 0));
    const t0 = performance.now();
    const spare = () => BUDGET_MS - (performance.now() - t0);

    // The Earth's field follows IGRF's secular change: retrace a year on.
    const year = Math.floor(mag.decimalYear(f.date));
    if (year !== this.earthYear) { this.drop('earth'); this.earthYear = year; this.auroras.newYear(); }

    for (const k of order) {
      const g = this.groups.get(k)!, mesh = f.meshes.get(k), mat = f.materials.get(k);
      if (!mesh || !mat) { g.visible = false; continue; }
      const body = BODY_BY_KEY[k];
      const d = mesh.position.length(), px = (body.radiusKm / UNIT_KM / d) * scale;
      g.visible = px > 1.5;
      if (!g.visible) continue;
      // Ganymede's lines in Jupiter's field at its place: retraced when that
      // field has changed by 8 %.
      if (k === 'ganymede') {
        const amb = this.jupiterFieldAt(mesh, f.meshes, f.materials, mat);
        const cur = this.lines.get(k)?.model.ambient as number[] | undefined;
        if (amb && (!cur || Math.hypot(amb[0] - cur[0], amb[1] - cur[1], amb[2] - cur[2]) > 0.08 * Math.hypot(cur[0], cur[1], cur[2]))) {
          this.drop(k);
          this.ambient = amb;
        }
      }
      // Saturn's ring current is tabulated first (a third of a second, a few
      // milliseconds a frame); its lines are traced through it.
      if (k === 'saturn' && !this.lines.has(k)) {
        this.rcTable ??= m.rc.ringCurrentTable();
        if (!this.rcTable.done && !this.rcTable.step(Math.max(0.5, spare()))) continue;
      }
      let L = this.lines.get(k);
      if (!L) L = this.start(k, f.date);
      // Body-fixed (units of the model's a) to render: the surface
      // material's toBody transposed, scaled, at the body's centre.
      const e = this.m3.copy(mat.uniforms.toBody.value as THREE.Matrix3).transpose().elements, s = L.model.a / UNIT_KM;
      this.m4.set(e[0] * s, e[3] * s, e[6] * s, mesh.position.x, e[1] * s, e[4] * s, e[7] * s, mesh.position.y, e[2] * s, e[5] * s, e[8] * s, mesh.position.z, 0, 0, 0, 1);
      g.matrix.copy(this.m4); g.matrixWorldNeedsUpdate = true;

      // The Sun in the body's frame.
      const sunB = sunPos ? this.sunB.copy(sunPos).sub(mesh.position).applyMatrix3(mat.uniforms.toBody.value as THREE.Matrix3).normalize() : this.sunB.set(1, 0, 0);

      // The Earth's lines in Tsyganenko's T89 for the day's Kp, which is
      // fixed to the Sun: a new set is traced once the Earth has turned
      // 7.5 degrees under it (half an hour) or Kp has changed level, and
      // the last set stays up meanwhile.
      // The lines end at the magnetopause (Shue et al. 1998 for the
      // solar wind of the date), retraced when it moves by 2 %.
      if (k === 'earth' && this.on.magnetic) {
        const kp = aur.kpAt(f.date.getTime()).kp, u = L.lineSun, mp = this.earthWind(f.date).mp;
        const turned = !u || u[0] * sunB.x + u[1] * sunB.y + u[2] * sunB.z < COS_RETRACE;
        const moved = !L.lineModel.mp || Math.abs(mp.r0 / L.lineModel.mp.r0 - 1) > 0.02 || Math.abs(mp.alpha - L.lineModel.mp.alpha) > 0.01;
        if ((turned || moved || m.t89.kpToIopt(kp) !== L.lineModel.iopt) && (L.built || L.lineModel === L.model)) {
          L.lineSun = [sunB.x, sunB.y, sunB.z];
          const T = m.t89.withT89(L.model, L.lineSun, kp);
          L.lineModel = { ...T, mp, within: m.bnd.insideBoundary(T.gsm, mp.r) };
          L.next = 0; L.pos = []; L.str = []; L.index = []; L.bnc = []; L.built = false;
        }
      }
      if (k === 'earth' || k === 'jupiter' || k === 'saturn') this.boundary(k, L, g, sunB, sunPos ? (mesh.position.distanceTo(sunPos) * UNIT_KM) / AU_KM : 1, (mesh.position.length() * UNIT_KM) / L.model.a, f);

      // Field lines, traced a few at a time.
      if (this.on.magnetic) {
        while (L.next < L.seeds.length && spare() > 0) this.traceOne(L);
        if (L.next >= L.seeds.length && !L.built) this.buildLines(k, L, g);
      }
      if (L.mesh) L.mesh.visible = this.on.magnetic;
      if (L.axis) L.axis.visible = this.on.magnetic;
      if (this.on.aurora) {
        if (k === 'earth') this.auroras.earthOval(m, L, g, sunB, f.date, spare);
        else if (k !== 'mercury') this.auroras.giantOval(m, k, L, g, spare, f.meshes, mat);
      }
      if (this.on.belts && k in m.belts.BELTS) this.belts.build(m, k, L, g, spare, this.on.belts);
      this.belts.fade(k, L, mesh, mat, this.on.belts);
      this.auroras.show(m, k, this.on.aurora);

      // A tag at the dipole's end for the focused body.
      if (k === f.focus && px > 10 && this.on.magnetic) this.poleTag(k, L, g, f.camera, f.width, f.height);
      if (k === f.focus && this.on.magnetic) this.boundaryTags(k, g, f.camera, f.width, f.height);
      if (k === f.focus && px > 10 && this.on.aurora && k === 'earth' && this.auroras.earthDrawn) {
        this.auroras.kpTag(m, g, sunB, L, (at, text, cls, title) => { const s = this.screen(at, f.camera, f.width, f.height); if (s) this.tag(s, text, cls, title); });
      }
    }
    this.lineMat.uniforms.level.value = f.level;
    this.axisMat.uniforms.level.value = f.level;
    // The pulses run on the wall clock while the sim clock runs.
    const now = performance.now() / 1000, dt = Number.isFinite(this.lastFrame) ? Math.min(now - this.lastFrame, 0.1) : 0;
    this.lastFrame = now;
    if (f.running && !this.reduced.matches) this.pulseTime += dt;
    this.lineMat.uniforms.time.value = this.pulseTime;
    this.lineMat.uniforms.pulse.value = this.reduced.matches ? 0 : 1;
    for (const b of this.bnds.values()) (b.mesh.material as THREE.ShaderMaterial).uniforms.level.value = f.level;
    this.sunField.setLevel(f.level);
    this.auroras.setLevel(f.level);
    this.belts.setLevel(f.level);

    this.marsCrust.update(f, this.on);
    this.sunField.update(m, f, spare, this.on.magnetic);

    // The legend: the focused body's, else none.
    const sunKey = this.sunField.legendKey;
    if (f.focus === 'sun' && this.on.magnetic && sunKey) {
      if (this.legendFor !== sunKey) { this.legendFor = sunKey; this.legend.hidden = false; fillLegend(this.legend, this.sunField.legend()); }
      this.hideTags();
      return;
    }
    if (f.focus === 'mars' && this.on.magnetic && this.marsCrust.drawn) {
      if (this.legendFor !== 'mars') { this.legendFor = 'mars'; this.legend.hidden = false; fillLegend(this.legend, MarsCrust.legend); }
      this.hideTags();
      return;
    }
    const lk = f.focus && this.lines.has(f.focus) && this.on.magnetic ? f.focus : null;
    const key = lk ? `${lk} ${this.lines.get(lk)!.mesh ? 'done' : 'tracing'} ${this.lines.get(lk)!.lineModel.source}` : null;
    if (key !== this.legendFor) {
      this.legendFor = key;
      this.legend.hidden = !lk;
      if (lk) this.drawLegend(lk, this.lines.get(lk)!);
    }
    this.hideTags();
  }

  // ---- field lines ----

  private ambient: V3 | null = null;

  // ---- magnetopauses and bow shocks ----
  //
  // The Earth's from the solar wind NOAA propagated to it (the last week),
  // else a quiet wind; Jupiter's and Saturn's from a quiet wind thinned as
  // 1/r^2. Drawn as rings round the Sun line and meridians, sun-fixed, so
  // their points are recomputed in the turning body's frame as it turns.
  private windRows: ReturnType<Bnd['parsePropagated']> | null = null;
  private windAsked = 0;
  private windLive: { at: number; w: ReturnType<Bnd['windNear']> } = { at: NaN, w: null };
  private bnds = new Map<BodyKey, { mesh: THREE.LineSegments; key: string; sun: V3; noseMp: V3; noseBs: V3 | null; r0: number; bs: number | null; text: string }>();
  private bndMat = lineMaterial(0.45);

  private earthWind(date: Date): { wind: { dp: number; bz: number; v: number; mach: number }; mp: ReturnType<Bnd['shue98']>; live: boolean; n: number; when: string } {
    const B = this.mods!.bnd, ms = date.getTime(), now = Date.now();
    // NOAA's file covers the last 7 days; ask for it when the clock is in
    // them, again every 10 minutes while it is.
    if (ms > now - 7 * 864e5 && ms < now + 2 * 3600e3 && now - this.windAsked > 10 * 60e3) {
      this.windAsked = now;
      void getJson(B.PROPAGATED_URL)
        .then((j) => { this.windRows = B.parsePropagated(j); this.windLive.at = NaN; }).catch((e) => console.warn('solar wind:', e));
    }
    if (!(Math.abs(this.windLive.at - ms) < 60e3)) this.windLive = { at: ms, w: B.windNear(this.windRows, ms) };
    const w = this.windLive.w, wind = B.solarWind(w ?? B.QUIET_WIND);
    // Kept to the ranges Shue et al. fitted.
    const mp = B.shue98(Math.min(Math.max(wind.dp, 0.5), 8.5), Math.min(Math.max(wind.bz, -18), 15));
    return { wind, mp, live: !!w, n: w?.n ?? B.QUIET_WIND.n, when: w ? new Date(ms).toISOString().slice(0, 16).replace('T', ' ') : '' };
  }

  private boundary(k: BodyKey, L: BodyLines, g: THREE.Group, sunB: THREE.Vector3, au: number, camR: number, f: { date: Date }): void {
    const B = this.mods!.bnd, old = this.bnds.get(k);
    if (!this.on.magnetic) { if (old) old.mesh.visible = false; return; }
    const sun: V3 = [sunB.x, sunB.y, sunB.z];
    type R = (c: number, phi: number) => number;
    let F: { X: number[]; Y: number[]; Z: number[] }, mp: R, bs: R | null = null, r0: number, rbs: number | null = null, flatten = 0, xMp: number, xBs = 0, key: string, text: string;
    if (k === 'earth') {
      const e = this.earthWind(f.date), m = L.model.dipole.m as number[];
      F = this.mods!.t89.gsmFrame([-m[0], -m[1], -m[2]], sun);
      const shock = B.bowShock(e.mp.r0, e.wind.mach);
      mp = e.mp.r; bs = shock.r; r0 = e.mp.r0; rbs = shock.nose; xMp = -30; xBs = -25;
      key = `${r0.toFixed(2)} ${e.mp.alpha.toFixed(3)} ${shock.nose.toFixed(2)}`;
      text = `${e.live ? `NOAA's solar wind at the Earth, ${e.when} UTC` : 'a quiet solar wind (no measurement for the date)'}: ${e.n.toFixed(1)} cm⁻³ at ${e.wind.v.toFixed(0)} km/s, ${e.wind.dp.toFixed(2)} nPa, Bz ${e.wind.bz.toFixed(1)} nT, Mach ${e.wind.mach.toFixed(1)}`;
    } else {
      const wind = B.solarWind(B.windAt(B.QUIET_WIND, au));
      F = B.sunFrame(sun);
      if (k === 'jupiter') {
        const m = B.rutala(B.RUTALA.magnetopause, wind.dp), s = B.rutala(B.RUTALA.bowShock, wind.dp);
        mp = m.r; bs = s.r; r0 = m.r0; rbs = s.r0; xMp = -90; xBs = -120;
      } else {
        const m = B.pilkington(wind.dp);
        mp = m.r; r0 = m.r0; flatten = m.flatten; xMp = -50;
      }
      key = `${r0.toFixed(2)}`;
      text = `a quiet solar wind thinned to ${au.toFixed(2)} AU: ${wind.dp.toFixed(3)} nPa`;
    }
    // Faded out as the camera comes inside the magnetopause's nose.
    const t = Math.min(Math.max((camR / r0 - 0.8) / 0.7, 0), 1), fade = t * t * (3 - 2 * t);
    if (old) (old.mesh.material as THREE.ShaderMaterial).uniforms.opacity.value = 0.45 * fade;
    const turned = !old || old.sun[0] * sun[0] + old.sun[1] * sun[1] + old.sun[2] * sun[2] < COS_BND;
    if (old && !turned && old.key === key) { old.mesh.visible = fade > 0; return; }
    const pos: number[] = [], str: number[] = [], idx: number[] = [];
    const add = (rows: (number[] | null)[][], s: number, closed: boolean) => {
      for (const row of rows) {
        let prev = -1;
        for (let j = 0; j < row.length; j++) {
          const q = row[j];
          if (!q) { prev = -1; continue; }
          const i = pos.length / 3; pos.push(q[0], q[1], q[2]); str.push(s);
          if (prev >= 0) idx.push(prev, i);
          prev = i;
        }
        void closed;
      }
    };
    const sweep = (r: R, x: number, s: number) => {
      // Rings 30 deg apart round the Sun line, meridians every 45 deg.
      const rings = B.boundaryMesh(F, r, { thetas: [10, 30, 60, 90, 120, 150], nPhi: 72, xMin: x, flatten });
      const ths: number[] = []; for (let t = 0; t <= 172; t += 2) ths.push(t);
      const mer = B.boundaryMesh(F, r, { thetas: ths, nPhi: 8, xMin: x, flatten });
      add(rings, s, true);
      // Transpose: one polyline per meridian.
      add(Array.from({ length: 8 }, (_, j) => mer.map((row) => row[j])), s, false);
    };
    sweep(mp, xMp, 0.55);
    if (bs) sweep(bs, xBs, 0.2);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('strength', new THREE.Float32BufferAttribute(str, 1));
    geo.setIndex(idx);
    const nose = (r: number): V3 => [F.X[0] * r, F.X[1] * r, F.X[2] * r];
    // The bow shock's tag on its dawn flank, 60 deg from the Sun line.
    const flank = (r: R | null): V3 | null => {
      if (!r) return null;
      const R0 = r(0.5, Math.PI / 2), gx = R0 * 0.5, gy = -R0 * Math.sin(Math.PI / 3);
      return [F.X[0] * gx + F.Y[0] * gy, F.X[1] * gx + F.Y[1] * gy, F.X[2] * gx + F.Y[2] * gy];
    };
    if (old) { old.mesh.geometry.dispose(); old.mesh.geometry = geo; old.mesh.visible = fade > 0; Object.assign(old, { key, sun, noseMp: nose(r0), noseBs: flank(bs), r0, bs: rbs, text }); return; }
    const mat = this.bndMat.clone();
    mat.uniforms.opacity.value = 0.45 * fade;
    const m = new THREE.LineSegments(geo, mat);
    m.frustumCulled = false; m.renderOrder = 3;
    g.add(m);
    this.bnds.set(k, { mesh: m, key, sun, noseMp: nose(r0), noseBs: flank(bs), r0, bs: rbs, text });
  }

  private boundaryTags(k: BodyKey, g: THREE.Group, camera: THREE.PerspectiveCamera, width: number, height: number): void {
    const b = this.bnds.get(k);
    if (!b?.mesh.visible) return;
    const unit = k === 'earth' ? 'R⊕' : k === 'jupiter' ? 'R♃' : 'R♄', name = BODY_BY_KEY[k].name;
    const src = k === 'earth' ? 'Shue et al. 1998' : k === 'jupiter' ? 'Rutala et al. 2025' : 'Pilkington et al. 2015';
    const s = this.screen(this.v.set(...b.noseMp).applyMatrix4(g.matrix), camera, width, height);
    if (s) this.tag(s, `MP ${b.r0.toFixed(1)} ${unit}`, 'guide-tag mag-pole', `${name}'s magnetopause (${src}), ${b.r0.toFixed(1)} ${unit} toward the Sun, for ${b.text}. Field lines past it are cut there`);
    if (b.noseBs && b.bs) {
      const s2 = this.screen(this.v.set(...b.noseBs).applyMatrix4(g.matrix), camera, width, height);
      const bsrc = k === 'earth' ? "its standoff from Farris and Russell 1994, its shape a hyperboloid flaring to the Mach cone" : 'Rutala et al. 2025';
      if (s2) this.tag(s2, `BS ${b.bs.toFixed(1)} ${unit}`, 'guide-tag mag-pole', `${name}'s bow shock (${bsrc}), ${b.bs.toFixed(1)} ${unit} toward the Sun at its nose (tagged on its dawn flank), where the solar wind slows to below its magnetosonic speed`);
    }
  }
  private rcTable: ReturnType<Mods['rc']['ringCurrentTable']> | null = null;
  // Jupiter's field (JRM33 + con2020) at a moon's place, in the moon's frame (nT).
  private jupiterFieldAt(moon: THREE.Mesh, meshes: Map<BodyKey, THREE.Mesh>, mats: Map<BodyKey, THREE.ShaderMaterial>, moonMat: THREE.ShaderMaterial): V3 | null {
    const jm = meshes.get('jupiter'), jmat = mats.get('jupiter');
    if (!jm || !jmat || !this.mods) return null;
    const J = this.mods.mag.magneticModel('jupiter')!, toJ = jmat.uniforms.toBody.value as THREE.Matrix3;
    const p = this.w.copy(moon.position).sub(jm.position).applyMatrix3(toJ).multiplyScalar(UNIT_KM / J.a);
    const b = J.field(p.x, p.y, p.z, [0, 0, 0]);
    const v = this.w.set(b[0], b[1], b[2]).applyMatrix3(this.m3.copy(toJ).transpose()).applyMatrix3(moonMat.uniforms.toBody.value as THREE.Matrix3);
    return [v.x, v.y, v.z];
  }

  private start(k: BodyKey, date: Date): BodyLines {
    const mag = this.mods!.mag;
    let model = mag.magneticModel(k, date)!;
    if (k === 'ganymede' && this.ambient) model = mag.withAmbient(model, this.ambient);
    if (k === 'saturn' && this.rcTable?.done) model = mag.withField(model, this.rcTable.field, 'with the Connerney et al. 1983 ring current');
    const [ra, , rc] = BODY_BY_KEY[k].radiiKm;
    const surface = { eq: ra / model.a, pol: rc / model.a };
    const lats = SEEDS[k];
    const seeds = mag.seedPoints(model, surface, lats, N_LON).map((s) => ({ p: s.p as V3, keepOpenOnly: false }));
    // The other hemisphere's highest latitudes, for the open lines only.
    for (const s of mag.seedPoints(model, surface, lats.slice(-2).map((l) => -l), N_LON)) seeds.push({ p: s.p as V3, keepOpenOnly: true });
    // The field's top at the surface, for the shading's scale.
    const b: V3 = [0, 0, 0];
    let bRef = 0;
    for (const s of seeds) bRef = Math.max(bRef, norm(model.field(s.p[0], s.p[1], s.p[2], b)));
    const L: BodyLines = { model, lineModel: model, lineSun: null, built: false, surface, seeds, next: 0, pos: [], str: [], index: [], bnc: [], bRef, mesh: null, axis: null, range: [Infinity, 0] };
    this.lines.set(k, L);
    return L;
  }

  private traceOne(L: BodyLines): void {
    const s = L.seeds[L.next++];
    const t = this.mods!.mag.traceLine(L.lineModel, s.p, L.surface);
    if (s.keepOpenOnly && t.closed) return;
    if (t.strength.length < 3) return;
    const base = L.pos.length / 3, n = t.strength.length;
    // A trapped particle's bounce on a closed line: its period on screen
    // grows as the square root of the real one's path (in units of the
    // model's radius a, as the points are).
    const b = this.mods!.mag.bounceTrack(t);
    const period = b ? PULSE_S * Math.sqrt(b.total) : 0;
    const phase = (L.next * 0.618034) % 1;
    for (let i = 0; i < n; i++) {
      L.bnc.push(b ? b.x[i] : 0, period, phase);
      L.pos.push(t.points[3 * i], t.points[3 * i + 1], t.points[3 * i + 2]);
      const B = t.strength[i];
      L.str.push(Math.log10(B / L.bRef) / DECADES + 1);
      if (Math.hypot(t.points[3 * i], t.points[3 * i + 1], t.points[3 * i + 2]) < 1.02) { L.range[0] = Math.min(L.range[0], B); L.range[1] = Math.max(L.range[1], B); }
      if (i) L.index.push(base + i - 1, base + i);
    }
  }

  private buildLines(k: BodyKey, L: BodyLines, g: THREE.Group): void {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(L.pos, 3));
    geo.setAttribute('strength', new THREE.Float32BufferAttribute(L.str, 1));
    geo.setAttribute('bounce', new THREE.Float32BufferAttribute(L.bnc, 3));
    geo.setIndex(L.index);
    L.built = true;
    L.pos = []; L.str = []; L.index = []; L.bnc = [];
    if (L.mesh) { L.mesh.geometry.dispose(); L.mesh.geometry = geo; return; }
    L.mesh = new THREE.LineSegments(geo, this.lineMat);
    L.mesh.frustumCulled = false;
    L.mesh.renderOrder = 3;
    g.add(L.mesh);
    // The dipole axis through its centre, 1.6 a each way.
    const centre = L.model.dipole.centre as number[], m = L.model.dipole.m as number[], M = norm(m), u = m.map((x: number) => x / M);
    const ag = new THREE.BufferGeometry();
    ag.setAttribute('position', new THREE.Float32BufferAttribute([...centre.map((c: number, i: number) => c - 1.6 * u[i]), ...centre, ...centre, ...centre.map((c: number, i: number) => c + 1.6 * u[i])], 3));
    ag.setAttribute('strength', new THREE.Float32BufferAttribute([0.35, 0.35, 0.95, 0.95], 1));
    L.axis = new THREE.LineSegments(ag, this.axisMat);
    L.axis.frustumCulled = false;
    L.axis.renderOrder = 3;
    g.add(L.axis);
    void k;
  }

  private drop(k: BodyKey): void {
    const L = this.lines.get(k);
    if (!L) return;
    for (const o of [L.mesh, L.axis]) if (o) { o.parent?.remove(o); o.geometry.dispose(); }
    this.lines.delete(k);
    this.belts.drop(k);
    if (k === 'earth') this.auroras.dropEarth();
  }

  // ---- labels ----

  private poleTag(k: BodyKey, L: BodyLines, g: THREE.Group, camera: THREE.PerspectiveCamera, width: number, height: number): void {
    const { centre, m, tilt } = L.model.dipole, M = norm(m);
    const end = this.v.set(centre[0] + (1.6 * m[0]) / M, centre[1] + (1.6 * m[1]) / M, centre[2] + (1.6 * m[2]) / M).applyMatrix4(g.matrix);
    const s = this.screen(end, camera, width, height);
    if (s) this.tag(s, `B ${tilt.toFixed(1)}°`, 'guide-tag mag-pole', `${BODY_BY_KEY[k].name}'s dipole (${L.model.name}): tilted ${tilt.toFixed(2)}° from the spin axis, its centre ${Math.round(norm(centre) * L.model.a).toLocaleString('en-AU')} km from the planet's; field lines leave the surface at this end`);
  }

  private screen(p: THREE.Vector3, camera: THREE.PerspectiveCamera, width: number, height: number): [number, number] | null {
    const n = this.w.copy(p).project(camera);
    if (n.z > 1 || n.z < -1) return null;
    const s: [number, number] = [((n.x + 1) / 2) * width, ((1 - n.y) / 2) * height];
    return s[0] > -20 && s[0] < width + 20 && s[1] > -20 && s[1] < height + 20 ? s : null;
  }

  // A small label at a screen point (tagPool.ts); the rest hidden at the end of update().
  private tag(at: [number, number], text: string, cls: string, title: string): void { this.tags.tag(at, text, cls, title); }
  private hideTags(): void { this.tags.end(); }

  private drawLegend(k: BodyKey, L: BodyLines): void {
    const d = L.model.dipole;
    fillLegend(this.legend, {
      title: `${BODY_BY_KEY[k].name} magnetic field`, bar: 'field-bar mag-bar', ticks: [fmtGauss(L.bRef / 10 ** DECADES), fmtGauss(L.bRef)],
      unit: L.mesh
        ? `|B| on the surface ${fmtGauss(L.range[0])} to ${fmtGauss(L.range[1])}; dipole ${(d.moment / 1e5).toPrecision(4)} G R³, tilt ${d.tilt.toFixed(2)}°, centre ${Math.round(norm(d.centre) * L.model.a).toLocaleString('en-AU')} km off`
        : 'tracing field lines…',
      source: `${L.lineModel.source}. ${EXTERNAL[k] ?? 'Internal field only: no magnetopause.'}`,
    });
  }

  dispose(): void {
    this.sunField.dispose();
    this.marsCrust.dispose();
    for (const k of [...this.lines.keys()]) this.drop(k);
    this.auroras.dispose();
    this.belts.dispose();
    for (const g of this.groups.values()) this.scene.remove(g);
    for (const b of this.bnds.values()) { b.mesh.geometry.dispose(); (b.mesh.material as THREE.Material).dispose(); }
    this.lineMat.dispose(); this.axisMat.dispose(); this.bndMat.dispose();
    this.legend.remove();
    this.tags.dispose();
  }
}

