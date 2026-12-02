// src/app/find-rank.test.mjs: how FIND ranks its matches (find-rank.ts
// best, rank, fold) and how it holds a designation on one line
// (keepDesignation). Nothing else tests them, and keepDesignation's
// non-breaking spaces are easy to lose: an editor that turns one into a
// plain space leaves a rule that changes nothing.
//
// TypeScript, so Vite's module runner loads it.
//
//   node src/app/find-rank.test.mjs

import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const root = fileURLToPath(new URL('../..', import.meta.url));
const { best, rank, fold, keepDesignation, PER_GROUP } = (await runnerImport('/src/app/find-rank.ts', { root, configFile: false, logLevel: 'error' })).module;

let passed = 0, failed = 0;
function check(name, fn) {
  let ok;
  try { ok = fn(); } catch (err) { ok = false; console.log(`        threw ${err}`); }
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (ok) passed++; else failed++;
}
const NBSP = ' ';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const names = (t) => t.names;

console.log('best: the ranking');
const BODIES = [
  { key: 'demars', names: ['Demarsia'] },
  { key: 'odyssey', names: ['Mars Odyssey'] },
  { key: 'lemars', names: ['Le Mars'] },
  { key: 'mars', names: ['Mars'] },
  { key: 'marsb', names: [undefined, 'Mars bary'] },
];
check('an exact name first, then from its start, then from a word, then anywhere', () =>
  same(best(BODIES, 'mars', names, 10).map((t) => t.key), ['mars', 'odyssey', 'marsb', 'lemars', 'demars']));
check('equals keep the catalogue\'s order, and the list stops at PER_GROUP (3)', () =>
  PER_GROUP === 3 && same(best(BODIES, 'mars', names).map((t) => t.key), ['mars', 'odyssey', 'marsb']));
check('the best of each one\'s names counts', () =>
  same(best([{ key: 'a', names: ['Zeta', 'Mars'] }, { key: 'b', names: ['Marsh'] }], 'mars', names).map((t) => t.key), ['a', 'b']));
check('an item with no names, or none that match, is left out; an empty query finds nothing', () =>
  same(best([{ names: [] }, { names: ['Venus'] }], 'mars', names), [])
  && same(best(BODIES, '   ', names), []) && same(best([], 'mars', names), []));
check('case, accents and apostrophes do not count ("Chang\'e", "Hiʻiaka", "Pallène")', () =>
  fold("Chang'e 4") === 'change 4' && fold('Hiʻiaka') === 'hiiaka' && fold('Pallène') === 'pallene'
  && best([{ names: ['Chang’e 5'] }, { names: ['Hiʻiaka'] }], 'CHANGE', names).length === 1
  && best([{ names: ['Hiʻiaka'] }], "hi'iaka", names).length === 1);
check('rank: 0 exact, 1 from the start, 2 after a space, hyphen, bracket or slash, 3 inside, -1 none', () =>
  rank('Eros', 'eros') === 0 && rank('Eros 433', 'eros') === 1 && rank('433 Eros', 'eros') === 2
  && rank('Shoemaker-Levy', 'levy') === 2 && rank('(433) Eros', '433') === 2 && rank('C/2026 P4', '2026') === 2
  && rank('Heros', 'eros') === 3 && rank('Mars', 'eros') === -1);

console.log('keepDesignation: one line for a designation');
check('"2014 FE72" holds its space as a non-breaking one', () => {
  const s = keepDesignation('2014 FE72');
  return s === `2014${NBSP}FE72` && !s.includes(' ');
});
check('a comet\'s and a moon\'s too ("C/1955 N1", "S/2023 S 38"), in a longer name', () =>
  keepDesignation('C/1955 N1 (Bakharev)') === `C/1955${NBSP}N1 (Bakharev)`
  && keepDesignation('S/2023 S 38') === `S/2023${NBSP}S${NBSP}38`);
check('names that are not designations are left alone ("433 Eros", "1036 Ganymed", "Mars")', () =>
  ['433 Eros', '1036 Ganymed', 'Mars', '2014 is a year'].every((n) => keepDesignation(n) === n));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
