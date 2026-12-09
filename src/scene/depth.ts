// src/scene/depth.ts
//
// The logarithmic depth buffer with w in metres. Three writes a fragment's
// depth as log2(1 + w) / log2(far + 1), w in render units (1000 km), so
// the first step the buffer resolves near the eye is metres wide. Scaling
// w by K = metres per render unit makes it log2(1 + w K) / (log2(far + 1)
// + log2 K): the same far reach, but the 24 bits now start at a metre, so
// a ground view resolves millimetres. Three's logDepthBufFC is
// 2 / log2(far + 1), so the divisor is 2 / logDepthBufFC + log2 K.
// docs/frontend/scene.md#floating-origin.

import * as THREE from 'three';
import { UNIT_KM } from './units';

const K = UNIT_KM * 1000;
const VERT_OLD = '1.0 + gl_Position.w';
const FRAG_OLD = 'log2( vFragDepth ) * logDepthBufFC * 0.5';
const FRAG_NEW_START = 'log2( vFragDepth ) / (';

// Patch three's two depth chunks. Idempotent: once patched, the original
// text is gone, so a second call finds nothing to replace. Call it before
// any material is compiled.
export function applyMetreDepth(): void {
  const chunks = THREE.ShaderChunk;
  if (chunks.logdepthbuf_fragment.includes(FRAG_NEW_START)) return;
  chunks.logdepthbuf_vertex = chunks.logdepthbuf_vertex.replace(VERT_OLD, `${VERT_OLD} * ${K.toFixed(1)}`);
  chunks.logdepthbuf_fragment = chunks.logdepthbuf_fragment.replace(
    FRAG_OLD, `log2( vFragDepth ) / ( 2.0 / logDepthBufFC + ${Math.log2(K).toFixed(6)} )`);
}

/** @public: depth.test.mjs loads it through Vite's module runner. */
// The depth resolution, in metres, at a distance of wMetres along the view
// axis for a 24-bit buffer: how far w must move to change the written
// depth log2(1 + w) / (log2(far + 1) + log2 K) (w in metres) by 2^-24.
// farUnits is the far plane in render units, K metres per render unit.
export function depthStepMetres(wMetres: number, farUnits: number, k: number): number {
  const span = Math.log2(farUnits + 1) + Math.log2(k);
  return (1 + wMetres) * Math.LN2 * span / 2 ** 24;
}
