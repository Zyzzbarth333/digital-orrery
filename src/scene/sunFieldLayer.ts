// src/scene/sunFieldLayer.ts
//
// The Sun's magnetic field, for the magnetic layer's field switch
// (magnetic.ts): field lines traced through WSO's PFSS model for the
// Carrington rotation of the date, and the heliospheric current sheet and
// spiral field lines out to 6 AU, swept out along the Parker spiral.

import * as THREE from 'three';
import { BODY_BY_KEY, type BodyKey } from './catalogue';
import { getJson } from '../browser/fetchData.js';
import { norm } from '@digital-orrery/physics/vec.js';
import { AU_KM, SUN_RADIUS_KM } from '@digital-orrery/physics/constants.js';
import { UNIT_KM } from './units';
import { pxPerRad, type Legend } from './view';
import { DECADES, fmtGauss, tintMaterial } from './magneticShaders';
import type { Model, Mods } from './magnetic';

type V3 = [number, number, number];
const t2 = (deg: number) => `${deg.toFixed(0)}°`;

export class SunField {
  // WSO's coefficients (loaded once), the rotation they are for, the seeds
  // still to trace and the lines' mesh.
  private sun: { data: { first: number; rows: (number[] | null)[] } | null; asked: boolean; cr: number; jobs: (() => void)[]; pos: number[]; str: number[]; idx: number[];
    bRef: number; mesh: THREE.LineSegments | null; group: THREE.Group; axesAt: number; m: THREE.Matrix3;
    hcs: THREE.Group | null; tilt: { north: number; south: number } | null } | null = null;

  constructor(private scene: THREE.Scene, private baseUrl: string, private lineMat: THREE.ShaderMaterial, private sunAxes: (date: Date) => THREE.Matrix3) {}

  hide(): void { if (this.sun) this.sun.group.visible = false; }

  // The current sheet and spirals at the display level.
  setLevel(level: number): void {
    this.sun?.hcs?.children.forEach((o) => { ((o as THREE.Mesh).material as THREE.ShaderMaterial).uniforms.level.value = level; });
  }

  // What the legend shows, once the lines are up: the rotation, and
  // whether the current sheet is drawn.
  get legendKey(): string | null { return this.sun?.mesh ? `sun ${this.sun.cr} ${this.sun.tilt ? 'hcs' : ''}` : null; }

  // Field lines from about 300 footpoints spread evenly over the photosphere,
  // traced through WSO's PFSS model for the Carrington rotation of the date
  // out to 3.5 solar radii (the field is radial past the source surface at
  // 2.5): closed loops over active regions and the streamer belt, open
  // lines from the polar holes. Retraced when the rotation changes.
  update(m: Mods, f: { camera: THREE.PerspectiveCamera; meshes: Map<BodyKey, THREE.Mesh>; focus: BodyKey | null; height: number; date: Date }, spare: () => number, on: boolean): void {
    const mesh = f.meshes.get('sun');
    if (!this.sun) { if (!on || !mesh) return; const group = new THREE.Group(); group.matrixAutoUpdate = false; this.scene.add(group); this.sun = { data: null, asked: false, cr: NaN, jobs: [], pos: [], str: [], idx: [], bRef: 1, mesh: null, group, axesAt: NaN, m: new THREE.Matrix3(), hcs: null, tilt: null }; }
    const S = this.sun, sf = m.sf;
    const px = mesh ? (BODY_BY_KEY.sun.radiusKm / UNIT_KM / mesh.position.length()) * pxPerRad(f.camera.fov, f.height) : 0;
    // The lines once the Sun is more than a dot; the current sheet and the
    // spiral out to 6 AU whenever the Sun is focused.
    S.group.visible = on && !!mesh && (px > 1.5 || f.focus === 'sun');
    if (!S.group.visible || !mesh) return;
    if (S.mesh) S.mesh.visible = px > 1.5;
    if (S.hcs) S.hcs.visible = f.focus === 'sun';
    if (!S.asked) {
      S.asked = true;
      void getJson(`${this.baseUrl}data/sun-pfss.json`).then((j) => { S.data = j; }).catch((e) => console.warn('sun-pfss.json:', e));
    }
    if (!S.data) return;
    // The nearest rotation the table holds.
    let cr = Math.floor(sf.carringtonRotation(f.date.getTime()));
    cr = Math.min(Math.max(cr, S.data.first), S.data.first + S.data.rows.length - 1);
    while (!S.data.rows[cr - S.data.first] && cr > S.data.first) cr--;
    const row = S.data.rows[cr - S.data.first];
    if (row && cr !== S.cr) {
      S.cr = cr;
      if (S.mesh) { S.group.remove(S.mesh); S.mesh.geometry.dispose(); S.mesh = null; }
      if (S.hcs) { S.group.remove(S.hcs); S.hcs.traverse((o) => { const m = o as THREE.Mesh; if (m.geometry) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } }); S.hcs = null; S.tilt = null; }
      const field = sf.pfssField(row), model = { field, rMax: 3.5, dipole: { m: [0, 0, 1], centre: [0, 0, 0] } } as unknown as Model;
      S.pos = []; S.str = []; S.idx = [];
      const N = 300, golden = Math.PI * (3 - Math.sqrt(5)), b: V3 = [0, 0, 0];
      const seeds: V3[] = [];
      for (let i = 0; i < N; i++) { const z = 1 - (2 * (i + 0.5)) / N, r = Math.sqrt(1 - z * z), ph = golden * i; seeds.push([r * Math.cos(ph) * 1.0005, r * Math.sin(ph) * 1.0005, z * 1.0005]); }
      S.bRef = Math.max(...seeds.map((p) => norm(field(p[0], p[1], p[2], b))));
      S.jobs = seeds.map((p) => () => {
        const t = m.mag.traceLine(model, p, { eq: 1, pol: 1 }, { rMax: 3.5, maxSteps: 2000 });
        if (t.strength.length < 3) return;
        const base = S.pos.length / 3;
        for (let i = 0; i < t.strength.length; i++) {
          S.pos.push(t.points[3 * i], t.points[3 * i + 1], t.points[3 * i + 2]);
          S.str.push(Math.log10(Math.max(t.strength[i], 1e-3) / S.bRef) / DECADES + 1);
          if (i) S.idx.push(base + i - 1, base + i);
        }
      });
      S.jobs.push(() => {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(S.pos, 3));
        geo.setAttribute('strength', new THREE.Float32BufferAttribute(S.str, 1));
        geo.setIndex(S.idx);
        S.mesh = new THREE.LineSegments(geo, this.lineMat);
        S.mesh.frustumCulled = false;
        S.mesh.renderOrder = 3;
        S.group.add(S.mesh);
      });
      // The current sheet: Br on the source surface a few rows a frame,
      // then its neutral line swept out along the Parker spiral.
      const grid = sf.sourceSurfaceGrid(field, sf.SOURCE_SURFACE, { dLat: 1, dLon: 2 });
      const gridJob = (): void => { if (!grid.step(Math.max(0.5, spare()))) S.jobs.unshift(gridJob); };
      S.jobs.push(gridJob, () => { const h = currentSheet(sf, grid); S.hcs = h.group; S.tilt = h.tilt; S.group.add(h.group); });
    }
    while (S.jobs.length && spare() > 0) S.jobs.shift()!();
    // The Sun's axes, refreshed every simulated minute.
    if (!(Math.abs(f.date.getTime() - S.axesAt) < 60e3)) { S.m.copy(this.sunAxes(f.date)).transpose(); S.axesAt = f.date.getTime(); }
    const e = S.m.elements, sc = SUN_RADIUS_KM / UNIT_KM;
    S.group.matrix.set(e[0] * sc, e[3] * sc, e[6] * sc, mesh.position.x, e[1] * sc, e[4] * sc, e[7] * sc, mesh.position.y, e[2] * sc, e[5] * sc, e[8] * sc, mesh.position.z, 0, 0, 0, 1);
    S.group.matrixWorldNeedsUpdate = true;
  }

  legend(): Legend {
    const S = this.sun!;
    const t = S.tilt ? `; the current sheet reaches ${t2(S.tilt.north)} N and ${t2(-S.tilt.south)} S, swept out along a 400 km/s Parker spiral (amber outward, blue inward)` : '';
    return {
      title: "The Sun's magnetic field", bar: 'field-bar mag-bar', ticks: [fmtGauss(S.bRef / 10 ** DECADES), fmtGauss(S.bRef)],
      unit: `Carrington rotation ${S.cr}: closed loops and the open field of the polar holes, radial past the source surface at 2.5 solar radii${t}`,
      source: "Wilcox Solar Observatory's PFSS model from its magnetograms, degree 9. Large scale only: no active-region detail.",
    };
  }

  dispose(): void {
    if (this.sun) { this.scene.remove(this.sun.group); this.sun.mesh?.geometry.dispose(); }
  }
}

// The sheet as its neutral line swept out along 400 km/s spirals and
// drawn where it crosses spheres every half AU out to 6 AU (a filled
// sheet, folded over itself many times, cost the integrated GPU 28 ms a
// frame), and 12 spiral field lines in the Sun's equator coloured by
// their polarity (amber outward, blue inward).
function currentSheet(sf: Mods['sf'], grid: ReturnType<Mods['sf']['sourceSurfaceGrid']>): { group: THREE.Group; tilt: { north: number; south: number } } {
  const D = Math.PI / 180, Rs = sf.SOURCE_SURFACE, rOut = (6 * AU_KM) / SUN_RADIUS_KM;
  const segs = sf.neutralSegments(grid), tilt = sf.sheetTilt(segs);
  const rs: number[] = [Rs * 2]; for (let au = 0.5; au <= 6 + 1e-9; au += 0.5) rs.push((au * AU_KM) / SUN_RADIUS_KM);
  const P = (lat: number, lon: number, r: number): V3 => { const ph = sf.spiralLongitude(lon * D, r), c = Math.cos(lat * D); return [r * c * Math.cos(ph), r * c * Math.sin(ph), r * Math.sin(lat * D)]; };
  const pos: number[] = [], idx: number[] = [];
  for (const [a, b] of segs) for (const r of rs) { const k = pos.length / 3; pos.push(...P(a[0], a[1], r), ...P(b[0], b[1], r)); idx.push(k, k + 1); }
  const group = new THREE.Group();
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('tint', new THREE.Float32BufferAttribute(new Array(pos.length).fill(0).map((_, i) => [0.925, 0.851, 0.69][i % 3]), 3));
  geo.setIndex(idx);
  const sheet = new THREE.LineSegments(geo, tintMaterial(0.35, THREE.FrontSide));
  sheet.frustumCulled = false; sheet.renderOrder = 2;
  group.add(sheet);
  // Spirals: the sign of Br at the source surface in the Sun's equator.
  const row = grid.lats.indexOf(0), W = grid.lons.length, lp: number[] = [], lc: number[] = [];
  for (let lon = 0; lon < 360; lon += 30) {
    const j = Math.round(lon / (grid.lons[1] - grid.lons[0])), out = grid.br[row * W + j] > 0;
    const c = out ? [1.0, 0.698, 0.18] : [0.184, 0.561, 0.69];
    let prev: V3 | null = null;
    for (let i = 0; i <= 400; i++) {
      const r = Rs * (rOut / Rs) ** (i / 400), q = P(0, lon, r);
      if (prev) { lp.push(...prev, ...q); lc.push(...c, ...c); }
      prev = q;
    }
  }
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
  lg.setAttribute('tint', new THREE.Float32BufferAttribute(lc, 3));
  const spirals = new THREE.LineSegments(lg, tintMaterial(0.5, THREE.FrontSide));
  spirals.frustumCulled = false; spirals.renderOrder = 3;
  group.add(spirals);
  return { group, tilt };
}
