// src/scene/lighting.ts
//
// The bodies' sunlight and shadows (docs/frontend/lighting.md): each
// body's axes, which turn its mesh and its material's body-fixed frame;
// the sunlight on it, falling off as 1/d^2, and the (up to four) bodies
// whose shadows reach it, as ellipsoids (bodyMaterial.ts); the Earth's air
// shell; Saturn's rings and the other planets' ring systems, with the
// shadows on them; and the Sun as seen from a point, for craft. The scene
// works out the camera's exposure and hands this the bodies' meshes and
// materials.

import * as THREE from 'three';
import { eqjToEcl, ttSeconds } from '@digital-orrery/physics/ephemeris.js';
import { bodyAxesEqj } from '@digital-orrery/physics/orientation.js';
import { EARTH_OCCULTING_KM } from '@digital-orrery/physics/umbra.js';
import { sunlight } from '@digital-orrery/physics/discs.js';
import { jdFromTt } from '@digital-orrery/physics/rings.js';
import { norm, sub } from '@digital-orrery/physics/vec.js';
import { AU_KM, SUN_RADIUS_KM } from '@digital-orrery/physics/constants.js';
import { BODIES, BODY_BY_KEY, maxRadiusKm, type BodyKey, type FocusKey } from './catalogue';
import { MAX_OCCLUDERS, setRingPlane, shadowAxes } from './bodyMaterial';
import { MAX_RING_CASTERS } from './rings';
import type { RingFrame } from './ringSystems';
import type { BodyState } from './bodyState';
import { toRender, UNIT_KM } from './units';

type Vec3 = [number, number, number];
const PLUS_Z = new THREE.Vector3(0, 0, 1);

export class Lighting {
  // The bodies that can shadow each body (its parent, its moons, its
  // sibling moons); the four whose penumbra reaches it are picked each frame.
  private occluderKeys = new Map<BodyKey, BodyKey[]>();
  private occPick: { key: BodyKey; score: number }[] = [];

  constructor(private meshes: Map<BodyKey, THREE.Mesh>, private materials: Map<BodyKey, THREE.ShaderMaterial>) {
    // A body can be shadowed by its parent (not the Sun), its moons and
    // its sibling moons (the moons' mutual eclipses).
    for (const b of BODIES) {
      if (b.key === 'sun') continue;
      const occ = BODIES.filter((o) => o.parent === b.key || (b.parent && b.parent !== 'sun' && o.parent === b.parent && o.key !== b.key)).map((o) => o.key);
      if (b.parent && b.parent !== 'sun') occ.unshift(b.parent);
      this.occluderKeys.set(b.key, occ);
    }
  }

  // The (up to four) bodies whose shadow reaches a body now: each candidate
  // between it and the Sun whose penumbra there, plus the body's radius,
  // reaches the body's centre (off / reach under 1). With more than four
  // (Saturn near equinox, its small moons in a row), the largest and most
  // central first: by the caster's radius times 1 - off / reach, so a
  // kilometre-sized moon on the axis does not take Tethys's place.
  private pickOccluders(key: BodyKey, sunPos: THREE.Vector3): { key: BodyKey; score: number }[] {
    return this.pickCasters(this.meshes.get(key)!.position, maxRadiusKm(key) / UNIT_KM, this.occluderKeys.get(key)!, sunPos, this.occPick, MAX_OCCLUDERS);
  }

  // Of the candidates, those whose shadow reaches a sphere of radius rP
  // (render units) about P, deepest and largest first (pickOccluders).
  private pickCasters(P: THREE.Vector3, rP: number, keys: readonly BodyKey[], sunPos: THREE.Vector3,
    pick: { key: BodyKey; score: number }[], max: number): { key: BodyKey; score: number }[] {
    pick.length = 0;
    const rSun = SUN_RADIUS_KM / UNIT_KM;
    for (const k of keys) {
      const O = this.meshes.get(k)!.position, rO = maxRadiusKm(k) / UNIT_KM;
      const ax = O.x - sunPos.x, ay = O.y - sunPos.y, az = O.z - sunPos.z;
      const dSun = Math.sqrt(ax * ax + ay * ay + az * az);
      const ux = ax / dSun, uy = ay / dSun, uz = az / dSun;
      const qx = P.x - O.x, qy = P.y - O.y, qz = P.z - O.z;
      const D = qx * ux + qy * uy + qz * uz;              // how far behind the caster, along the axis
      if (D <= -rP) continue;
      const ox = qx - D * ux, oy = qy - D * uy, oz = qz - D * uz;
      const off = Math.sqrt(ox * ox + oy * oy + oz * oz);
      const reach = rP + rO + Math.max(D, 0) * (rSun + rO) / dSun;
      if (off >= reach) continue;
      pick.push({ key: k, score: -rO * (1 - off / reach) });
    }
    if (pick.length > max) pick.sort((a, b) => a.score - b.score);
    return pick;
  }

  // The Sun seen from a point in the scene's frame (km): the share of its
  // disc the bodies leave, the deepest single one (discs.js sunlight), for
  // craft and probes' markers. Bodies under 1/5000 of a radian across from
  // there are skipped: they cannot hide a twentieth of the Sun.
  sunlightAt(states: Record<FocusKey, BodyState>, r: readonly number[]): { nu: number; by: string | null; state: 'lit' | 'penumbra' | 'umbra' } {
    const sun = states.sun.r;
    const near: { key: string; rel: number[]; radius: number }[] = [];
    for (const b of BODIES) {
      if (b.key === 'sun') continue;
      const rel = sub(states[b.key].r, r);
      const R = maxRadiusKm(b.key);
      if (R / norm(rel) < 2e-4) continue;
      near.push({ key: b.key, rel, radius: R });
    }
    return sunlight(sub(sun, r), near);
  }

  // The moons whose shadows fall on a planet's rings now (rings.ts
  // ringOcc): the rings' outer radius as the receiver's.
  private ringCasters(key: BodyKey, sunPos: THREE.Vector3): THREE.Vector4[] {
    const out = (this.ringOcc[key] ??= Array.from({ length: MAX_RING_CASTERS }, () => new THREE.Vector4()));
    const keys = (this.moonKeys[key] ??= BODIES.filter((b) => b.parent === key).map((b) => b.key));
    const pick = this.pickCasters(this.meshes.get(key)!.position, (this.ringOuterKm[key] ?? 0) / UNIT_KM, keys, sunPos, this.ringPick, MAX_RING_CASTERS);
    for (let i = 0; i < MAX_RING_CASTERS; i++) {
      const k = pick[i]?.key;
      if (!k) { out[i].set(0, 0, 0, 0); continue; }
      const p = this.meshes.get(k)!.position;
      out[i].set(p.x, p.y, p.z, BODY_BY_KEY[k].radiusKm / UNIT_KM);
    }
    return out;
  }
  private ringOcc: Partial<Record<BodyKey, THREE.Vector4[]>> = {};
  private moonKeys: Partial<Record<BodyKey, BodyKey[]>> = {};
  private ringPick: { key: BodyKey; score: number }[] = [];
  // The outermost ring drawn (km), as the receiver for the moons' shadows.
  ringOuterKm: Partial<Record<BodyKey, number>> = { uranus: 103000, neptune: 63000, jupiter: 226000 };

  // A material's shadow casters (bodyMaterial.ts occluders) from a pick.
  private fillOccluders(m: THREE.ShaderMaterial, keys: { key: BodyKey }[], caster: (k: BodyKey) => { A: THREE.Matrix3; k: number }): void {
    const u = m.uniforms;
    const occ = u.occluders.value as THREE.Vector4[];
    const occAxes = u.occAxes.value as THREE.Matrix3[];
    u.umbraOcc.value = -1;
    for (let i = 0; i < MAX_OCCLUDERS; i++) {
      const k = keys[i]?.key;
      if (!k) { occ[i].set(0, 0, 0, 0); continue; }
      const p = this.meshes.get(k)!.position;
      const c = caster(k);
      occ[i].set(p.x, p.y, p.z, c.k);
      occAxes[i].copy(c.A);
      if (k === 'earth') u.umbraOcc.value = i;
    }
  }
  // Each shadow caster's map to its unit sphere (ELLIPSOID_SHADOW), worked
  // out the first time a frame (lightFrame, updateLighting) asks for it,
  // into a Matrix3 kept from frame to frame.
  private casters = new Map<BodyKey, { A: THREE.Matrix3; k: number; r: [number, number, number]; frame: number }>();
  private lightFrame = 0;
  caster = (k: BodyKey): { A: THREE.Matrix3; k: number } => {
    let c = this.casters.get(k);
    if (!c) {
      // The Earth casts its shadow as if 87 km larger: its air is opaque
      // that high along the grazing rays (Herald and Sinnott 2014, from
      // 22,539 crater timings in lunar eclipses).
      const grow = k === 'earth' ? EARTH_OCCULTING_KM : 0;
      c = { A: new THREE.Matrix3(), k: 0, r: BODY_BY_KEY[k].radiiKm.map((x) => (x + grow) / UNIT_KM) as [number, number, number], frame: -1 };
      this.casters.set(k, c);
    }
    if (c.frame !== this.lightFrame) {
      c.k = shadowAxes(this.materials.get(k)!.uniforms.toBody.value as THREE.Matrix3, c.r, c.A);
      c.frame = this.lightFrame;
    }
    return c;
  };
  private allCasterKeys = BODIES.filter((b) => b.key !== 'sun').map((b) => b.key);
  private extraPick: { key: BodyKey; score: number }[] = [];

  // Shadows on a body drawn outside the catalogue (a focused asteroid or
  // irregular moon, bodyMaterial.ts): any body whose shadow reaches it.
  shadowOn(m: THREE.ShaderMaterial | null, centre: THREE.Vector3, radius: number, sunPos: THREE.Vector3): void {
    if (!m) return;
    this.fillOccluders(m, this.pickCasters(centre, radius, this.allCasterKeys, sunPos, this.extraPick, MAX_OCCLUDERS), this.caster);
  }

  // The lighting's scratch, kept from frame to frame.
  private axesNow = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  private basis = new THREE.Matrix4();
  private pole = new THREE.Vector3();
  private m3 = new THREE.Matrix3();
  // J2000 equatorial direction -> render frame, for the ring systems.
  private eqjDirToRender = (v: Vec3): THREE.Vector3 => toRender(eqjToEcl(v) as Vec3, new THREE.Vector3());

  // A body's body-fixed axes now as unit vectors in render coordinates,
  // into out: the rows of the render -> body-fixed rotation.
  bodyAxesRender(key: BodyKey, date: Date, out: THREE.Vector3[]): THREE.Vector3[] {
    const a = bodyAxesEqj(key, date) as Vec3[];
    for (let i = 0; i < 3; i++) toRender(eqjToEcl(a[i]) as Vec3, out[i]).normalize();
    return out;
  }

  // Each frame, first: every body turned to its axes now (the mesh, and
  // its material's render -> body-fixed rotation).
  orient(date: Date): void {
    this.lightFrame++;
    for (const [key, m] of this.materials) {
      // The mesh turns with the body's axes, so its ellipsoid's axes are the body's.
      const [X, Y, Z] = this.bodyAxesRender(key, date, this.axesNow);
      (m.uniforms.toBody.value as THREE.Matrix3).set(X.x, X.y, X.z, Y.x, Y.y, Y.z, Z.x, Z.y, Z.z);
      this.meshes.get(key)!.quaternion.setFromRotationMatrix(this.basis.makeBasis(X, Y, Z));
    }
  }

  // Each frame, after orient(): each body's sunlight and the casters of
  // the shadows on it.
  light(states: Record<FocusKey, BodyState>, sunPos: THREE.Vector3): void {
    for (const [key, m] of this.materials) {
      (m.uniforms.bodyCentre.value as THREE.Vector3).copy(this.meshes.get(key)!.position);
      const r = states[key].r;
      const dAu = norm(r) / AU_KM;
      const u = m.uniforms;
      u.irradiance.value = 1 / (dAu * dAu);
      (u.sunPos.value as THREE.Vector3).copy(sunPos);
      u.sunRadius.value = SUN_RADIUS_KM / UNIT_KM;
      this.fillOccluders(m, this.pickOccluders(key, sunPos), this.caster);
    }
  }

  // A body's atmosphere shell, from its body's material and mesh.
  atmosphere(key: BodyKey, shell: THREE.Mesh, sunPos: THREE.Vector3): void {
    const mesh = this.meshes.get(key)!;
    const p = mesh.position;
    const body = this.materials.get(key)!;
    // The shell is the ellipsoid scaled from the ground sphere's radius to
    // its top's, turned with the body; its shader works in the ground
    // sphere's space (atmoShape: rows X Rg/a, Y Rg/b, Z Rg/c).
    const u = (shell.material as THREE.ShaderMaterial).uniforms;
    const Rg = u.atmoRg.value as number;
    const [ra, rb, rc] = BODY_BY_KEY[key].radiiKm;
    shell.position.copy(p);
    shell.quaternion.copy(mesh.quaternion);
    shell.scale.set(ra / Rg, rb / Rg, rc / Rg);
    const shape = u.atmoShape.value as THREE.Matrix3;
    shadowAxes(body.uniforms.toBody.value as THREE.Matrix3, [ra / Rg, rb / Rg, rc / Rg], shape);
    (body.uniforms.atmoShape.value as THREE.Matrix3).copy(shape);
    (shell.userData.sunDir as THREE.Vector3).copy(sunPos).sub(p).normalize();
    u.irradiance.value = body.uniforms.irradiance.value;
    // The Moon in the shell's space, for its shadow in the air (a solar eclipse).
    if (key === 'earth') {
      const su = (shell.material as THREE.ShaderMaterial).uniforms;
      (su.shellMoon.value as THREE.Vector3).copy(this.meshes.get('moon')!.position).sub(p).applyMatrix3(shape).multiplyScalar(UNIT_KM);
      su.shellMoonR.value = BODY_BY_KEY.moon.radiusKm;
      su.shellSunA.value = Math.asin(SUN_RADIUS_KM / (sunPos.distanceTo(p) * UNIT_KM));
    }
  }

  // Saturn's rings: on Saturn's equator, lit, with Saturn's and the moons'
  // shadows on them and theirs on Saturn and its moons.
  saturnRings(rings: THREE.Mesh, sunPos: THREE.Vector3): void {
    const sat = this.materials.get('saturn')!;
    const pole = this.pole.set(0, 0, 1).applyMatrix3(this.m3.copy(sat.uniforms.toBody.value as THREE.Matrix3).transpose());
    const p = this.meshes.get('saturn')!.position;
    rings.position.copy(p);
    rings.quaternion.setFromUnitVectors(PLUS_Z, pole.normalize());
    const u = (rings.material as THREE.ShaderMaterial).uniforms;
    (u.normal.value as THREE.Vector3).copy(pole);
    u.irradiance.value = sat.uniforms.irradiance.value;
    (u.sunPos.value as THREE.Vector3).copy(sunPos);
    u.sunRadius.value = SUN_RADIUS_KM / UNIT_KM;
    (u.planetPos.value as THREE.Vector3).copy(p);
    const c = this.caster('saturn');
    (u.planetAxes.value as THREE.Matrix3).copy(c.A);
    u.planetK.value = c.k;
    this.ringCasters('saturn', sunPos).forEach((v, i) => (u.ringOcc.value as THREE.Vector4[])[i].copy(v));
    // The rings' plane, for their shadow on Saturn and its moons.
    for (const b of BODIES) if (b.key === 'saturn' || b.parent === 'saturn') setRingPlane(this.materials.get(b.key)!, p, pole);
  }

  // Jupiter's, Uranus's and Neptune's rings (ringSystems.ts); pxAngle, a
  // canvas pixel's angular size.
  planetRings(list: { key: BodyKey; update: (f: RingFrame) => void }[], sunPos: THREE.Vector3, date: Date, pxAngle: number): void {
    const jd = jdFromTt(ttSeconds(date.getTime()));
    for (const r of list) {
      r.update({
        planetPos: this.meshes.get(r.key)!.position,
        poleEqj: bodyAxesEqj(r.key, date)[2] as Vec3,
        toRender: this.eqjDirToRender,
        sunPos, sunRadius: SUN_RADIUS_KM / UNIT_KM,
        irradiance: this.materials.get(r.key)!.uniforms.irradiance.value as number,
        caster: this.caster(r.key), jd, moons: this.ringCasters(r.key, sunPos),
        pxAngle,
      });
    }
  }
}
