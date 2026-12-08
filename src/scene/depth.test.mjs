// src/scene/depth.test.mjs: the logarithmic depth with w in metres
// (depth.ts): the two patched shader chunks, applied once, and the
// depth step they give at a distance.
//
//   node src/scene/depth.test.mjs

import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';
import * as THREE from 'three';

const root = fileURLToPath(new URL('../..', import.meta.url));
const load = async (id) => (await runnerImport(id, { root, configFile: false, logLevel: 'error' })).module;
const { applyMetreDepth, depthStepMetres } = await load('/src/scene/depth.ts');
const { UNIT_KM } = await load('/src/scene/units.ts');

let passed = 0, failed = 0;
function check(name, fn) {
  let ok;
  try { ok = fn(); } catch (err) { ok = false; console.log(`        threw ${err}`); }
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (ok) passed++; else failed++;
}

const K = UNIT_KM * 1000;
const VERT_OLD = '1.0 + gl_Position.w', VERT_NEW = '1.0 + gl_Position.w * ';
const FRAG_OLD = 'log2( vFragDepth ) * logDepthBufFC * 0.5', FRAG_NEW = 'log2( vFragDepth ) / ( 2.0 / logDepthBufFC + ';

applyMetreDepth();
const once = [THREE.ShaderChunk.logdepthbuf_vertex, THREE.ShaderChunk.logdepthbuf_fragment];
check('the vertex chunk scales w by K, in metres', () => {
  const v = once[0];
  return v.includes(`${VERT_NEW}${K.toFixed(1)}`) && !v.includes(`${VERT_OLD};`);
});
check('the fragment chunk divides by the far term plus log2 K', () => {
  const f = once[1];
  return f.includes(FRAG_NEW) && f.includes(Math.log2(K).toFixed(6)) && !f.includes(FRAG_OLD);
});
applyMetreDepth();
check('applying it twice leaves the chunks the same', () =>
  THREE.ShaderChunk.logdepthbuf_vertex === once[0] && THREE.ShaderChunk.logdepthbuf_fragment === once[1]);
check('a 2 m view resolves better than a millimetre', () => depthStepMetres(2, 1e10, K) < 0.001);
check('a 100 km view resolves better than a metre', () => depthStepMetres(1e5, 1e10, K) < 1);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
