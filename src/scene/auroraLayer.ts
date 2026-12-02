// src/scene/auroraLayer.ts
//
// The auroras, for the magnetic layer's aurora switch (magnetic.ts): the
// Earth's ovals from Starkov's model for the day's Kp, or NOAA's live
// OVATION map near now, green 557.7 nm low and red 630.0 nm higher, on the
// night side; Jupiter's main emission, Saturn's main oval, the ice giants'
// zones and Ganymede's ovals, and the moons' footprint spots with their
// tails, in false colour (they shine in the ultraviolet). Each is traced a
// few jobs a frame, in the body's frame (its group).

import * as THREE from 'three';
import type { BodyKey } from './catalogue';
import { getJson } from '../browser/fetchData.js';
import { norm } from '@digital-orrery/physics/vec.js';
import { auroraMaterial } from './magneticShaders';
import type { BodyLines, Mods } from './magnetic';

type V3 = [number, number, number];
type Ovation = ReturnType<Mods['ov']['parseOvation']>;
// A tag at a render-frame point (magnetic.ts places it on the screen).
type Tag = (at: THREE.Vector3, text: string, cls: string, title: string) => void;
const DEG_R = Math.PI / 180;

// Emission colours: 557.7 nm and 630.0 nm as sRGB, and the giants' false colour.
const GREEN = new THREE.Color(0.32, 1.0, 0.45), RED = new THREE.Color(1.0, 0.16, 0.1), UV = new THREE.Color(0.42, 0.34, 1.0);
// Earth's emission layers, km above the surface: green peaks near 110-150
// km, red 630 nm above about 200 km.
const LAYERS = [100, 120, 145, 175, 215, 260, 310];
const GREEN_W = [0.5, 1.0, 0.85, 0.45, 0.12, 0.02, 0];
const RED_W = [0, 0.02, 0.06, 0.18, 0.4, 0.5, 0.35];

export class Auroras {
  // NOAA's live aurora map, fetched while the auroras are on and the clock
  // is near now, at most every five minutes.
  private ovation: Ovation | null = null;
  private ovationAsked = 0;
  private ovationMesh: THREE.Mesh | null = null;
  private ovationBuilt: Ovation | null = null;
  private ovationPeak: V3 = [0, 0, 1];      // the map's brightest point in the north, for its tag
  private cgm: ReturnType<Mods['aur']['cgmGrid']> | null = null;
  private earthAurora: THREE.Mesh | null = null;
  private earthKey = '';
  private giant = new Map<BodyKey, { mesh: THREE.Mesh | null; jobs: (() => void)[]; done: boolean }>();
  // The moons' footprint spots: a table of footprints every 5 deg of the moon's longitude, and the mesh.
  private spots = new Map<string, { table: { north: (V3 | null)[]; south: (V3 | null)[] }; next: number; mesh: THREE.Mesh | null; key: number }>();
  private kpNow: { kp: number; source: string } = { kp: 2, source: 'assumed' };
  private v = new THREE.Vector3();
  private w = new THREE.Vector3();

  // Whether the Earth has an oval drawn (its tag goes on it).
  get earthDrawn(): boolean { return !!(this.earthAurora || this.ovationMesh); }

  // A new year of the Earth's field: its CGM grid and oval are made again.
  newYear(): void { this.cgm = null; this.earthKey = ''; }

  // The Earth's field lines are dropped: its Starkov oval with them.
  dropEarth(): void {
    if (!this.earthAurora) return;
    this.earthAurora.parent?.remove(this.earthAurora); this.earthAurora.geometry.dispose(); (this.earthAurora.material as THREE.Material).dispose(); this.earthAurora = null;
  }

  // A body's ovals and spots shown or not with the switch.
  show(m: Mods, k: BodyKey, on: boolean): void {
    if (k === 'earth' && !on) { if (this.earthAurora) this.earthAurora.visible = false; if (this.ovationMesh) this.ovationMesh.visible = false; }
    const gi = this.giant.get(k);
    if (gi?.mesh) gi.mesh.visible = on;
    for (const [moon, sp] of this.spots) if (sp.mesh && m.aur.FOOTPRINT_MOONS[moon as keyof typeof m.aur.FOOTPRINT_MOONS].planet === k) sp.mesh.visible = on;
  }

  // Auroras give their own light: the display level may dim them near the
  // Sun but never brightens them past their emission far from it.
  setLevel(level: number): void {
    const glow = Math.min(level, 1);
    for (const k of ['earth', 'jupiter', 'saturn', 'uranus', 'neptune'] as BodyKey[]) {
      const m = k === 'earth' ? this.earthAurora : this.giant.get(k)?.mesh;
      if (m) (m.material as THREE.ShaderMaterial).uniforms.level.value = glow;
    }
    for (const sp of this.spots.values()) if (sp.mesh) (sp.mesh.material as THREE.ShaderMaterial).uniforms.level.value = glow;
    if (this.ovationMesh) (this.ovationMesh.material as THREE.ShaderMaterial).uniforms.level.value = glow;
  }

  // Fetch NOAA's latest map when the clock is within three hours of now.
  private askOvation(m: Mods, date: Date): void {
    const now = Date.now();
    if (Math.abs(date.getTime() - now) > 3 * 3600e3 || now - this.ovationAsked < 5 * 60e3) return;
    this.ovationAsked = now;
    void getJson(m.ov.OVATION_URL)
      .then((j) => { this.ovation = m.ov.parseOvation(j); }).catch((e) => console.warn('OVATION:', e));
  }

  // NOAA's map as stacked sheets 100-300 km up, in geographic coordinates
  // (the Earth's frame), built once per map: green low, red higher, by the
  // map's probability of visible aurora.
  private ovationSheets(m: Mods, L: BodyLines, g: THREE.Group, o: Ovation): void {
    if (this.ovationBuilt === o && this.ovationMesh) return;
    this.ovationBuilt = o;
    const pos: number[] = [], em: number[] = [], idx: number[] = [];
    const layers = [105, 130, 175, 250], gw = [0.6, 1, 0.5, 0.05], rw = [0, 0.03, 0.2, 0.5];
    const D = Math.PI / 180, a = L.model.a, dLon = 2;
    let best = -1;
    for (let lat = 50; lat <= 85; lat++) for (let lon = 0; lon < 360; lon += 2) {
      const v = m.ov.ovationAt(o, lat, lon);
      if (v > best) { best = v; const c = Math.cos(lat * D), r = 1 + 300 / a; this.ovationPeak = [r * c * Math.cos(lon * D), r * c * Math.sin(lon * D), r * Math.sin(lat * D)]; }
    }
    for (const h of [1, -1]) {
      for (let li = 0; li < layers.length; li++) {
        const r = 1 + layers[li] / a, base = pos.length / 3, rows = 46, cols = 360 / dLon;
        for (let i = 0; i < rows; i++) {
          const lat = h * (44 + i);
          for (let j = 0; j <= cols; j++) {
            const lon = j * dLon, cl = Math.cos(lat * D);
            pos.push(r * cl * Math.cos(lon * D), r * cl * Math.sin(lon * D), r * Math.sin(lat * D));
            const e = Math.min(1, m.ov.ovationAt(o, lat, lon) / 40) ** 0.8;
            const gg = gw[li] * e * 0.55, rr = rw[li] * e * 0.45;
            em.push(GREEN.r * gg + RED.r * rr, GREEN.g * gg + RED.g * rr, GREEN.b * gg + RED.b * rr);
          }
        }
        for (let i = 0; i < rows - 1; i++) for (let j = 0; j < cols; j++) {
          const i0 = base + i * (cols + 1) + j, i1 = i0 + cols + 1;
          if (em[3 * i0 + 1] + em[3 * (i0 + 1) + 1] + em[3 * i1 + 1] + em[3 * (i1 + 1) + 1] + em[3 * i0] + em[3 * i1] < 0.02) continue;
          idx.push(i0, i1, i0 + 1, i0 + 1, i1, i1 + 1);
        }
      }
    }
    if (!this.ovationMesh) {
      this.ovationMesh = new THREE.Mesh(new THREE.BufferGeometry(), auroraMaterial(1));
      this.ovationMesh.frustumCulled = false;
      this.ovationMesh.renderOrder = 4;
      g.add(this.ovationMesh);
    }
    const geo = this.ovationMesh.geometry;
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('emission', new THREE.Float32BufferAttribute(em, 3));
    geo.setIndex(idx);
  }

  // While the auroras are on: NOAA's map near now, else Starkov's oval.
  earthOval(m: Mods, L: BodyLines, g: THREE.Group, sunB: THREE.Vector3, date: Date, spare: () => number): void {
    const aur = m.aur;
    this.askOvation(m, date);
    const live = m.ov.ovationCovers(this.ovation, date.getTime());
    if (live) this.ovationSheets(m, L, g, this.ovation!);
    if (this.ovationMesh) {
      this.ovationMesh.visible = live;
      ((this.ovationMesh.material as THREE.ShaderMaterial).uniforms.sunDir.value as THREE.Vector3).copy(sunB);
    }
    if (this.earthAurora) this.earthAurora.visible = !live;
    if (live) return;
    // The CGM grid places Starkov's oval (the live map is already geographic).
    if (!this.cgm) this.cgm = aur.cgmGrid(L.model);
    if (!this.cgm.done) { this.cgm.step(Math.max(0.5, spare())); if (!this.cgm.done) return; }
    const kp = aur.kpAt(date.getTime());
    this.kpNow = kp;
    const sunLon = aur.dipoleLongitude(this.cgm.frame, [sunB.x, sunB.y, sunB.z]);
    // Rebuild when the Sun has moved half a degree in magnetic longitude or Kp changed.
    const key = `${Math.round(sunLon * 2)} ${kp.kp.toFixed(2)}`;
    if (!this.earthAurora) {
      this.earthAurora = new THREE.Mesh(new THREE.BufferGeometry(), auroraMaterial(1));
      this.earthAurora.frustumCulled = false;
      this.earthAurora.renderOrder = 4;
      g.add(this.earthAurora);
    }
    ((this.earthAurora.material as THREE.ShaderMaterial).uniforms.sunDir.value as THREE.Vector3).copy(sunB);
    if (key === this.earthKey) return;
    this.earthKey = key;
    const cols = 90, rows = 7;               // around the oval; across it, diffuse edge to poleward edge
    const pos: number[] = [], em: number[] = [], idx: number[] = [];
    const a = L.model.a;
    const bright = 0.35 + 0.65 * Math.min(kp.kp, 7) / 7;
    const co = { poleward: aur.starkovCoefficients('poleward', kp.kp), equatorward: aur.starkovCoefficients('equatorward', kp.kp), diffuse: aur.starkovCoefficients('diffuse', kp.kp) };
    for (const h of [1, -1] as const) {
      for (let li = 0; li < LAYERS.length; li++) {
        const r = 1 + LAYERS[li] / a, base = pos.length / 3;
        for (let c = 0; c <= cols; c++) {
          const lon = (360 * c) / cols, t = aur.mlt(lon, sunLon);
          const latP = aur.ovalLatitude('poleward', kp.kp, t, co.poleward), latE = aur.ovalLatitude('equatorward', kp.kp, t, co.equatorward), latD = aur.ovalLatitude('diffuse', kp.kp, t, co.diffuse);
          // Brightest before midnight, where substorms break up.
          const night = 0.4 + 0.6 * (1 + Math.cos(((t - 23) * 15 * Math.PI) / 180)) / 2;
          for (let rr = 0; rr < rows; rr++) {
            // rows 0-1 the diffuse aurora, 2-6 the oval.
            let lat, w;
            if (rr < 2) { lat = latD + ((latE - latD) * rr) / 2; w = 0.12 * rr; } else { const q = (rr - 2) / (rows - 3); lat = latE + (latP - latE) * q; w = Math.sin(Math.PI * (0.15 + 0.7 * q)) ** 0.8; }
            const p = this.cgm!.at(h, lat, lon);
            pos.push(p[0] * r, p[1] * r, p[2] * r);
            const e = bright * night * w;
            const gw = GREEN_W[li] * e * 0.55, rw = RED_W[li] * e * 0.45;
            em.push(GREEN.r * gw + RED.r * rw, GREEN.g * gw + RED.g * rw, GREEN.b * gw + RED.b * rw);
          }
        }
        for (let c = 0; c < cols; c++) for (let rr = 0; rr < rows - 1; rr++) {
          const i0 = base + c * rows + rr, i1 = i0 + rows;
          idx.push(i0, i1, i0 + 1, i0 + 1, i1, i1 + 1);
        }
      }
    }
    const geo = this.earthAurora.geometry;
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('emission', new THREE.Float32BufferAttribute(em, 3));
    geo.setIndex(idx);
  }

  // ---- Jupiter's and Saturn's main ovals, and Io's footprint ----

  giantOval(m: Mods, k: BodyKey, L: BodyLines, g: THREE.Group, spare: () => number, meshes: Map<BodyKey, THREE.Mesh>, mat: THREE.ShaderMaterial): void {
    const aur = m.aur;
    let gi = this.giant.get(k);
    const dLon = 5;
    if (!gi) {
      // The band's two edges, as footprints worked out a longitude at a time.
      const edges: { north: (V3 | null)[]; south: (V3 | null)[] }[] = [{ north: [], south: [] }, { north: [], south: [] }];
      const jobs: (() => void)[] = [];
      if (k === 'ganymede') {
        // Rings at the ovals' edges, both hemispheres, on Ganymede's sphere.
        aur.GANYMEDE_OVAL.lat.forEach((lat, j) => jobs.push(() => {
          for (let lon = 0; lon < 360; lon += dLon) {
            const c = Math.cos(lat * DEG_R), sn = Math.sin(lat * DEG_R), x = c * Math.cos(lon * DEG_R), y = c * Math.sin(lon * DEG_R);
            edges[j].north.push([x, y, sn]); edges[j].south.push([x, y, -sn]);
          }
        }));
      } else if (k !== 'saturn') {
        // Jupiter's main emission from 20-30 R_J; the ice giants' zones from L 3-20.
        const fr = aur.magneticEquatorFrame(L.model);
        (k === 'jupiter' ? aur.JUPITER_MAIN.r : aur.ICE_GIANT_AURORA.L).forEach((r, j) => {
          for (let lon = 0; lon < 360; lon += dLon) jobs.push(() => {
            const one = aur.equatorFootprints(L.model, r, 360, L.surface, { ...fr, e1: rot(fr, lon, 0), e2: rot(fr, lon, 90) });
            edges[j].north.push(one.north[0] as V3 | null); edges[j].south.push(one.south[0] as V3 | null);
          });
        });
      } else {
        aur.SATURN_MAIN.colat.forEach((c, j) => {
          for (let lon = 0; lon < 360; lon += dLon) jobs.push(() => {
            const one = aur.saturnOval(L.model, c, 360, L.surface);
            const turn = (q: ArrayLike<number> | null) => q && rotZ([q[0], q[1], q[2]], lon);
            edges[j].south.push(turn(one.south[0]) as V3 | null); edges[j].north.push(turn(one.north[0]) as V3 | null);
          });
        });
      }
      jobs.push(() => { gi!.mesh = this.bandMesh(edges, k === 'jupiter' ? 1 : k === 'saturn' ? 0.9 : k === 'ganymede' ? 0.25 : 0.16); g.add(gi!.mesh); });
      gi = { mesh: null, jobs, done: false };
      this.giant.set(k, gi);
    }
    while (gi.jobs.length && spare() > 0) gi.jobs.shift()!();
    if (!gi.mesh) return;
    // The moons' footprint spots, each from a table of its footprints every
    // 5 deg of its System III longitude, filled a few traces a frame.
    for (const [moon, info] of Object.entries(aur.FOOTPRINT_MOONS)) {
      if (info.planet !== k) continue;
      let sp = this.spots.get(moon);
      if (!sp) { sp = { table: { north: [], south: [] }, next: 0, mesh: null, key: NaN }; this.spots.set(moon, sp); }
      while (sp.next < 72 && spare() > 0) {
        const f = aur.moonFootprint(L.model, sp.next * 5, L.surface, info.r);
        sp.table.north.push(f.north as V3 | null); sp.table.south.push(f.south as V3 | null);
        sp.next++;
      }
      if (sp.next < 72) continue;
      // The moon's longitude now, in the planet's frame.
      const mm = meshes.get(moon as BodyKey), pm = meshes.get(k)!;
      if (!mm) continue;
      const rel = this.w.copy(mm.position).sub(pm.position).applyMatrix3(mat.uniforms.toBody.value as THREE.Matrix3);
      this.moonSpot(m, moon, sp, ((Math.atan2(rel.y, rel.x) * 180) / Math.PI + 360) % 360, g);
    }
  }

  private bandMesh(edges: { north: (V3 | null)[]; south: (V3 | null)[] }[], intensity: number): THREE.Mesh {
    const pos: number[] = [], em: number[] = [], idx: number[] = [];
    // A glowing sheet a few hundred km up, fading upward like a curtain.
    const lift = [1.004, 1.012], lw = [1, 0.3];
    for (const h of ['north', 'south'] as const) {
      const a = edges[0][h], b = edges[1][h], n = a.length;
      for (let li = 0; li < lift.length; li++) {
        const base = pos.length / 3;
        for (let i = 0; i <= n; i++) {
          const pa = a[i % n] ?? b[i % n], pb = b[i % n] ?? a[i % n];
          // Rows across the band, each back on the surface, brightest mid-band.
          for (let r = 0; r < ROWS; r++) {
            const t = r / (ROWS - 1), p = between(pa, pb, t), w = Math.sin(Math.PI * t) ** 2;
            const q = p ?? [0, 0, 0];
            pos.push(q[0] * lift[li], q[1] * lift[li], q[2] * lift[li]);
            const e = intensity * w * lw[li] * (p ? 1 : 0);
            em.push(UV.r * e, UV.g * e, UV.b * e);
          }
        }
        for (let i = 0; i < n; i++) for (let j = 0; j < ROWS - 1; j++) {
          const i0 = base + i * ROWS + j, i1 = i0 + ROWS;
          idx.push(i0, i1, i0 + 1, i0 + 1, i1, i1 + 1);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('emission', new THREE.Float32BufferAttribute(em, 3));
    geo.setIndex(idx);
    const mesh = new THREE.Mesh(geo, auroraMaterial(0, new THREE.Vector3(1, 0, 0)));
    mesh.frustumCulled = false;
    mesh.renderOrder = 4;
    return mesh;
  }

  // A moon's spot and its tail. The spot sits downstream of the moon's
  // instantaneous footprint by Hue et al.'s lead angle; the tail runs on
  // from it over the footprints of the moon's earlier longitudes (the planet
  // turns faster than the moon orbits, so the moon's east longitude falls and
  // the plasma it disturbed lies at larger ones): 60 deg for Io's long tail,
  // 20 for the others'.
  private moonSpot(m: Mods, moon: string, sp: { table: { north: (V3 | null)[]; south: (V3 | null)[] }; mesh: THREE.Mesh | null; key: number }, lon: number, g: THREE.Group): void {
    const key = Math.round(lon * 4);
    if (key === sp.key && sp.mesh) return;
    sp.key = key;
    const tbl = sp.table, aur = m.aur;
    const at = (h: 'north' | 'south', L: number): V3 | null => {
      const f = (((L % 360) + 360) % 360) / 5, i = Math.floor(f), u = f - i, a = tbl[h][i % 72], b = tbl[h][(i + 1) % 72];
      if (!a || !b) return a ?? b;
      const p: V3 = [a[0] + u * (b[0] - a[0]), a[1] + u * (b[1] - a[1]), a[2] + u * (b[2] - a[2])], r = norm(p);
      return [(p[0] / r) * 1.006, (p[1] / r) * 1.006, (p[2] / r) * 1.006];
    };
    const bright = moon === 'io' ? 1.6 : moon === 'enceladus' ? 0.6 : 1, tail = moon === 'io' ? 60 : 20;
    const SPOT = moon === 'io' ? 0.006 : 0.004, STEPS = 24;
    const pos: number[] = [], em: number[] = [], idx: number[] = [];
    for (const h of ['north', 'south'] as const) {
      const lead = aur.leadAngle(moon, h, (360 - lon) % 360), lon0 = lon + lead;
      // The spot: a small disc facing out.
      const c = at(h, lon0);
      if (!c) continue;
      const n = new THREE.Vector3(...c).normalize(), t1 = new THREE.Vector3(0, 0, 1).cross(n).normalize(), t2 = n.clone().cross(t1);
      const base = pos.length / 3;
      pos.push(...c);
      em.push(UV.r * bright, UV.g * bright, UV.b * bright);
      for (let j = 0; j < 8; j++) {
        const a = (j / 8) * 2 * Math.PI;
        pos.push(c[0] + SPOT * (Math.cos(a) * t1.x + Math.sin(a) * t2.x), c[1] + SPOT * (Math.cos(a) * t1.y + Math.sin(a) * t2.y), c[2] + SPOT * (Math.cos(a) * t1.z + Math.sin(a) * t2.z));
        em.push(0, 0, 0);
      }
      for (let j = 0; j < 8; j++) idx.push(base, base + 1 + j, base + 1 + ((j + 1) % 8));
      // The tail, a ribbon fading downstream.
      const tb = pos.length / 3;
      for (let st = 0; st <= STEPS; st++) {
        const p = at(h, lon0 + (tail * st) / STEPS);
        if (!p) continue;
        const q = new THREE.Vector3(...p), w = 0.5 * bright * (1 - st / STEPS) ** 1.5, side = new THREE.Vector3(0, 0, 1).cross(q).normalize().multiplyScalar(SPOT * 0.35);
        pos.push(q.x - side.x, q.y - side.y, q.z - side.z, q.x + side.x, q.y + side.y, q.z + side.z);
        em.push(UV.r * w, UV.g * w, UV.b * w, UV.r * w, UV.g * w, UV.b * w);
      }
      const nT = (pos.length / 3 - tb) / 2;
      for (let st = 0; st < nT - 1; st++) { const i0 = tb + 2 * st; idx.push(i0, i0 + 2, i0 + 1, i0 + 1, i0 + 2, i0 + 3); }
    }
    if (!sp.mesh) {
      sp.mesh = new THREE.Mesh(new THREE.BufferGeometry(), auroraMaterial(0, new THREE.Vector3(1, 0, 0)));
      sp.mesh.frustumCulled = false;
      sp.mesh.renderOrder = 4;
      g.add(sp.mesh);
    }
    const geo = sp.mesh.geometry;
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('emission', new THREE.Float32BufferAttribute(em, 3));
    geo.setIndex(idx);
  }


  // The tag on the Earth's oval: NOAA's map's time, or Starkov's oval's Kp.
  kpTag(m: Mods, g: THREE.Group, sunB: THREE.Vector3, L: BodyLines, tag: Tag): void {
    if (this.ovationMesh?.visible && this.ovation) {
      const hhmm = new Date(this.ovation.forecast).toISOString().slice(11, 16), q = this.ovationPeak;
      tag(this.v.set(q[0], q[1], q[2]).applyMatrix4(g.matrix), `OVATION ${hhmm}`, 'guide-tag mag-kp', `NOAA SWPC's live aurora map (OVATION Prime, from the solar wind measured at L1) for ${hhmm} UTC: the probability of visible aurora, green 557.7 nm low, red 630.0 nm above. Tagged at its brightest point in the north. Away from now, Starkov's oval for the day's Kp`);
      return;
    }
    if (!this.cgm?.done) return;
    // On the northern oval at magnetic midnight.
    const sunLon = m.aur.dipoleLongitude(this.cgm.frame, [sunB.x, sunB.y, sunB.z]);
    const lat = m.aur.ovalLatitude('equatorward', this.kpNow.kp, 0);
    const p = this.cgm.at(1, lat, sunLon + 180), r = 1 + 300 / L.model.a;
    const at = this.v.set(p[0] * r, p[1] * r, p[2] * r).applyMatrix4(g.matrix);
    const src = this.kpNow.source === 'assumed' ? 'no Kp for the date: 2o assumed' : `${this.kpNow.source}, GFZ Potsdam via CelesTrak`;
    tag(at, `Kp ${m.aur.kpLabel(this.kpNow.kp)}`, 'guide-tag mag-kp', `The auroral oval for Kp ${m.aur.kpLabel(this.kpNow.kp)} (${src}): Starkov's boundaries in corrected geomagnetic latitude, green 557.7 nm below about 200 km, red 630.0 nm above`);
  }

  dispose(): void {
    for (const gi of this.giant.values()) if (gi.mesh) { gi.mesh.geometry.dispose(); (gi.mesh.material as THREE.Material).dispose(); }
    for (const sp of this.spots.values()) if (sp.mesh) { sp.mesh.geometry.dispose(); (sp.mesh.material as THREE.Material).dispose(); }
    if (this.ovationMesh) { this.ovationMesh.geometry.dispose(); (this.ovationMesh.material as THREE.Material).dispose(); }
  }
}

// e1 and e2 of a magnetic equator frame turned lon (+ off) deg about its axis.
function rot(fr: { e1: number[]; e2: number[] }, lon: number, off: number): number[] {
  const a = ((lon + off) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return [0, 1, 2].map((i) => c * fr.e1[i] + s * fr.e2[i]);
}
function rotZ(q: V3, lon: number): V3 {
  const a = (lon * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return [c * q[0] - s * q[1], s * q[0] + c * q[1], q[2]];
}
// A fraction t of the way between two surface points, back on the surface
// (their radii blended, along the blended direction), not on the chord
// through the planet.
const ROWS = 7;
function between(a: V3 | null, b: V3 | null, t: number): V3 | null {
  if (!a || !b) return a ?? b;
  const m: V3 = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2])], n = norm(m) || 1;
  const r = norm(a) * (1 - t) + norm(b) * t;
  return [(m[0] / n) * r, (m[1] / n) * r, (m[2] / n) * r];
}
