// src/scene/air.test.mjs: the air in the ground view's picture (air.ts)
// and the twilight dome's numbers (groundView.ts).
//
// - airLift turns a direction to its apparent altitude, observer.js's
//   apparentAltDeg of its true one, keeping its azimuth and length, and
//   airLower undoes it;
// - the shaders' refraction and airmass (air.ts AIR_GLSL) are observer.js's
//   expressions: their GLSL, read as JavaScript, gives the same numbers;
// - setAir compiles the air into the sky's shaders on the ground only (the
//   define GROUND_AIR), rebuilding them when that changes, not every frame;
// - the stars' dimming by the Sun's altitude, and the dome's colours, each
//   a DESIGN.md token.
//
// It is TypeScript, so Vite's module runner loads it.
//
//   node src/scene/air.test.mjs

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';
import * as THREE from 'three';
import { refractionDeg, apparentAltDeg, airmass } from '@digital-orrery/physics/observer.js';

const root = fileURLToPath(new URL('../..', import.meta.url));
const load = async (id) => (await runnerImport(id, { root, configFile: false, logLevel: 'error' })).module;
const { AIR_GLSL, airLift, airLower, airUniforms, setAir } = await load('/src/scene/air.ts');
const { GroundView } = await load('/src/scene/groundView.ts');

let failed = 0;
function check(ok, what) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${what}`);
  if (!ok) failed++;
}
const DEG = Math.PI / 180;

// A zenith that is not an axis, and a direction at an azimuth and altitude
// about it (azimuth from a fixed horizontal axis).
const up = new THREE.Vector3(0.3, -0.5, 0.8).normalize();
const east = new THREE.Vector3().crossVectors(up, new THREE.Vector3(0, 0, 1)).normalize();
const north = new THREE.Vector3().crossVectors(up, east);
const at = (azDeg, altDeg, len = 1) => {
  const az = azDeg * DEG, alt = altDeg * DEG;
  return new THREE.Vector3().addScaledVector(east, Math.cos(alt) * Math.sin(az)).addScaledVector(north, Math.cos(alt) * Math.cos(az)).addScaledVector(up, Math.sin(alt)).multiplyScalar(len);
};
const altOf = (v) => Math.asin(v.dot(up) / v.length()) / DEG;
const azOf = (v) => Math.atan2(v.dot(east), v.dot(north)) / DEG;

console.log('Refraction in the picture (air.ts airLift, airLower)');
{
  let worstAlt = 0, worstAz = 0, worstLen = 0, worstBack = 0, worstOut = 0;
  for (const h of [-5, -1, -0.5, 0, 0.5, 2, 5, 10, 20, 45, 70, 89.9]) {
    for (const az of [0, 37, 123, 250]) {
      const p = at(az, h, 384.4), q = new THREE.Vector3();
      const a = airLift(p, up, q);
      worstAlt = Math.max(worstAlt, Math.abs(altOf(q) - apparentAltDeg(h)));
      worstOut = Math.max(worstOut, Math.abs(a - apparentAltDeg(h)));
      worstAz = Math.max(worstAz, Math.abs(((azOf(q) - az + 540) % 360) - 180));
      worstLen = Math.max(worstLen, Math.abs(q.length() - p.length()) / p.length());
      airLower(q, up, q);
      worstBack = Math.max(worstBack, p.distanceTo(q) / p.length());
    }
  }
  check(worstAlt < 1e-9 && worstOut < 1e-9, `airLift lifts -5° to 89.9° to observer.js apparentAltDeg, and returns it (worst ${worstAlt.toExponential(1)}°)`);
  check(worstAz < 1e-9 && worstLen < 1e-12, `keeping the azimuth (worst ${worstAz.toExponential(1)}°) and the length (worst ${worstLen.toExponential(1)})`);
  check(worstBack < 1e-10, `airLower undoes it (worst ${(worstBack / DEG).toExponential(1)}°)`);
  const z = up.clone().multiplyScalar(2), out = new THREE.Vector3();
  check(Math.abs(airLift(z, up, out) - apparentAltDeg(90)) < 1e-6 && out.distanceTo(z) < 1e-15, 'the zenith stays where it is');
}

console.log('The shaders\' refraction and airmass are observer.js\'s');
{
  // The two GLSL functions read as JavaScript: float declarations as let,
  // and GLSL's built-ins as Math's.
  const fn = (name) => {
    const m = AIR_GLSL.match(new RegExp(`float ${name}\\(float (\\w+)\\) \\{([\\s\\S]*?)\\n\\}`));
    if (!m) throw new Error(`no ${name} in AIR_GLSL`);
    const body = m[2].replace(/\bfloat\s+/g, 'let ').replace(/(\d)\.0\b/g, '$1');
    return new Function('radians', 'tan', 'cos', 'pow', 'max', `return function (${m[1]}) {${body}\n};`)((x) => x * DEG, Math.tan, Math.cos, Math.pow, Math.max);
  };
  const R = fn('airRefractionDeg'), X = fn('airmassAt');
  let worstR = 0, worstX = 0;
  for (let k = -9100; k <= 9100; k += 7) {
    const h = k / 100;
    worstR = Math.max(worstR, Math.abs(R(h) - refractionDeg(h)));
    if (h >= -1) worstX = Math.max(worstX, Math.abs(X(h) - airmass(h)) / airmass(h));
  }
  check(worstR < 1e-15 && R(-91) === 0 && R(91) === 0, `airRefractionDeg is refractionDeg from -91° to 91°, the taper below -1° included (worst ${worstR.toExponential(1)}°)`);
  check(worstX < 1e-14 && X(-1.01) >= 1e9, `airmassAt is airmass from -1° to 90° (worst ${worstX.toExponential(1)} of it), and huge below -1°`);
  check(/AIR_K = 0\.200;/.test(AIR_GLSL), 'the shaders\' k is 0.2 mag per airmass, observer.js extinctionMag\'s default');
}

console.log('The air in the sky\'s shaders on the ground only (air.ts setAir)');
{
  const m = new THREE.ShaderMaterial({ uniforms: airUniforms() });
  const v = [m.version];
  setAir(m, up); v.push(m.version);
  setAir(m, up); v.push(m.version);
  const on = 'GROUND_AIR' in m.defines && m.uniforms.refractOn.value === 1 && m.uniforms.zenithRender.value.equals(up);
  setAir(m, null); v.push(m.version);
  setAir(m, null); v.push(m.version);
  const off = !('GROUND_AIR' in m.defines) && m.uniforms.refractOn.value === 0;
  check(on && off && v.map((x) => x - v[0]).join() === '0,1,1,2,2', `GROUND_AIR and the zenith on the ground, neither off it; the shader rebuilt when that changes, not every frame (versions ${v.map((x) => x - v[0]).join(', ')})`);
}

console.log('The sky by the Sun\'s altitude (groundView.ts setSun, its twilight dome)');
{
  // Standing at 0 N, 0 E in an Earth frame left as it is: the local up
  // is +x, east +y, north +z.
  const g = new GroundView(new THREE.Scene());
  g.setPlace({ lat: 0, lon: 0, heightM: 0 });
  g.pose(0, new THREE.Object3D());
  const sunAt = (alt) => new THREE.Vector3(Math.sin(alt * DEG), Math.cos(alt * DEG), 0).multiplyScalar(1.5e5);
  const SEEN = [[-40, 0], [-18, 0], [-15, 1], [-12, 2], [-9, 3.5], [-6, 5], [-3, 8.5], [0, 12], [30, 12]];
  const off = SEEN.filter(([a, m]) => { const left = g.setSun(sunAt(a)); return Math.abs(left / 10 ** (-0.4 * m) - 1) > 1e-9 || Math.abs(g.sunAltDeg - a) > 1e-9; });
  check(off.length === 0, `the stars' light left by the sky's: dimmed ${SEEN.map(([a, m]) => `${m} mag at ${a}°`).join(', ')}${off.length ? ` (not at ${off.map(([a]) => `${a}°`).join(', ')})` : ''}`);
  // The dome's colours (its uniforms, back to sRGB hex).
  const u = g.dome.material.uniforms;
  const design = readFileSync(new URL('../../DESIGN.md', import.meta.url), 'utf8').toLowerCase();
  const stages = [['-18', u.c18], ['-12', u.c12], ['-6', u.c6], ['0', u.c0]].map(([a, c]) => [a, `#${c.value.getHexString()}`]);
  check(stages.map(([, h]) => h).join() === '#000000,#24204a,#2c4a7c,#8fa9bf' && stages.every(([, h]) => design.includes(h)), `the dome's colours at the twilight stages are DESIGN.md's (${stages.map(([a, h]) => `${a}°: ${h}`).join(', ')})`);
  g.setVisible(true);
  g.setSun(sunAt(-25)); g.draw(800, 1);
  const night = g.dome.mesh.visible;
  g.setSun(sunAt(-23)); g.draw(800, 1);
  check(!night && g.dome.mesh.visible, 'the dome is left out while it would add nothing (the Sun below -24°), drawn above');
}

console.log(`\n${failed ? `${failed} FAILED` : 'all passed'}`);
process.exit(failed ? 1 : 0);
