// src/scene/renderScale.test.mjs: the adaptive render scale's rules
// (renderScale.ts, docs/performance.md#rendering), fed synthetic frame
// intervals at a device ratio of 2.
//
// - slow frames (median over 20 ms) step the ratio down 0.2 every second
//   half-second window, to no less than 1;
// - a descent that reaches the floor without shortening the frames by a
//   tenth is undone, and the scale holds for 30 s, then 60 s the next time;
// - fast frames (median under 17.5 ms) step it back up after 4 s of calm,
//   and a step up undone within 3 s doubles that wait;
// - a 1x screen, a fixed scale, and hidden-tab gaps never step it.
//
//   node src/scene/renderScale.test.mjs

import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const root = fileURLToPath(new URL('../..', import.meta.url));
const { RenderScale } = (await runnerImport('/src/scene/renderScale.ts', { root, configFile: false, logLevel: 'error' })).module;

let passed = 0, failed = 0;
function check(name, fn) {
  let ok;
  try { ok = fn(); } catch (err) { ok = false; console.log(`        threw ${err}`); }
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (ok) passed++; else failed++;
}

// Frames dt ms apart for ms of time, from the scale's clock t (it starts at
// 1 s: a window cannot open at 0); the ratios it returns, with their times.
function run(rs, clock, ms, dt) {
  const steps = [];
  for (const end = clock.t + ms; clock.t < end;) {
    clock.t += dt;
    const r = rs.frame(clock.t, dt);
    if (r !== null) steps.push([clock.t, r]);
  }
  return steps;
}
const ratios = (steps) => steps.map(([, r]) => r).join(' ');

check('slow frames step the ratio down by 0.2 at the second slow window', () => {
  const rs = new RenderScale(2), clock = { t: 1000 };
  const steps = run(rs, clock, 1100, 25);
  return ratios(steps) === '1.8' && steps[0][0] - 1000 >= 1000 && steps[0][0] - 1000 <= 1100 && rs.ratio === 1.8;
});
check('a descent that does not shorten the frames goes to the floor, is undone, and holds 30 s', () => {
  const rs = new RenderScale(2), clock = { t: 1000 };
  const down = run(rs, clock, 6100, 25);
  const held = run(rs, clock, 29000, 25);           // still slow, but held
  const after = run(rs, clock, 1500, 25);           // the hold is over: down again
  return ratios(down) === '1.8 1.6 1.4 1.2 1 2' && held.length === 0 && ratios(after) === '1.8';
});
check('the second undo holds twice as long, 60 s', () => {
  const rs = new RenderScale(2), clock = { t: 1000 };
  run(rs, clock, 6100, 25);                         // first undo: hold 30 s
  run(rs, clock, 31000, 25);                        // down again after the hold
  const second = run(rs, clock, 5000, 25);
  const held = run(rs, clock, 58000, 25);
  return ratios(second).endsWith(' 2') && held.length === 0 && ratios(run(rs, clock, 2400, 25)) === '1.8';
});
check('a descent that does shorten the frames stays down', () => {
  const rs = new RenderScale(2), clock = { t: 1000 };
  run(rs, clock, 1100, 25);                         // to 1.8
  const steady = run(rs, clock, 3000, 19);          // 19 ms: neither slow nor fast
  return steady.length === 0 && rs.ratio === 1.8;
});
check('fast frames step back up after 4 s of calm', () => {
  const rs = new RenderScale(2), clock = { t: 1000 };
  const [[tDown]] = run(rs, clock, 1100, 25);
  const up = run(rs, clock, 6000, 10);
  return ratios(up) === '2' && up[0][0] - tDown > 4000 && up[0][0] - tDown <= 4600;
});
check('a step up undone within 3 s doubles the wait for the next, to 8 s', () => {
  const rs = new RenderScale(2), clock = { t: 1000 };
  run(rs, clock, 1100, 25);                         // to 1.8
  const [[tUp]] = run(rs, clock, 4700, 10);         // back to 2 after 4 s
  const down = run(rs, clock, 1600, 25);            // slow again at once: to 1.8
  const tDown = down[0][0];
  const up = run(rs, clock, 9000, 10);
  return down[0][0] - tUp < 3000 && ratios(up) === '2' && up[0][0] - tDown > 8000 && up[0][0] - tDown <= 8600;
});
check('a 1x screen, and a fixed scale, never step', () => {
  const one = new RenderScale(1), fixed = new RenderScale(2, true), clock = { t: 1000 }, c2 = { t: 1000 };
  return run(one, clock, 10000, 30).length === 0 && run(fixed, c2, 10000, 30).length === 0 && fixed.ratio === 2 && fixed.min === 2;
});
check('gaps of a quarter second or more (a hidden tab) are not frames', () => {
  const rs = new RenderScale(2), clock = { t: 1000 };
  return run(rs, clock, 20000, 300).length === 0 && rs.ratio === 2;
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
