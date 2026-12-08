// src/scene/groundView.test.mjs: the camera standing on the Earth
// (groundView.ts), in an Earth frame given as a plain object: identity,
// then turned and moved.
//
// - the eye 1.7 m above the WGS-84 ellipsoid along the local up, whatever
//   height the place keeps, looking along the azimuth and altitude asked;
// - the eye and its view turning and moving with the Earth's frame;
// - the altitude held between -5 and 90 deg, the azimuth wrapped, the
//   field of view held between 10 and 100 deg;
// - the horizon's dip for a 1.7 m eye, and the mask's edge at it;
// - aimAt turning the look to a direction, the altitude held, and saying
//   when the direction is below the horizon.
//
// It is TypeScript, so Vite's module runner loads it.
//
//   node src/scene/groundView.test.mjs

import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';
import * as THREE from 'three';

const root = fileURLToPath(new URL('../..', import.meta.url));
const load = async (id) => (await runnerImport(id, { root, configFile: false, logLevel: 'error' })).module;
const { GroundView } = await load('/src/scene/groundView.ts');
const { UNIT_KM } = await load('/src/scene/units.ts');

let passed = 0, failed = 0;
function check(name, fn) {
  let ok;
  try { ok = fn(); } catch (err) { ok = false; console.log(`        threw ${err}`); }
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (ok) passed++; else failed++;
}
const near = (v, x, y, z, tol) => Math.abs(v.x - x) < tol && Math.abs(v.y - y) < tol && Math.abs(v.z - z) < tol;
const forward = (q) => new THREE.Vector3(0, 0, -1).applyQuaternion(q);
const upOf = (q) => new THREE.Vector3(0, 1, 0).applyQuaternion(q);
const A_KM = 6378.137, EYE_KM = 0.0017;

const g = new GroundView(new THREE.Scene());
g.setPlace({ lat: 0, lon: 0, heightM: 46 });
g.look.azDeg = 0; g.look.altDeg = 0;
const earth = new THREE.Object3D();
const pose = g.pose(Date.UTC(2026, 10, 10, 11), earth);

check('at lat 0, lon 0 the eye is 1.7 m above the WGS-84 surface along +x', () =>
  Math.abs(pose.position.x * UNIT_KM - (A_KM + EYE_KM)) < 1e-9 && Math.abs(pose.position.y) < 1e-12 && Math.abs(pose.position.z) < 1e-12);
check('the eye is 1.7 m up whatever height the place keeps (46 m here)', () => Math.abs(pose.position.length() * UNIT_KM - A_KM - EYE_KM) < 1e-9);
check('at az 0, alt 0 it looks north (+z) with the local up (+x) up', () => near(forward(pose.quaternion), 0, 0, 1, 1e-12) && near(upOf(pose.quaternion), 1, 0, 0, 1e-12));

g.look.azDeg = 90; g.look.altDeg = 30;
check('at az 90, alt 30 it looks east (+y) and 30 deg up', () => {
  const f = forward(g.pose(0, earth).quaternion), s = Math.sin(Math.PI / 6), c = Math.cos(Math.PI / 6);
  return near(f, s, c, 0, 1e-12);
});

// The Earth turned 90 deg about its pole and 1000 units away: the place
// and its view turn and move with it.
const turned = new THREE.Object3D();
turned.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
turned.position.set(1000, 0, 0);
g.look.azDeg = 0; g.look.altDeg = 0;
const moved = g.pose(0, turned);
check('the eye and its view turn and move with the Earth\'s frame', () =>
  Math.abs(moved.position.x - 1000) < 1e-9 && Math.abs(moved.position.y * UNIT_KM - (A_KM + EYE_KM)) < 1e-9
  && near(forward(moved.quaternion), 0, 0, 1, 1e-12) && near(upOf(moved.quaternion), 0, 1, 0, 1e-12));

g.turn(0, -100);
const low = g.look.altDeg;
g.turn(0, 500);
check('turn holds the altitude between -5 and 90 deg', () => low === -5 && g.look.altDeg === 90);
g.look.azDeg = 5;
g.turn(-10, 0);
const west = g.look.azDeg;
g.turn(370, 0);
check('turn wraps the azimuth to 0 to 360 deg', () => Math.abs(west - 355) < 1e-12 && Math.abs(g.look.azDeg - 5) < 1e-12);

g.look.fovDeg = 60;
g.zoom(100);
const wide = g.look.fovDeg;
g.zoom(1e-3);
check('zoom holds the field of view between 10 and 100 deg', () => wide === 100 && g.look.fovDeg === 10);

check('the horizon\'s dip for a 1.7 m eye is 0.0419 deg', () => Math.abs(g.horizonDipDeg(1.7) - 0.0419) < 0.001);
g.pose(0, earth);
const at = (altDeg) => { const a = (altDeg * Math.PI) / 180; return new THREE.Vector3(Math.sin(a), 0, Math.cos(a)); };
const dip = g.horizonDipDeg(1.7);
check('the mask\'s edge is at the dip: hidden just under it, clear just over it', () =>
  g.belowHorizon(at(-dip - 0.002)) && !g.belowHorizon(at(-dip + 0.002)) && !g.belowHorizon(at(0)) && g.belowHorizon(at(-90)));

const up = g.aimAt(120, 35);
check('aimAt sets the azimuth and altitude, and says it is above the horizon', () =>
  up.below === false && g.look.azDeg === 120 && g.look.altDeg === 35);
const down = g.aimAt(120, -30);
check('aimAt(120, -30) holds the altitude at -5 and says it is below the horizon', () =>
  down.below === true && g.look.azDeg === 120 && g.look.altDeg === -5);
check('aimAt wraps the azimuth, and 0 deg is not below', () => {
  const r = g.aimAt(-30, 0);
  return r.below === false && Math.abs(g.look.azDeg - 330) < 1e-12 && g.look.altDeg === 0;
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
