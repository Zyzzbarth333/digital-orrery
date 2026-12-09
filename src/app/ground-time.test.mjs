// src/app/ground-time.test.mjs: the ground view's times (ground-time.ts):
// a time in this device's zone and in UTC, the twilight stage of the Sun's
// altitude, and the night about a time, found from the Sun's altitude.
//
// It is TypeScript, so Vite's module runner loads it.
//
//   node src/app/ground-time.test.mjs

import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const root = fileURLToPath(new URL('../..', import.meta.url));
const load = async (id) => (await runnerImport(id, { root, configFile: false, logLevel: 'error' })).module;
const { fmtBoth, twilightStage, nightOf } = await load('/src/app/ground-time.ts');

let passed = 0, failed = 0;
function check(name, fn) {
  let ok;
  try { ok = fn(); } catch (err) { ok = false; console.log(`        threw ${err}`); }
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (ok) passed++; else failed++;
}
const pad = (n) => String(n).padStart(2, '0');
const HOUR = 3600e3;

console.log('A time in this device\'s zone and in UTC');
const T = Date.UTC(2026, 10, 10, 11);
check('10 Nov 2026 11:00 UTC reads 11:00 in UTC, with a zone named', () => {
  const t = fmtBoth(T);
  return t.utc === '11:00' && typeof t.zone === 'string' && t.zone.trim().length > 0;
});
check('and in this device\'s zone, the hour and minute its own clock gives', () => {
  const d = new Date(T);
  return fmtBoth(T).local === `${pad(d.getHours())}:${pad(d.getMinutes())}`;
});
check('minutes are kept, seconds dropped: 09:38:20 UTC reads 09:38', () => fmtBoth(Date.UTC(2026, 10, 10, 9, 38, 20)).utc === '09:38');

console.log('The twilight stage of the Sun\'s altitude (-18, -12, -6 and 0 deg)');
const STAGES = [[-20, 'Night'], [-15, 'Astronomical twilight'], [-9, 'Nautical twilight'], [-3, 'Civil twilight'], [10, 'Day']];
check(`${STAGES.map(([a, s]) => `${a}°: ${s}`).join('; ')}`, () => STAGES.every(([a, s]) => twilightStage(a) === s));
check('each stage starts at its altitude: -18° is astronomical twilight, 0° is day', () => twilightStage(-18) === 'Astronomical twilight' && twilightStage(0) === 'Day');

// A Sun whose altitude runs as a sine over a 24 h day, lowest at midnight:
// mean - amp cos(2 pi t / day), so -50 deg at midnight and 30 deg at noon
// for (40, -10). It rises through a level L acos((mean - L) / amp) / 2 pi
// of a day after midnight (05:13:51 for -18 deg), and sets as long before
// the next midnight.
console.log('The night about a time, from the Sun\'s altitude');
{
  const day = 24 * HOUR, mid = Date.UTC(2026, 10, 10);
  const sun = (amp, mean) => (t) => mean - amp * Math.cos((2 * Math.PI * (t - mid)) / day);
  const cross = (amp, mean, level) => (Math.acos((mean - level) / amp) / (2 * Math.PI)) * day;   // ms after midnight it rises through level
  const dawn = mid + cross(40, -10, -18), dusk = mid + day - cross(40, -10, -18);
  const near = (a, b) => Math.abs(a - b) <= 1e3;
  const iso = (t) => new Date(t).toISOString().slice(11, 19);
  const n1 = nightOf(sun(40, -10), mid + 12 * HOUR);
  check(`from noon, the coming night: dusk ${iso(dusk)} to dawn ${iso(dawn + day)} next day, to 1 s, at -18°`,
    () => !!n1 && n1.level === -18 && near(n1.from, dusk) && near(n1.to, dawn + day));
  const n2 = nightOf(sun(40, -10), mid + 2 * HOUR);
  check('from 02:00, the night it is in: the dusk before, the dawn after', () => !!n2 && near(n2.from, dusk - day) && near(n2.to, dawn));
  // Lowest -15 deg: no astronomical night, so nautical dusk to dawn.
  const n3 = nightOf(sun(30, 15), mid + 12 * HOUR);
  check('a Sun lowest at -15° has no astronomical night: nautical dusk to dawn (-12°)',
    () => !!n3 && n3.level === -12 && near(n3.from, mid + day - cross(30, 15, -12)) && near(n3.to, mid + day + cross(30, 15, -12)));
  // Lowest 5 deg: the Sun never sets.
  check('a Sun that never sets has no night', () => nightOf(sun(20, 25), mid + 12 * HOUR) === null);
  // Highest -20 deg: dark all day, the next 24 hours.
  const n5 = nightOf(sun(10, -30), mid + 12 * HOUR);
  check('a Sun that never rises above -18°: dark for the next 24 hours', () => !!n5 && n5.level === -18 && n5.from === mid + 12 * HOUR && n5.to === mid + 36 * HOUR);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
