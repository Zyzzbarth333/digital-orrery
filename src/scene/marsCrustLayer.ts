// src/scene/marsCrustLayer.ts
//
// Mars's crust, for the magnetic layer's switches (magnetic.ts): the
// radial field from a byte map (marsCrustal.js's asinh scale), blue inward,
// amber outward, on a shell just above the surface; and, with the auroras
// on, a violet glow on the night side over the strongest fields, where
// Mars's discrete aurora is seen.

import * as THREE from 'three';
import { BODY_BY_KEY, type BodyKey } from './catalogue';
import { getBuffer } from '../browser/fetchData.js';
import { UNIT_KM } from './units';
import type { Legend } from './view';
import { marsMaterial } from './magneticShaders';

export class MarsCrust {
  // The map, loaded the first time it is wanted, and its shell.
  private mars: { asked: boolean; tex: THREE.DataTexture | null; mesh: THREE.Mesh | null; group: THREE.Group } | null = null;
  private m3 = new THREE.Matrix3();

  constructor(private scene: THREE.Scene, private baseUrl: string) {}

  hide(): void { if (this.mars) this.mars.group.visible = false; }
  // Whether its shell is up (the legend shows then).
  get drawn(): boolean { return !!this.mars?.mesh; }

  update(f: { meshes: Map<BodyKey, THREE.Mesh>; materials: Map<BodyKey, THREE.ShaderMaterial>; level: number }, on: { magnetic: boolean; aurora: boolean }): void {
    const want = on.magnetic || on.aurora, mesh = f.meshes.get('mars'), mat = f.materials.get('mars');
    if (!this.mars) { if (!want) return; const group = new THREE.Group(); group.matrixAutoUpdate = false; this.scene.add(group); this.mars = { asked: false, tex: null, mesh: null, group }; }
    const M = this.mars;
    M.group.visible = want && !!mesh && !!mat;
    if (!M.group.visible || !mesh || !mat) return;
    if (!M.asked) {
      M.asked = true;
      void getBuffer(`${this.baseUrl}data/mars-crustal-br.bin`).then((buf) => {
        const s8 = new Int8Array(buf), u8 = new Uint8Array(s8.length);
        for (let i = 0; i < s8.length; i++) u8[i] = s8[i] + 128;
        const tex = new THREE.DataTexture(u8, 720, 360, THREE.RedFormat, THREE.UnsignedByteType);
        tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter; tex.wrapS = THREE.RepeatWrapping;
        tex.needsUpdate = true;
        M.tex = tex;
        const r = (BODY_BY_KEY.mars.radiiKm[0] / UNIT_KM) * 1.003;
        M.mesh = new THREE.Mesh(new THREE.SphereGeometry(r, 192, 96), marsMaterial(tex));
        M.mesh.frustumCulled = false;
        M.mesh.renderOrder = 4;
        M.group.add(M.mesh);
      }).catch((e) => console.warn('mars-crustal-br.bin:', e));
    }
    if (!M.mesh) return;
    // Body-fixed to render, as for the planets' field lines (here in km / 1000).
    const e = this.m3.copy(mat.uniforms.toBody.value as THREE.Matrix3).transpose().elements;
    M.group.matrix.set(e[0], e[3], e[6], mesh.position.x, e[1], e[4], e[7], mesh.position.y, e[2], e[5], e[8], mesh.position.z, 0, 0, 0, 1);
    M.group.matrixWorldNeedsUpdate = true;
    const u = (M.mesh.material as THREE.ShaderMaterial).uniforms, sun = f.meshes.get('sun')?.position;
    u.showField.value = on.magnetic ? 1 : 0;
    u.showAurora.value = on.aurora ? 1 : 0;
    u.level.value = Math.min(f.level, 1);
    if (sun) (u.sunDir.value as THREE.Vector3).copy(sun).sub(mesh.position).applyMatrix3(mat.uniforms.toBody.value as THREE.Matrix3).normalize();
  }

  static readonly legend: Legend = {
    title: "Mars's crustal field", bar: 'field-bar', ticks: ['−12,000 nT', '0', '+12,000 nT'],
    unit: 'Br at the surface, inward blue, outward amber (asinh scale): −8,520 to 11,260 nT, strongest over Terra Cimmeria',
    source: 'Langlais et al. 2019 (MGS and MAVEN), degree 134. Mars has no global field now; this is its magnetised ancient crust.',
  };

  dispose(): void {
    if (this.mars) { this.scene.remove(this.mars.group); this.mars.tex?.dispose(); if (this.mars.mesh) { this.mars.mesh.geometry.dispose(); (this.mars.mesh.material as THREE.Material).dispose(); } }
  }
}
