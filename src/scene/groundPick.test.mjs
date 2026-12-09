// src/scene/groundPick.test.mjs: choosing on the ground (OrreryScene's
// ground guards, aimGroundAt, a star's pick and flyThere), on a scene made
// without its constructor (no WebGL): the fields these paths read, and the
// layers as stand-ins that give each target a place.
//
// - each kind (a body, a satellite, a spacecraft, a small body, an
//   irregular moon, a landing site, a craft) turns the view to its apparent
//   azimuth and altitude and opens its plate, with no flight; FLY THERE
//   then leaves the ground and flies to it by that kind's own flight;
// - a debris cloud keeps the view, has no place in the sky, and FLY THERE;
// - a star clicked over a choice lies over it: the readouts are the star's
//   and there is no FLY THERE, and a click on empty sky gives the choice's
//   place and FLY THERE back (docs/frontend/camera.md#on-the-ground);
// - a choice made while a star's plate is open closes it.
//
// It is TypeScript, so Vite's module runner loads it. OrreryScene reads the
// page's query as it loads, so the test gives it an empty one.
//
//   node src/scene/groundPick.test.mjs

import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';
import { siteOf } from '@digital-orrery/physics/site.js';

globalThis.location ??= { search: '' };
const root = fileURLToPath(new URL('../..', import.meta.url));
const load = async (id) => (await runnerImport(id, { root, configFile: false, logLevel: 'error' })).module;
const { OrreryScene } = await load('/src/scene/OrreryScene.ts');
const { skyOf, starGeo } = await load('/src/scene/groundAim.ts');

let passed = 0, failed = 0;
function check(name, fn) {
  let ok;
  try { ok = fn(); } catch (err) { ok = false; console.log(`        threw ${err}`); }
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (ok) passed++; else failed++;
}

// Brisbane at 11:00 UTC on 10 Nov 2026, the Earth somewhere on its orbit
// (heliocentric ecliptic km), and each target's place from the Earth's
// centre (km): each is somewhere in the sky, up or down.
const T = Date.UTC(2026, 10, 10, 11);
const SITE = siteOf(-27.4698, 153.0251, 0.0017);
const EARTH = [9.6e7, 1.1e8, 2.1e3];
const ISS = 25544;
const GEO = {
  jupiter: [-3.1e8, 6.2e8, 4.4e6], iss: [-4.6e3, 2.1e3, -4.4e3], juno: [-3.0e8, 6.3e8, 4.0e6],
  eros: [8.1e7, -2.2e7, 1.4e7], himalia: [-3.2e8, 6.1e8, 3.9e6], luna9: [2.7e5, 2.6e5, -3.0e4], craft: [1.2e4, -3.0e4, 2.1e4],
};
const STAR_RENDER = [0.6, 0.48, -0.64];                 // a star's direction, render axes (unit)
const STAR = starGeo([STAR_RENDER[0], -STAR_RENDER[2], STAR_RENDER[1]]);
const helio = (g) => [EARTH[0] + g[0], EARTH[1] + g[1], EARTH[2] + g[2]];
const near = (a, b) => !!a && !!b && ['azDeg', 'trueAltDeg', 'apparentAltDeg'].every((k) => Math.abs(a[k] - b[k]) < 1e-9);
const skyAt = (g) => skyOf(SITE, T, g);

// A scene standing on the ground, with nothing chosen: what it did is in calls.
function grounded() {
  const calls = [];
  const said = (kind) => (id) => calls.push([kind, id]);
  const s = Object.create(OrreryScene.prototype);
  Object.assign(s, {
    groundPhase: 'on', fade: 0, fadeGoal: 0, target: null, probeTicket: 0, groundFocus: null, groundGoal: null, focus: 'earth',
    groundView: { eyeSite: SITE, aimAt: (az, alt) => calls.push(['aim', az, alt]) },
    clock: { snapshot: { timeMs: T } },
    states: { earth: { r: EARTH }, jupiter: { r: helio(GEO.jupiter) } },
    rig: { flying: false, destination: { id: 'ground' }, interrupt() {}, flyTo: (a) => calls.push(['flyTo', a.id]) },
    satellites: {
      sat: () => ({}), positionKm: (_id, _t, e) => [e[0] + GEO.iss[0], e[1] + GEO.iss[1], e[2] + GEO.iss[2]],
      setFocus() {}, setCloud: said('cloud'), cloudView: () => ({ aKm: 7000 }),
    },
    spacecraft: { probe: () => ({}), positionKm: () => helio(GEO.juno), setFocus() {} },
    smallBodies: { body: () => ({}), positionKm: () => helio(GEO.eros), setFocus() {}, radiusKm: () => 8 },
    irregulars: { has: () => true, positionKm: () => helio(GEO.himalia), setFocus() {}, radiusKm: () => 85 },
    sites: { setFocus() {}, positionKm: () => helio(GEO.luna9) },
    sky: { dir: (_i, out) => out.set(...STAR_RENDER) },
    lastCrafts: [{ id: 7, rEcl: helio(GEO.craft) }], craftSource: () => [],
    onFlight() {}, onFocusChange: said('focus'), onStarPick: said('star'), onSatPick: said('sat'), onSatCloudPick: said('cloudPick'),
    onProbePick: said('probe'), onSmallPick: said('small'),
  });
  return { s, calls };
}
// Its own flight, by name, stood in for: what FLY THERE called.
const spy = (s, name) => { const got = []; s[name] = (...a) => got.push(a); return got; };

console.log('Each kind chosen on the ground: the view turns to it, its plate opens, FLY THERE flies to it');
const KINDS = [
  { kind: 'a body (Jupiter)', choose: (s) => s.focusOn('jupiter'), geo: GEO.jupiter, pick: ['focus', 'jupiter'], fly: 'flyToBody', args: ['jupiter'] },
  { kind: 'a satellite (the ISS)', choose: (s) => s.focusOnSatellite(ISS), geo: GEO.iss, pick: ['sat', ISS], fly: 'focusOnSatellite', args: [ISS] },
  { kind: 'a spacecraft (Juno)', choose: (s) => s.focusOnProbe('juno'), geo: GEO.juno, pick: ['probe', 'juno'], fly: 'focusOnProbe', args: ['juno'] },
  { kind: 'a small body (Eros)', choose: (s) => s.focusOnSmall('433'), geo: GEO.eros, pick: ['small', '433'], fly: 'focusOnSmall', args: ['433'] },
  { kind: 'an irregular moon (Himalia)', choose: (s) => s.focusOnSmall('irr:himalia'), geo: GEO.himalia, pick: ['small', 'irr:himalia'], fly: 'focusOnSmall', args: ['irr:himalia'] },
  { kind: 'a landing site (Luna 9)', choose: (s) => s.focusOnSite('luna9'), geo: GEO.luna9, pick: ['small', 'site:luna9'], fly: 'focusOnSite', args: ['luna9'] },
  { kind: 'a craft', choose: (s) => s.focusOnCraft(7), geo: GEO.craft, pick: null, fly: 'focusOnCraft', args: [7] },
];
for (const k of KINDS) {
  check(`${k.kind}: no flight, the view turned to its apparent altitude, its plate open, its place in the readouts; FLY THERE leaves and flies to it`, () => {
    const { s, calls } = grounded();
    k.choose(s);
    const sky = skyAt(k.geo), aim = calls.find((c) => c[0] === 'aim');
    const chosen = !calls.some((c) => c[0] === 'flyTo') && !!aim && Math.abs(aim[1] - sky.azDeg) < 1e-9 && Math.abs(aim[2] - sky.apparentAltDeg) < 1e-9
      && (k.pick === null || calls.some((c) => c[0] === k.pick[0] && c[1] === k.pick[1])) && near(s.groundTargetSky(), sky) && s.groundCanFly;
    const flown = spy(s, k.fly);
    s.flyThere();
    return chosen && s.groundPhase === 'out' && flown.length === 1 && flown[0].every((a, i) => a === k.args[i]);
  });
}
check('a debris cloud: the view stays, no place in the sky, its plate open, FLY THERE flies to the cloud', () => {
  const { s, calls } = grounded();
  s.focusOnSatCloud('iridium-33');
  const kept = !calls.some((c) => c[0] === 'aim' || c[0] === 'flyTo') && s.groundTargetSky() === null && s.groundCanFly
    && calls.some((c) => c[0] === 'cloudPick' && c[1] === 'iridium-33');
  const flown = spy(s, 'focusOnSatCloud');
  s.flyThere();
  return kept && s.groundPhase === 'out' && flown.length === 1 && flown[0][0] === 'iridium-33';
});

console.log('A star clicked over a choice, then empty sky');
{
  const { s, calls } = grounded();
  s.focusOnSatellite(ISS);
  const turns = calls.filter((c) => c[0] === 'aim').length;
  s.pickStar(3);
  check('the ISS, then a star clicked: the readouts are the star\'s, there is no FLY THERE, and the view stays where it was', () =>
    near(s.groundTargetSky(), skyAt(STAR)) && !s.groundCanFly && calls.filter((c) => c[0] === 'aim').length === turns && calls.some((c) => c[0] === 'star' && c[1] === 3));
  s.pickStar(null);
  check('then empty sky: the ISS\'s place in the sky, not the star\'s, and its FLY THERE, which flies to the ISS', () => {
    const back = near(s.groundTargetSky(), skyAt(GEO.iss)) && s.groundCanFly;
    const flown = spy(s, 'focusOnSatellite');
    s.flyThere();
    return back && flown.length === 1 && flown[0][0] === ISS;
  });
}
{
  const { s } = grounded();
  s.focusOn('jupiter');
  s.pickStar(3);
  s.pickStar(null);
  check('the same over Jupiter: after a star and empty sky, Jupiter\'s place and FLY THERE are back', () => near(s.groundTargetSky(), skyAt(GEO.jupiter)) && s.groundCanFly);
}
{
  const { s } = grounded();
  s.pickStar(3);
  s.pickStar(null);
  check('a star with nothing chosen before it, then empty sky: no place and no FLY THERE', () => s.groundTargetSky() === null && !s.groundCanFly);
}
{
  const { s, calls } = grounded();
  s.focusOnSatellite(ISS);
  s.turnToStar(3);
  const star = skyAt(STAR), aim = calls.filter((c) => c[0] === 'aim').at(-1);
  check('a star from FIND or the list over the ISS: the view turns to the star, and the readouts are the star\'s', () =>
    Math.abs(aim[1] - star.azDeg) < 1e-9 && Math.abs(aim[2] - star.apparentAltDeg) < 1e-9 && near(s.groundTargetSky(), star) && !s.groundCanFly);
  calls.length = 0;
  s.focusOnSatellite(ISS);
  check('the ISS chosen again: the star\'s plate is closed, and the readouts and FLY THERE are the ISS\'s', () =>
    calls.some((c) => c[0] === 'star' && c[1] === null) && near(s.groundTargetSky(), skyAt(GEO.iss)) && s.groundCanFly);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
