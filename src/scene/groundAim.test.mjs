// src/scene/groundAim.test.mjs: where a chosen target is in the ground view's
// sky (groundAim.ts): a star by its direction, a nearby target by its place.
//
// - a star's place does not depend on how far out it is put (parallax under a
//   milli-degree between 1e12 and 1e13 km);
// - a direction and its opposite are 180 deg apart in azimuth, their true
//   altitudes opposite: one of the two is below the horizon;
// - the apparent altitude is at or over the true one.
//
//   node src/scene/groundAim.test.mjs

import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';
import { siteOf } from '@digital-orrery/physics/site.js';

const root = fileURLToPath(new URL('../..', import.meta.url));
const { starGeo, skyOf } = (await runnerImport('/src/scene/groundAim.ts', { root, configFile: false, logLevel: 'error' })).module;

let passed = 0, failed = 0;
function check(name, fn) {
  let ok;
  try { ok = fn(); } catch (err) { ok = false; console.log(`        threw ${err}`); }
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (ok) passed++; else failed++;
}

const site = siteOf(51.4769, -0.0005, 0.0017);
const t = Date.UTC(2026, 11, 9, 12);
const unit = (v) => { const n = Math.hypot(...v); return v.map((x) => x / n); };
const d = unit([0.3, -0.8, 0.5]);

check('starGeo puts a star 1e12 km out along its direction', () => {
  const g = starGeo(d);
  return Math.abs(Math.hypot(...g) - 1e12) < 1 && g.every((x, i) => Math.abs(x / 1e12 - d[i]) < 1e-12);
});
check('a star\'s sky place is the same however far out it is put (within 1e-3 deg)', () => {
  const a = skyOf(site, t, starGeo(d)), b = skyOf(site, t, d.map((x) => x * 1e13));
  return Math.abs(a.trueAltDeg - b.trueAltDeg) < 1e-3 && Math.abs(a.azDeg - b.azDeg) < 1e-3;
});
check('a direction and its opposite have opposite true altitudes and azimuths 180 deg apart', () => {
  const a = skyOf(site, t, starGeo(d)), b = skyOf(site, t, starGeo(d.map((x) => -x)));
  const dAz = Math.abs((((a.azDeg - b.azDeg) % 360) + 360) % 360 - 180);
  return Math.abs(a.trueAltDeg + b.trueAltDeg) < 1e-3 && dAz < 1e-3;
});
check('exactly one of a direction and its opposite is above the horizon', () => {
  const a = skyOf(site, t, starGeo(d)), b = skyOf(site, t, starGeo(d.map((x) => -x)));
  return (a.apparentAltDeg < 0) !== (b.apparentAltDeg < 0) || Math.abs(a.trueAltDeg) < 1;
});
check('refraction only lifts: the apparent altitude is at or over the true one', () => {
  const a = skyOf(site, t, starGeo(d)), b = skyOf(site, t, starGeo(d.map((x) => -x)));
  return a.apparentAltDeg >= a.trueAltDeg - 1e-12 && b.apparentAltDeg >= b.trueAltDeg - 1e-12;
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
