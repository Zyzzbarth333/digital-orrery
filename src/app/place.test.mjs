// src/app/place.test.mjs: the place kept on this device (place.ts): a
// ?ground= link's place read from its text, and the kept place read back,
// or Greenwich when there is none or storage refuses.
//
// It is TypeScript, so Vite's module runner loads it.
//
//   node src/app/place.test.mjs

import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const root = fileURLToPath(new URL('../..', import.meta.url));
const load = async (id) => (await runnerImport(id, { root, configFile: false, logLevel: 'error' })).module;
const { parseGroundParam, loadPlace, savePlace, GREENWICH } = await load('/src/app/place.ts');

let passed = 0, failed = 0;
function check(name, fn) {
  let ok;
  try { ok = fn(); } catch (err) { ok = false; console.log(`        threw ${err}`); }
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (ok) passed++; else failed++;
}
const same = (p, q) => !!p && !!q && p.lat === q.lat && p.lon === q.lon && p.heightM === q.heightM;
// The browser's storage, as this test sets it (Node has none of its own).
const setStorage = (s) => Object.defineProperty(globalThis, 'localStorage', { value: s, configurable: true, writable: true });

check('?ground=-27.47,153.03 is Brisbane, at the ellipsoid', () => same(parseGroundParam('-27.47,153.03'), { lat: -27.47, lon: 153.03, heightM: 0 }));
check('?ground=51.48,-0.0005,46 carries its height in metres', () => same(parseGroundParam('51.48,-0.0005,46'), { lat: 51.48, lon: -0.0005, heightM: 46 }));
check('a latitude beyond 90 is no place', () => parseGroundParam('95,0') === null);
check('text, one number or nothing is no place', () => ['abc', '12', '', null].every((q) => parseGroundParam(q) === null));
check('an empty field is no place, not 0', () => [',153', '-27.47,', '-27.47,153,'].every((q) => parseGroundParam(q) === null));

setStorage({ getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } });
check('loadPlace falls back to Greenwich when storage throws', () => same(loadPlace(), GREENWICH) && same(GREENWICH, { lat: 51.4769, lon: -0.0005, heightM: 46 }));
check('savePlace keeps quiet when storage throws', () => { savePlace({ lat: 1, lon: 2, heightM: 3 }); return true; });

const kept = new Map();
setStorage({ getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)) });
check('a saved place reads back, under orrery.passes.place', () => {
  savePlace({ lat: -27.4698, lon: 153.0251, heightM: 30 });
  return same(loadPlace(), { lat: -27.4698, lon: 153.0251, heightM: 30 }) && kept.has('orrery.passes.place');
});
check('a kept place out of range reads as Greenwich', () => {
  kept.set('orrery.passes.place', JSON.stringify({ lat: 120, lon: 0, heightM: 0 }));
  return same(loadPlace(), GREENWICH);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
