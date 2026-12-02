// src/scene/beltLayer.ts
//
// The radiation belts, for the magnetic layer's belts switch (magnetic.ts):
// each belt as shells along L-shells across its band, glowing where seen
// edge-on, traced a shell a few jobs a frame, and faded out as the camera
// comes inside one.

import * as THREE from 'three';
import type { BodyKey } from './catalogue';
import { UNIT_KM } from './units';
import { beltMaterial } from './magneticShaders';
import type { BodyLines, Mods } from './magnetic';

const BELT_COLOUR = new THREE.Color(0x7fb8c9);
const BELT_SHELLS = 3, BELT_LON = 36, BELT_SAMPLES = 40;
const BELT_LAT = 50;        // shells stop this far (deg) from the magnetic equator, where they have faded

export class Belts {
  private meshes = new Map<BodyKey, { jobs: (() => void)[]; shells: { mesh: THREE.Mesh; L: number }[] }>();
  private w = new THREE.Vector3();

  // Each belt as BELT_SHELLS L-shells across its band, BELT_LON field lines
  // round each, traced a shell at a time and joined into one mesh.
  build(m: Mods, k: BodyKey, L: BodyLines, g: THREE.Group, spare: () => number, on: boolean): void {
    const B = m.belts;
    let st = this.meshes.get(k);
    if (!st) {
      const jobs: (() => void)[] = [], shells: { mesh: THREE.Mesh; L: number }[] = [];
      for (const belt of B.BELTS[k as keyof typeof B.BELTS]) {
        for (let i = 0; i < BELT_SHELLS; i++) {
          const Ls = belt.L[0] + ((belt.L[1] - belt.L[0]) * (i + 0.5)) / BELT_SHELLS, w = B.beltWeight(belt, Ls);
          // One mesh a shell, so a shell around the camera can be left out.
          jobs.push(() => {
            const pos: number[] = [], wt: number[] = [], idx: number[] = [];
            const lines = B.traceShell(L.model, Ls, BELT_LON, L.surface);
            for (let j = 0; j <= BELT_LON; j++) {
              const r = B.resample(lines[j % BELT_LON].points, BELT_SAMPLES, L.model);
              for (let sIdx = 0; sIdx < BELT_SAMPLES; sIdx++) {
                pos.push(r.points[3 * sIdx], r.points[3 * sIdx + 1], r.points[3 * sIdx + 2]);
                // Trapped particles crowd toward the magnetic equator.
                wt.push(Math.abs(r.lat[sIdx]) > BELT_LAT ? 0 : w * Math.exp(-((r.lat[sIdx] / 28) ** 2)));
              }
            }
            for (let j = 0; j < BELT_LON; j++) for (let sIdx = 0; sIdx < BELT_SAMPLES - 1; sIdx++) {
              const i0 = j * BELT_SAMPLES + sIdx, i1 = i0 + BELT_SAMPLES;
              // No triangles where the shell has faded out (fill is the cost on an integrated GPU).
              if (wt[i0] < 0.03 && wt[i0 + 1] < 0.03 && wt[i1] < 0.03 && wt[i1 + 1] < 0.03) continue;
              idx.push(i0, i1, i0 + 1, i0 + 1, i1, i1 + 1);
            }
            const geo = new THREE.BufferGeometry();
            geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
            geo.setAttribute('weight', new THREE.Float32BufferAttribute(wt, 1));
            geo.setIndex(idx);
            geo.computeVertexNormals();
            const mesh = new THREE.Mesh(geo, beltMaterial(BELT_COLOUR));
            mesh.frustumCulled = false;
            mesh.renderOrder = 3;
            mesh.visible = on;
            g.add(mesh);
            shells.push({ mesh, L: Ls });
          });
        }
      }
      st = { jobs, shells };
      this.meshes.set(k, st);
    }
    while (st.jobs.length && spare() > 0) st.jobs.shift()!();
  }

  // The camera's own L (r / cos^2 of its magnetic latitude, from the
  // dipole's centre, in the body's radii): a shell of larger L encloses it,
  // and from inside a belt is only a haze over the whole view.
  private cameraL(L: BodyLines, mesh: THREE.Mesh, mat: THREE.ShaderMaterial): number {
    const p = this.w.copy(mesh.position).negate().applyMatrix3(mat.uniforms.toBody.value as THREE.Matrix3).multiplyScalar(UNIT_KM / L.model.a);
    const c = L.model.dipole.centre, m = L.model.dipole.m, M = Math.hypot(m[0], m[1], m[2]);
    const d = [p.x - c[0], p.y - c[1], p.z - c[2]], r = Math.hypot(d[0], d[1], d[2]);
    const sinLat = (d[0] * m[0] + d[1] * m[1] + d[2] * m[2]) / (M * r);
    return r / Math.max(1 - sinLat * sinLat, 1e-6);
  }

  // A body's shells shown with the switch, each faded out as the camera's L
  // comes down to the shell's.
  fade(k: BodyKey, L: BodyLines, mesh: THREE.Mesh, mat: THREE.ShaderMaterial, on: boolean): void {
    const bm = this.meshes.get(k);
    if (!bm?.shells.length) return;
    const camL = on ? this.cameraL(L, mesh, mat) : 0;
    for (const sh of bm.shells) {
      const t = Math.min(Math.max((camL / sh.L - 0.9) / 0.3, 0), 1), f = t * t * (3 - 2 * t);
      sh.mesh.visible = on && f > 0;
      (sh.mesh.material as THREE.ShaderMaterial).uniforms.fade.value = f;
    }
  }

  setLevel(level: number): void {
    for (const b of this.meshes.values()) for (const sh of b.shells) (sh.mesh.material as THREE.ShaderMaterial).uniforms.level.value = level;
  }

  // A body's shells, gone with its field lines.
  drop(k: BodyKey): void {
    const bm = this.meshes.get(k);
    if (bm) { for (const sh of bm.shells) { sh.mesh.parent?.remove(sh.mesh); sh.mesh.geometry.dispose(); (sh.mesh.material as THREE.Material).dispose(); } this.meshes.delete(k); }
  }

  dispose(): void {
    for (const b of this.meshes.values()) for (const sh of b.shells) { sh.mesh.geometry.dispose(); (sh.mesh.material as THREE.Material).dispose(); }
  }
}
