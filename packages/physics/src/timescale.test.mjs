// packages/physics/src/timescale.test.mjs
//
// The time scales at their edges: TT - UTC where the leap-second table
// starts and across a leap second (timescale.js ttMinusUtc, as NAIF's
// naif0012.tls lists TAI - UTC [1] and the IERS announced the last second
// [2]), the TT clock the kernel counts in and back again (ephemeris.js
// ttSeconds, utcMsAtTt), and UT1 - UTC across the same second and at the
// Earth orientation table's ends (eop.js eopAt). golden.mjs's dates hold no
// leap second, so nothing else pins these.
//
//   node packages/physics/src/timescale.test.mjs
//
// [1] NAIF, "naif0012.tls," generic leap seconds kernel, NASA JPL, 14 Jul.
//     2016. [Online]. Available: https://naif.jpl.nasa.gov/pub/naif/generic_kernels/lsk/naif0012.tls
// [2] IERS Earth Orientation Center, "Bulletin C 52," Observatoire de
//     Paris, 6 Jul. 2016: a positive leap second at the end of 31 Dec. 2016.

import './deNode.js';
import { ttMinusUtc } from './timescale.js';
import { ttSeconds, utcMsAtTt } from './ephemeris.js';
import { eopAt } from './eop.js';

let failed = 0;
function check(ok, what) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${what}`);
  if (!ok) failed++;
}
const at = (iso) => Date.parse(iso);

console.log('TT - UTC from the leap-second table');
// TAI - UTC was 10 s from 1 January 1972, 36 s from 1 July 2015 and 37 s
// from 1 January 2017 [1]; TT - TAI is 32.184 s.
check(ttMinusUtc(at('1972-01-01T00:00:00Z')) === 42.184, 'from 1 January 1972: 42.184 s');
check(ttMinusUtc(at('1971-12-31T23:59:59.999Z')) === null, 'before 1972: none (the caller falls back to a model)');
check(ttMinusUtc(at('2016-12-31T23:59:59.999Z')) === 68.184, 'the last instant of 2016: 68.184 s');
check(ttMinusUtc(at('2017-01-01T00:00:00Z')) === 69.184, 'from 1 January 2017: 69.184 s');

console.log('TT seconds across the leap second at the end of 2016');
// 23:59:59 to 00:00:00 is two TT seconds: 23:59:60 lies between them.
const t59 = ttSeconds(at('2016-12-31T23:59:59Z')), t00 = ttSeconds(at('2017-01-01T00:00:00Z'));
check(t00 - t59 === 2, `23:59:59 to 00:00:00 UTC: ${t00 - t59} s of TT`);
// UTC to TT and back, either side of it.
const sides = ['2016-12-31T23:59:58Z', '2016-12-31T23:59:59Z', '2016-12-31T23:59:59.5Z', '2016-12-31T23:59:59.999Z',
  '2017-01-01T00:00:00Z', '2017-01-01T00:00:00.5Z', '2017-01-01T00:00:01Z'];
check(sides.every((s) => utcMsAtTt(ttSeconds(at(s))) === at(s)), `UTC to TT and back: the same instant, ${sides.length} of them about the second`);
// Inside the leap second, which a JavaScript UTC instant cannot name,
// utcMsAtTt gives the second's end, so the clock shows 00:00:00 for it.
const inside = [0.001, 0.5, 0.999].map((f) => utcMsAtTt(t59 + 1 + f));
check(inside.every((ms) => ms === at('2017-01-01T00:00:00Z')), '23:59:60.001, .5 and .999: 00:00:00 UTC');
// From the second's first instant, 23:59:60.000, too: 00:00:00 is where
// ttSeconds puts the TT at its end (t59 + 2), so UTC never steps back, and
// TT to UTC and back lands on that end. (It gave 23:59:59.000 there.)
const iso = (ms) => new Date(ms).toISOString();
for (const [name, tt, want] of [['23:59:59.999, just before', ttSeconds(at('2016-12-31T23:59:59.999Z')), '2016-12-31T23:59:59.999Z'],
  ['23:59:60.000', t59 + 1, '2017-01-01T00:00:00Z'], ['23:59:60.5', t59 + 1.5, '2017-01-01T00:00:00Z'],
  ['00:00:00 on 1 January 2017', t00, '2017-01-01T00:00:00Z']]) {
  const ms = utcMsAtTt(tt);
  check(ms === at(want), `TT at ${name}: ${iso(ms)} UTC`);
}

console.log('UT1 - UTC (eop.js) across the same second and at the table\'s ends');
// UT1 runs on through the leap second, so UT1 - UTC goes up by one second
// there: the table holds UT1 - TAI between days.
const before = eopAt(at('2016-12-31T23:59:59Z')), after = eopAt(at('2017-01-01T00:00:00Z'));
const jump = after.dut1 - before.dut1;
check(Math.abs(jump - 1) < 1e-6, `UT1 - UTC goes from ${before.dut1.toFixed(4)} s to ${after.dut1.toFixed(4)} s: up ${jump.toFixed(6)} s`);
check(eopAt(at('1999-12-31T23:59:59Z')) === null && eopAt(at('2000-01-01T00:00:00Z')) !== null, 'the table starts on 1 January 2000');
check(eopAt(at('2126-11-03T00:00:00Z')) !== null && eopAt(at('2126-11-03T00:00:00.001Z')) === null, 'and ends on 3 November 2126');
// Its two segments meet on 9 February 2027, where the measured file gives
// way to NAIF's long-term one: the same day from either side.
const end0 = eopAt(at('2027-02-08T23:59:59.999Z')), join = eopAt(at('2027-02-09T00:00:00Z')), start1 = eopAt(at('2027-02-09T00:00:00.001Z'));
const gap = Math.max(...['dut1', 'xp', 'yp', 'ddpsi', 'ddeps'].map((k) => Math.max(Math.abs(join[k] - end0[k]), Math.abs(start1[k] - join[k]))));
check(gap < 1e-7, `the segments meet within ${gap.toExponential(1)} s and arcsec`);

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
