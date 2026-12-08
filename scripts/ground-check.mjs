// scripts/ground-check.mjs
//
// The ground view's picture against its numbers (docs/frontend/ground-view.md#checks):
// standing at Brisbane in headless Chromium on this machine's GPU, with a
// 45 deg field, the pixel where Jupiter's and the Moon's meshes are drawn
// against the pixel of the direction observer.js gives them (topocentric's
// azimuth and apparent altitude, geometric + refraction), turned into the
// view by the ground view's own east-north-up frame. Each must lie within
// a pixel (CSS px, at DPR 1).
//
//   npm run build && node scripts/ground-check.mjs          (./dist)
//   node scripts/ground-check.mjs --url http://127.0.0.1:5173   (a dev server)
//   node scripts/ground-check.mjs --gpu nvidia --shots DIR      (a screenshot of each)
//
// The cases, on 10 November 2026 (UTC):
// - Jupiter at 11:00, the plan's time: 50 deg below the horizon then, so
//   its mesh is under the mask and off the canvas, but still placed;
// - the Moon at 08:15, 10.5 deg up just after sunset (it sets at 09:13);
// - Jupiter at 16:00, 14.7 deg up (it rises at 14:47).
// The numbers come from the physics package in Node, the ephemeris's
// DE442 table as the page has it; the page's clock is held at the time.
// The view is turned 10 deg in azimuth and 6 deg in altitude off the
// body, so it is drawn off the centre. Each line also gives how far
// refraction moved the body on the screen, which is what the check sees.
//
// Like the benchmarks it holds the shared GPU lock and caps the browser's
// memory (scripts/lib/chromium.mjs). Needs Node 22 (WebSocket). Exits 1 if
// a body is more than a pixel off.

import { join } from 'node:path';
import '../packages/physics/src/deNode.js';
import { helioStateEqj } from '../packages/physics/src/ephemeris.js';
import { siteOf } from '../packages/physics/src/site.js';
import { topocentric } from '../packages/physics/src/observer.js';
import { pageApi, withBrowser } from './lib/chromium.mjs';
import { makeArgs } from './lib/cli.mjs';

const PLACE = { lat: -27.4698, lon: 153.0251 };
const SITE = siteOf(PLACE.lat, PLACE.lon, 0.0017);   // the eye, 1.7 m above the ellipsoid (groundView.ts)
const FOV = 45, VIEW = { width: 1920, height: 1080 }, LIMIT_PX = 1;
const AT = (h, m) => Date.UTC(2026, 10, 10, h, m);
const CASES = [
  { key: 'jupiter', name: 'Jupiter', t: AT(11, 0), note: 'the plan\'s time, under the mask' },
  { key: 'moon', name: 'the Moon', t: AT(8, 15), note: 'just after sunset' },
  { key: 'jupiter', name: 'Jupiter', t: AT(16, 0), note: 'risen' },
];

// A body's geocentric position (ICRF/EQJ, km) from the ephemeris.
const geo = (key, t) => {
  const d = new Date(t), e = helioStateEqj('earth', d).r, b = helioStateEqj(key, d).r;
  return [b[0] - e[0], b[1] - e[1], b[2] - e[2]];
};

// In the page: the pixel (CSS px from the sky's top left) of a body's mesh
// and of a direction given by azimuth and altitude (deg) in the ground
// view's east-north-up frame, through the camera as drawn this frame.
const PIXELS = (key, azDeg, altDeg) => `(() => {
  const o = orrery, cam = o.camera, w = o.view.w, h = o.view.h, D = Math.PI / 180;
  const px = (v) => { const p = v.clone().project(cam); return [(p.x + 1) / 2 * w, (1 - p.y) / 2 * h]; };
  const V = cam.position.constructor, az = ${azDeg} * D, alt = ${altDeg} * D;
  const dir = new V(Math.cos(alt) * Math.sin(az), Math.cos(alt) * Math.cos(az), Math.sin(alt)).applyQuaternion(o.groundView.frame);
  return { drawn: px(o.meshes.get(${JSON.stringify(key)}).position), want: px(dir), w, h, tMs: o.clock.snapshot.timeMs };
})()`;
const FRAMES = 'new Promise((r) => { let n = 0; const f = () => (++n >= 3 ? r(true) : requestAnimationFrame(f)); requestAnimationFrame(f); })';

const { argv, opt } = makeArgs();
const url = opt('--url'), dist = opt('--dist', 'dist'), gpu = opt('--gpu', 'intel'), shots = opt('--shots');
if (argv.length) throw new Error(`Unknown arguments: ${argv.join(' ')}`);

let worst = 0;
const r = (v, n = 2) => v.toFixed(n);
await withBrowser({ url, dist, gpu, ...VIEW }, async ({ base, browser }) => {
  const p = pageApi(browser.cdp);
  await browser.cdp.send('Emulation.setDeviceMetricsOverride', { ...VIEW, deviceScaleFactor: 1, mobile: false });
  await p.open(`${base}/?ground=${PLACE.lat},${PLACE.lon}&t=${new Date(CASES[0].t).toISOString()}`);
  await p.waitFor('!!orrery.ground', 60000);
  console.log(`Brisbane (${PLACE.lat}, ${PLACE.lon}), the eye 1.7 m up; ${FOV}° field, ${VIEW.width} × ${VIEW.height} CSS px at DPR 1 (${r(FOV * 3600 / VIEW.height, 0)}″ a pixel)`);
  for (const c of CASES) {
    await p.eval(`(orrery.clock.setPlaying(false), orrery.clock.setTime(${c.t}), true)`);
    await p.eval(FRAMES);
    const tMs = await p.eval('orrery.clock.snapshot.timeMs');
    const s = topocentric(SITE, tMs, geo(c.key, tMs));
    await p.eval(`(orrery.ground.look = { azDeg: ${s.azDeg + 10}, altDeg: ${Math.max(-5, s.apparentAltDeg + 6)}, fovDeg: ${FOV} }, true)`);
    await p.eval(FRAMES);
    const got = await p.eval(PIXELS(c.key, s.azDeg, s.apparentAltDeg));
    if (got.tMs !== tMs) throw new Error(`the page's clock moved (${got.tMs} after ${tMs})`);
    const trueAt = await p.eval(PIXELS(c.key, s.azDeg, s.trueAltDeg));
    const err = Math.hypot(got.drawn[0] - got.want[0], got.drawn[1] - got.want[1]);
    const lift = Math.hypot(trueAt.want[0] - got.want[0], trueAt.want[1] - got.want[1]);
    const on = got.drawn[0] >= 0 && got.drawn[0] <= got.w && got.drawn[1] >= 0 && got.drawn[1] <= got.h;
    worst = Math.max(worst, err);
    console.log(`${err <= LIMIT_PX ? 'PASS' : 'FAIL'}  ${c.name}, ${new Date(tMs).toISOString().slice(0, 19)}Z (${c.note}): az ${r(s.azDeg, 3)}°, apparent alt ${r(s.apparentAltDeg, 3)}° (true ${r(s.trueAltDeg, 3)}°); drawn at (${r(got.drawn[0])}, ${r(got.drawn[1])}) px, the numbers' pixel (${r(got.want[0])}, ${r(got.want[1])}): ${r(err, 3)} px off; refraction moves it ${r(lift)} px${on ? '' : '; off the canvas'}`);
    if (shots) await p.shot(join(shots, `ground-check-${c.key}-${new Date(tMs).toISOString().slice(11, 16).replace(':', '')}.png`));
  }
});
console.log(`\nworst ${worst.toFixed(3)} px (within ${LIMIT_PX} px: ${worst <= LIMIT_PX ? 'yes' : 'no'})`);
if (worst > LIMIT_PX) process.exitCode = 1;
