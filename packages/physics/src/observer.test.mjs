// packages/physics/src/observer.test.mjs
//
// The observer on the ground (observer.js): refraction, airmass, the
// topocentric direction of a body, and its rise, transit and set, against
// astronomy-engine and Kasten and Young's formula.
//
//   node packages/physics/src/observer.test.mjs
//
// References:
// - astronomy-engine 2.1.19: Refraction('normal'), Equator, Horizon,
//   SearchRiseSet, SearchHourAngle and SearchAltitude. Its directions are
//   taken of date, with aberration off (observer.js leaves it out: the
//   readouts are "geometric + refraction").
// - F. Kasten and A. T. Young, Applied Optics 28(22), 4735 (1989): the
//   airmass formula, evaluated here to four places.
// - Sirius (HIP 32349) and Canopus (HIP 30438): their RA and Dec from the
//   sky catalogue, public/sky/stars-info.bin (Hipparcos, ICRS at J1991.25),
//   as src/scene/skyCatalogue.ts decodes it, copied below.

import './deNode.js';
import * as Astronomy from 'astronomy-engine';
import { helioStateEqj } from './ephemeris.js';
import { siteOf, lookAngles } from './site.js';
import { earthFixedAxes } from './orientation.js';
import { matVec } from './vec.js';
import { refractionDeg, apparentAltDeg, trueAltDeg, airmass, extinctionMag, topocentric, riseTransitSet, tonight } from './observer.js';

let failed = 0;
function check(ok, what) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${what}`);
  if (!ok) failed++;
}
const DEG = Math.PI / 180;
const wrap180 = (d) => ((d % 360) + 540) % 360 - 180;
const iso = (ms) => new Date(ms).toISOString().slice(11, 19);

// The sky catalogue's directions (stars-info.bin, Float32 degrees).
const SIRIUS = { ra: 101.28854370117188, dec: -16.71314239501953 };
const CANOPUS = { ra: 95.98787689208984, dec: -52.695716857910156 };
// A star as observer.js takes it: its unit direction, 1e12 km out.
const starAt = ({ ra, dec }) => {
  const r = [Math.cos(dec * DEG) * Math.cos(ra * DEG), Math.cos(dec * DEG) * Math.sin(ra * DEG), Math.sin(dec * DEG)].map((x) => x * 1e12);
  return () => r;
};
// A body's geocentric position (EQJ, km) from the app's ephemeris (DE442).
const geo = (key) => (t) => {
  const d = new Date(t), e = helioStateEqj('earth', d).r;
  if (key === 'sun') return [-e[0], -e[1], -e[2]];
  const b = helioStateEqj(key, d).r;
  return [b[0] - e[0], b[1] - e[1], b[2] - e[2]];
};
const BODY = {
  sun: Astronomy.Body.Sun, moon: Astronomy.Body.Moon, mercury: Astronomy.Body.Mercury, venus: Astronomy.Body.Venus,
  mars: Astronomy.Body.Mars, jupiter: Astronomy.Body.Jupiter, saturn: Astronomy.Body.Saturn,
  uranus: Astronomy.Body.Uranus, neptune: Astronomy.Body.Neptune,
};
// astronomy-engine sees a defined star at its distance from the Sun, so
// give it one too far for the Earth's orbit to shift it (the app's star sits
// 1e12 km from the Earth's centre in the catalogue's direction).
Astronomy.DefineStar(Astronomy.Body.Star1, SIRIUS.ra / 15, SIRIUS.dec, 1e6);

const SITES = [
  { name: 'Brisbane', lat: -27.4698, lon: 153.0251, heightM: 30, zone: 10 },
  { name: 'Greenwich', lat: 51.4769, lon: -0.0005, heightM: 46, zone: 0 },
];
for (const s of SITES) {
  s.site = siteOf(s.lat, s.lon, s.heightM / 1000);
  s.obs = new Astronomy.Observer(s.lat, s.lon, s.heightM);
}

// ----- Refraction -----
console.log('Refraction (Saemundsson) against astronomy-engine\'s Refraction(\'normal\', h)');
{
  const HS = [-90, -30, -5, -1, -0.5, 0, 1, 5, 10, 20, 45, 70, 90];
  let worst = 0;
  for (const h of HS) worst = Math.max(worst, Math.abs(refractionDeg(h) - Astronomy.Refraction('normal', h)));
  check(worst <= 1e-12, `the same at ${HS.length} altitudes from -90° to 90°, the taper below -1° included (worst ${worst.toExponential(1)}°)`);
  const SEEN = [[-1, 0.646581], [0, 0.483032], [10, 0.090128], [45, 0.016878], [90, -0.000032]];
  const off = SEEN.filter(([h, r]) => Math.abs(refractionDeg(h) - r) > 5e-7);
  check(off.length === 0, `-1°, 0°, 10°, 45° and 90° give ${SEEN.map(([, r]) => r.toFixed(6)).join(', ')}° (${SEEN.map(([h]) => refractionDeg(h).toFixed(6)).join(', ')})`);
  check(refractionDeg(-91) === 0 && refractionDeg(91) === 0, 'outside -90° to 90°: 0, as astronomy-engine gives');
}

console.log('The inverse: true altitude from apparent');
{
  let worst = 0, at = 0;
  for (let k = -3000; k <= 9000; k++) {
    const h = k / 100, e = Math.abs(trueAltDeg(apparentAltDeg(h)) - h);
    if (e > worst) { worst = e; at = h; }
  }
  check(worst <= 1e-9, `trueAltDeg(apparentAltDeg(h)) returns h within 1e-9°, h from -30° to 90° every 0.01° (worst ${worst.toExponential(1)}° at ${at}°)`);
  check(Math.abs(apparentAltDeg(10) - 10 - refractionDeg(10)) < 1e-15, 'apparentAltDeg(h) is h + refractionDeg(h)');
}

// ----- Airmass -----
console.log('Airmass (Kasten and Young 1989)');
{
  const TABLE = [[90, 0.9997], [30, 1.9943], [10, 5.5860], [0, 37.9196]];
  const off = TABLE.filter(([h, x]) => !(Math.abs(airmass(h) - x) < 1e-4));
  check(off.length === 0, `${TABLE.map(([h, x]) => `${h}°: ${x}`).join(', ')} to 1e-4 (${TABLE.map(([h]) => airmass(h).toFixed(5)).join(', ')})`);
  check(airmass(-1.01) === Infinity && Number.isFinite(airmass(-1)), 'Infinity below -1°, finite at -1°');
}

// ----- Extinction -----
console.log('Extinction: k = 0.2 mag per airmass (V) times the airmass');
{
  const SEEN = [[90, 0.2 * 0.9997], [0, 0.2 * 37.9196]];
  const off = SEEN.filter(([a, m]) => !(Math.abs(extinctionMag(a) - m) <= 1e-3));
  check(off.length === 0, `90° and 0° give ${SEEN.map(([, m]) => m.toFixed(4)).join(' and ')} mag to 1e-3 (${SEEN.map(([a]) => extinctionMag(a).toFixed(4)).join(', ')})`);
  check(Math.abs(extinctionMag(30, 0.3) - 0.3 * airmass(30)) < 1e-12 && extinctionMag(-1.01) === Infinity, 'another k scales it; Infinity below -1°');
}

// ----- Topocentric directions -----
const T = Date.UTC(2026, 10, 10, 11);
console.log('The Earth the numbers turn with is the drawn one');
{
  // The same instants before the leap seconds, before and in the Earth
  // orientation table, and after it.
  const r = [3e5, -2e5, 1e5], site = SITES[0].site, at = [Date.UTC(1969, 6, 20, 20, 17), Date.UTC(1999, 11, 31), T, Date.UTC(2130, 0, 1)];
  const off = at.filter((t) => {
    const a = topocentric(site, t, r), b = lookAngles(site, matVec(earthFixedAxes(t).M, r));
    return a.azDeg !== b.azDeg || a.trueAltDeg !== b.elDeg || a.rangeKm !== b.rangeKm;
  });
  check(off.length === 0, `topocentric's azimuth, altitude and range are orientation.js earthFixedAxes's to the bit, 1969 to 2130${off.length ? ` (not at ${off.map((t) => new Date(t).toISOString()).join(', ')})` : ''}`);
}
const DIRECTIONS = [
  ...Object.keys(BODY).map((key) => ({ key, name: key, posAt: geo(key), ae: BODY[key] })),
  { key: 'sirius', name: 'Sirius', posAt: starAt(SIRIUS), ae: Astronomy.Body.Star1 },
];
const LIMIT = { moon: 0.005, sirius: 0.01 };
for (const s of SITES) {
  console.log(`Topocentric azimuth and apparent altitude from ${s.name}, 10 Nov 2026 11:00 UTC, against astronomy-engine's Horizon (normal refraction)`);
  for (const b of DIRECTIONS) {
    const ours = topocentric(s.site, T, b.posAt(T));
    const eq = Astronomy.Equator(b.ae, new Date(T), s.obs, true, false);
    const theirs = Astronomy.Horizon(new Date(T), s.obs, eq.ra, eq.dec, 'normal');
    const dAz = Math.abs(wrap180(ours.azDeg - theirs.azimuth)), dAlt = Math.abs(ours.apparentAltDeg - theirs.altitude);
    const limit = LIMIT[b.key] ?? 0.02;
    check(dAz <= limit && dAlt <= limit, `${b.name}: az ${ours.azDeg.toFixed(3)}°, alt ${ours.apparentAltDeg.toFixed(3)}° (true ${ours.trueAltDeg.toFixed(3)}°); off by ${(dAz * 3600).toFixed(1)}" in azimuth and ${(dAlt * 3600).toFixed(1)}" in altitude (within ${limit}°)`);
  }
}

// ----- Rise, transit and set -----
const SUN_KM = 695700, MOON_KM = 1738.1;   // astronomy-engine's radii for its rise and set
const semi = (key, t) => {
  const r = geo(key)(t);
  return Math.asin((key === 'sun' ? SUN_KM : MOON_KM) / Math.hypot(r[0], r[1], r[2])) / DEG;
};
for (const s of SITES) {
  const day = Date.UTC(2026, 10, 10) - s.zone * 3600e3;
  console.log(`Rise, transit and set from ${s.name} over 10 Nov 2026 (its local day), against astronomy-engine's SearchRiseSet and SearchHourAngle`);
  for (const key of ['sun', 'moon']) {
    const sd = semi(key, day + 12 * 3600e3);
    const ours = riseTransitSet(s.site, day, geo(key), sd);
    const rise = Astronomy.SearchRiseSet(BODY[key], s.obs, +1, new Date(day), 1);
    const set = Astronomy.SearchRiseSet(BODY[key], s.obs, -1, new Date(day), 1);
    const tr = Astronomy.SearchHourAngle(BODY[key], s.obs, 0, new Date(day));
    const within = (a, b) => (a === null || b === null ? a === b : Math.abs(a - b) <= 60e3);
    const dt = (a, b) => (a === null || b === null ? `${a === null ? 'none' : iso(a)} against ${b === null ? 'none' : iso(b)}` : `${iso(a)}, ${((a - b) / 1000).toFixed(1)} s`);
    const theirRise = rise && rise.date.getTime(), theirSet = set && set.date.getTime();
    const theirTransit = tr.time.date.getTime() < day + 86400e3 ? tr.time.date.getTime() : null;
    check(within(ours.rise, theirRise) && within(ours.set, theirSet), `${key}: rise ${dt(ours.rise, theirRise)}; set ${dt(ours.set, theirSet)} (within 60 s; semi-diameter ${sd.toFixed(4)}°)`);
    const dAlt = Math.abs(apparentAltDeg(ours.maxAltDeg) - tr.hor.altitude);
    check(within(ours.transit, theirTransit) && dAlt <= 0.02 && ours.always === null, `${key}: transit ${dt(ours.transit, theirTransit)}, ${ours.maxAltDeg.toFixed(3)}° high (${apparentAltDeg(ours.maxAltDeg).toFixed(3)}° refracted, astronomy-engine's ${tr.hor.altitude.toFixed(3)}°)`);
  }
}

console.log('Never setting, never rising: Canopus (Dec -52.7°)');
{
  const day = Date.UTC(2026, 10, 10), posAt = starAt(CANOPUS);
  const south = riseTransitSet(siteOf(-70, 0, 0), day, posAt), north = riseTransitSet(siteOf(60, 0, 0), day, posAt);
  check(south.always === 'up' && south.rise === null && south.set === null && south.transit !== null, `at 70° S: always up, no rise or set, transit ${iso(south.transit)} at ${south.maxAltDeg.toFixed(2)}° (90° - 70° + 52.7°)`);
  check(north.always === 'down' && north.rise === null && north.set === null, `at 60° N: always down, no rise or set, highest ${north.maxAltDeg.toFixed(2)}° (90° - 60° - 52.7°)`);
}

// ----- Tonight -----
// Brisbane's night of 10-11 Nov 2026, astronomical dusk to dawn (the Sun's
// centre at -18°, astronomy-engine's SearchAltitude), against the true
// altitudes sampled every minute.
console.log('Tonight from Brisbane, astronomical dusk to dawn, against the altitudes every minute');
{
  const s = SITES[0], day = Date.UTC(2026, 10, 10) - 10 * 3600e3;
  const dusk = Astronomy.SearchAltitude(Astronomy.Body.Sun, s.obs, -1, new Date(day), 1, -18).date.getTime();
  const dawn = Astronomy.SearchAltitude(Astronomy.Body.Sun, s.obs, +1, new Date(dusk), 1, -18).date.getTime();
  const items = [
    ...['moon', 'mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune'].map((key) => ({ key, name: key, posAt: geo(key), semiDiameterDeg: key === 'moon' ? semi('moon', dusk) : 0 })),
    { key: 'sirius', name: 'Sirius', posAt: starAt(SIRIUS), mag: -1.46 },
    { key: 'canopus', name: 'Canopus', posAt: starAt(CANOPUS), mag: -0.74 },
  ];
  const list = tonight(s.site, [dusk, dawn], items);
  const off = [];
  let named = 0;
  for (const it of items) {
    const h0 = -0.5667 - (it.semiDiameterDeg ?? 0);
    let best = -90, bestAt = dusk, prev = null, rise = null, set = null;
    for (let t = dusk; t < dawn + 60e3; t += 60e3) {
      const tt = Math.min(t, dawn), a = topocentric(s.site, tt, it.posAt(tt)).trueAltDeg;
      if (a > best) { best = a; bestAt = tt; }
      if (prev !== null && rise === null && prev < h0 && a >= h0) rise = tt;
      if (prev !== null && set === null && prev >= h0 && a < h0) set = tt;
      prev = a;
    }
    const row = list.find((r) => r.key === it.key);
    if (best < 9.9 && row) off.push(`${it.name} listed, highest ${best.toFixed(2)}°`);
    if (best > 10.1 && !row) off.push(`${it.name} left out, highest ${best.toFixed(2)}°`);
    if (!row) continue;
    named++;
    const near = (a, b) => (a === null || b === null ? a === b : Math.abs(a - b) <= 60e3);
    if (Math.abs(row.maxAltDeg - best) > 0.02 || Math.abs(row.maxAtMs - bestAt) > 15 * 60e3) off.push(`${it.name} highest ${row.maxAltDeg.toFixed(2)}° at ${iso(row.maxAtMs)}, sampled ${best.toFixed(2)}° at ${iso(bestAt)}`);
    if (!near(row.riseMs, rise) || !near(row.setMs, set)) off.push(`${it.name} rise ${row.riseMs && iso(row.riseMs)} set ${row.setMs && iso(row.setMs)}, sampled ${rise && iso(rise)} and ${set && iso(set)}`);
  }
  const sorted = list.every((r, i) => i === 0 || list[i - 1].maxAtMs <= r.maxAtMs);
  const mag = list.find((r) => r.key === 'sirius')?.mag === -1.46 && list.every((r) => r.key === 'sirius' || r.key === 'canopus' || !('mag' in r));
  check(off.length === 0 && sorted && mag && named === list.length, `${list.length} of ${items.length} up 10° or more between ${iso(dusk)} and ${iso(dawn)} UTC (${list.map((r) => `${r.name} ${r.maxAltDeg.toFixed(1)}°`).join(', ')}), in order of their highest, magnitudes carried through; rise and set within 60 s, highest within 0.02°${off.length ? `: ${off.join('; ')}` : ''}`);
}

console.log(`\n${failed ? `${failed} FAILED` : 'all passed'}`);
process.exit(failed ? 1 : 0);
