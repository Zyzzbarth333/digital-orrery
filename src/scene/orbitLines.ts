// src/scene/orbitLines.ts
//
// The bodies' orbit lines (docs/frontend/scene.md): each a period of its
// body's path about its origin (its parent, or the SSB in the SSB frame),
// sampled from the ephemeris, not drawn as an ellipse, with a glowing
// trail behind the body (orbitTrail.ts); and, for the focused body and its
// planet, a fine stretch about the body that keeps the line on it up
// close. Each line is drawn about its origin's render position, which the
// scene hands place() each frame.

import * as THREE from 'three';
import { moonTablesVersion } from '@digital-orrery/physics/moonTables.js';
import { sub } from '@digital-orrery/physics/vec.js';
import { BODIES, BODY_BY_KEY, isPlanetMoon, type BodyKey } from './catalogue';
import { orbitDays, orbitOrigin, relativePosition, type Frame } from './bodyState';
import { orbitTrailMaterial, reachOf } from './orbitTrail';
import { toRender } from './units';

type Vec3 = [number, number, number];

// A click this near an orbit line on screen (px) picks it.
const ORBIT_PICK_PX = 6;
const ORBIT_SAMPLES = 360;
// The stretch of an orbit around its body, drawn finely for the focused
// body (and its planet, for a moon): 360
// samples leave each chord a degree long, which bows up to 5,700 km off the
// Earth's orbit (as wide as the Earth) and shows as a bent, offset line up
// close. This window, 0.5 % of a period either side in 256 steps, keeps the
// chords' bow near a kilometre at 1 au.
const NEAR_HALF = 0.005, NEAR_SAMPLES = 256;

// The fine stretch about the focused body: its centre time and its centre's
// position about the parent (km), which the line's vertices are relative
// to, so float32 keeps them to metres.
interface NearOrbit { key: BodyKey; line: THREE.Line; centreMs: number; centreKm: Vec3; epochMs: number; frame: Frame }

interface OrbitLine {
  line: THREE.Line;
  epochMs: number;      // centre of the sampled span
  sampledAt: number;    // performance.now() of the last resample
}

// An orbit line: a faint whole orbit with a glowing trail behind the body
// (orbitTrail.ts), from its render-unit points, each point's time from the
// line's centre in periods (us), and the distance its fade reaches.
function makeTrail(pts: Float32Array, us: Float32Array, colour: number, reach: number): THREE.Line<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(pts, 3));
  geom.setAttribute('u', new THREE.BufferAttribute(us, 1));
  const line = new THREE.Line(geom, orbitTrailMaterial(colour));
  line.material.uniforms.reach.value = reach;
  line.frustumCulled = false;
  return line;
}
function removeTrail(line: THREE.Line): void {
  line.removeFromParent();
  line.geometry.dispose();
  (line.material as THREE.Material).dispose();
}

export class OrbitLines {
  private orbits = new Map<BodyKey, OrbitLine>();
  private nearOrbits = new Map<BodyKey, NearOrbit>();
  private moonTablesSeen = -1;
  private tmp = new THREE.Vector3();
  // The frame orbits are drawn in (setFrame).
  frame: Frame = 'sun';

  constructor(private scene: THREE.Scene) {}

  // Sample a body's orbit about its origin (its parent, or the SSB) from
  // the ephemeris, centred on t.
  private sample(key: BodyKey, tMs: number): THREE.Line | null {
    const b = BODY_BY_KEY[key];
    const days = orbitDays(key, this.frame);
    if (!orbitOrigin(key, this.frame) || !days) return null;
    const pts = new Float32Array((ORBIT_SAMPLES + 1) * 3);
    const us = new Float32Array(ORBIT_SAMPLES + 1);
    const span = days * 86400e3;
    for (let i = 0; i <= ORBIT_SAMPLES; i++) {
      const d = new Date(tMs - span / 2 + (span * i) / ORBIT_SAMPLES);
      toRender(relativePosition(key, d, this.frame), this.tmp);
      pts.set([this.tmp.x, this.tmp.y, this.tmp.z], i * 3);
      us[i] = i / ORBIT_SAMPLES - 0.5;          // time offset from the centre, in periods
    }
    return makeTrail(pts, us, b.colour, reachOf(pts));     // fades close in (orbitTrail.ts)
  }

  // The fine stretches: the focused body's, and its planet's when it is a
  // moon (the planet's orbit passes the camera too). Each is resampled when
  // its body has moved a fifth of the way to its edge, or its coarse line
  // is resampled (the trail's offsets count from that line's centre).
  private updateNear(tMs: number, focus: BodyKey | null): void {
    const want = new Set<BodyKey>();
    const drawn = (k: BodyKey) => !!orbitOrigin(k, this.frame) && !!orbitDays(k, this.frame);
    if (focus) {
      const f = BODY_BY_KEY[focus];
      if (drawn(f.key)) want.add(f.key);
      if (f.parent && isPlanetMoon(f.key) && drawn(f.parent)) want.add(f.parent);
    }
    for (const k of [...this.nearOrbits.keys()]) if (!want.has(k)) this.dropNear(k);
    for (const key of want) {
      const b = BODY_BY_KEY[key], o = this.orbits.get(key), frame = this.frame;
      if (!o) continue;
      // The coarse line's span (a period, or the Sun's drawn path about the
      // SSB): its trail offsets count in it.
      const period = orbitDays(key, frame)! * 86400e3, half = NEAR_HALF * period, n = this.nearOrbits.get(key);
      if (n && n.epochMs === o.epochMs && n.frame === frame && Math.abs(tMs - n.centreMs) < 0.2 * half) continue;
      if (n) this.dropNear(key);
      const centreKm = relativePosition(key, new Date(tMs), frame);
      const pts = new Float32Array((NEAR_SAMPLES + 1) * 3), us = new Float32Array(NEAR_SAMPLES + 1);
      for (let i = 0; i <= NEAR_SAMPLES; i++) {
        const t = tMs - half + (2 * half * i) / NEAR_SAMPLES;
        toRender(sub(relativePosition(key, new Date(t), frame), centreKm), this.tmp);
        pts.set([this.tmp.x, this.tmp.y, this.tmp.z], i * 3);
        us[i] = (t - o.epochMs) / period;
      }
      const line = makeTrail(pts, us, b.colour, (o.line.material as THREE.ShaderMaterial).uniforms.reach.value);
      this.scene.add(line);
      this.nearOrbits.set(key, { key, line, centreMs: tMs, centreKm, epochMs: o.epochMs, frame });
      // The coarse line leaves this stretch to it.
      (o.line.material as THREE.ShaderMaterial).uniforms.gap.value.set((tMs - o.epochMs) / period, NEAR_HALF);
    }
  }

  private dropNear(key: BodyKey): void {
    const n = this.nearOrbits.get(key);
    if (!n) return;
    removeTrail(n.line);
    const o = this.orbits.get(key);
    if (o) (o.line.material as THREE.ShaderMaterial).uniforms.gap.value.set(0, -1);
    this.nearOrbits.delete(key);
  }

  // Each frame: the lines resampled as the clock moves on, then the fine
  // stretches for focus (the body the camera is on, or null).
  update(tMs: number, now: number, focus: BodyKey | null): void {
    const start = performance.now();
    // A year of the moons' tables has arrived: their lines are redrawn
    // from it (they were drawn from the mean elements).
    if (moonTablesVersion() !== this.moonTablesSeen) {
      this.moonTablesSeen = moonTablesVersion();
      for (const [key, o] of this.orbits) if (isPlanetMoon(key)) { o.epochMs = NaN; o.sampledAt = -Infinity; }
    }
    for (const b of BODIES) {
      const days = orbitDays(b.key, this.frame);
      if (!orbitOrigin(b.key, this.frame) || !days) continue;
      const o = this.orbits.get(b.key);
      const period = days * 86400e3;
      // Resample when the sim has moved 5 % of a period (the orbit precesses
      // and the drawn span should stay centred), at most twice a second per
      // line and for at most 2 ms a frame (a planet's line costs about 3 ms,
      // a moon's a tenth of that), so time warp does not stall a frame.
      if (o && (Math.abs(tMs - o.epochMs) < 0.05 * period || now - o.sampledAt < 500)) continue;
      const line = this.sample(b.key, tMs);
      if (!line) continue;
      if (o) {
        this.dropNear(b.key);
        removeTrail(o.line);
      }
      this.scene.add(line);
      this.orbits.set(b.key, { line, epochMs: tMs, sampledAt: now });
      if (performance.now() - start > 2) break;
    }
    this.updateNear(tMs, focus);
  }

  // Give orbits and distances about the Sun's centre or the SSB: the
  // lines about the one change (the moons' stay about their planets).
  setFrame(frame: Frame): void {
    if (frame === this.frame) return;
    this.frame = frame;
    for (const b of BODIES) {
      if (b.parent !== 'sun' && b.key !== 'sun') continue;
      const o = this.orbits.get(b.key);
      if (!o) continue;
      removeTrail(o.line);
      this.orbits.delete(b.key);
    }
  }

  // Each frame, after the bodies are placed: every line at its origin's
  // render position (a body's mesh, or the SSB's), its trail at the time.
  place(tMs: number, meshes: Map<BodyKey, THREE.Mesh>, ssb: THREE.Vector3): void {
    for (const b of BODIES) {
      const o = this.orbits.get(b.key);
      const origin = orbitOrigin(b.key, this.frame), days = orbitDays(b.key, this.frame);
      if (o && origin && days) {
        o.line.position.copy(origin === 'ssb' ? ssb : meshes.get(origin)!.position);
        (o.line.material as THREE.ShaderMaterial).uniforms.now.value = (tMs - o.epochMs) / (days * 86400e3);
      }
    }
    for (const n of this.nearOrbits.values()) {
      const origin = orbitOrigin(n.key, n.frame);
      if (!origin || !this.orbits.get(n.key)) continue;
      n.line.position.copy(origin === 'ssb' ? ssb : meshes.get(origin)!.position).add(toRender(n.centreKm, this.tmp));
      const m = n.line.material as THREE.ShaderMaterial, c = this.orbits.get(n.key)!.line.material as THREE.ShaderMaterial;
      m.uniforms.now.value = c.uniforms.now.value;
      n.line.visible = this.orbits.get(n.key)!.line.visible;
    }
  }

  // Drawn at a display level: divided by the exposure the output pass applies.
  setLevel(inv: number): void {
    for (const o of this.orbits.values()) (o.line.material as THREE.ShaderMaterial).uniforms.level.value = inv;
    for (const n of this.nearOrbits.values()) (n.line.material as THREE.ShaderMaterial).uniforms.level.value = inv;
  }

  // The orbit line nearest a click (px on the canvas w x h), within ORBIT_PICK_PX of
  // it: each drawn line's vertices projected as the last frame drew them,
  // and the distance to each segment on screen. The Sun's path about the
  // SSB is left out.
  pick(x: number, y: number, w: number, h: number, camera: THREE.Camera): BodyKey | null {
    const a = new THREE.Vector3();
    let best: BodyKey | null = null, bestD = ORBIT_PICK_PX;
    const lines: [BodyKey, THREE.Line][] = [...[...this.orbits].map(([k, o]): [BodyKey, THREE.Line] => [k, o.line]), ...[...this.nearOrbits].map(([k, n]): [BodyKey, THREE.Line] => [k, n.line])];
    const toScreen = (v: THREE.Vector3, m: THREE.Matrix4) => {
      v.applyMatrix4(m).project(camera);
      return v.z > 1 || v.z < -1 ? null : [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h] as const;
    };
    for (const [key, line] of lines) {
      if (key === 'sun' || !line.visible) continue;
      const pos = line.geometry.getAttribute('position') as THREE.BufferAttribute;
      let prev: readonly [number, number] | null = null;
      for (let i = 0; i < pos.count; i++) {
        const p = toScreen(a.fromBufferAttribute(pos, i), line.matrixWorld);
        if (p && prev) {
          const dx = p[0] - prev[0], dy = p[1] - prev[1], l2 = dx * dx + dy * dy;
          const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - prev[0]) * dx + (y - prev[1]) * dy) / l2)) : 0;
          const d = Math.hypot(prev[0] + t * dx - x, prev[1] + t * dy - y);
          if (d < bestD) { bestD = d; best = key; }
        }
        prev = p;
      }
    }
    return best;
  }
}
