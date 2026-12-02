// src/scene/surfaces.ts
//
// Loads the surface maps listed in public/textures/manifest.json, which the
// conversion script (python/textures/build_textures.py) writes. Without the
// manifest every body keeps its flat albedo colour. Earth's day map is the
// Blue Marble image for the sim month, swapped as the month changes.
//
// Maps run to 8192 x 4096 (180 MB of video memory with mipmaps). Decoding
// one on the main thread and uploading it inside a frame froze the page for
// up to two seconds when a body was clicked. Now the browser decodes them
// off the main thread (createImageBitmap) and the scene uploads at most one
// per frame (TextureUploader) before any material uses it.
//
// Where the GPU takes a format the Basis transcoder makes, maps with a KTX2
// copy (manifest.ktx2) load that instead (ktx2.ts): already compressed, a
// quarter of the video memory, uploaded the same way. The WebP is the
// fallback, per map. A KTX2 map wider than 2048 px shows its 2048-wide
// levels first, from the first few per cent of the file.
//
// Downloads go through the load queue (src/browser/loadQueue.ts): previews
// first, then the full maps one at a time, the focused body's first.

import * as THREE from 'three';
import type { BodyKey } from './catalogue';
import { applySurfaceMaps } from './bodyMaterial';
import type { DecodeReply, DecodeRequest } from './decode.worker';
import type { SkyDetailEntry } from './skyDetail';
import { blockRowBytes, initKtx2, ktx2Ready, loadKtx2, loadKtx2Staged, type CompressedLevels, type MapLoad } from './ktx2';
import { BODY_BY_KEY } from './catalogue';
import { getBuffer, getJson } from '../browser/fetchData.js';
import { queued, type Lane } from '../browser/loadQueue.js';

export interface SurfaceEntry {
  day?: string;                 // path under textures/
  dayMonthly?: string[];        // 12 paths, January first (Earth)
  dayMeanLuminance?: number;    // mean linear luminance of the day map(s)
  dayWhiteLuminance?: number;   // Earth: luminance of the brightest 0.5 %, set to reflectance 0.9
  tint?: boolean;               // a grey map, coloured by the body's catalogue colour (the moons)
  normal?: string;
  night?: string;
  credit: string;
}
export interface Manifest {
  bodies: Partial<Record<BodyKey, SurfaceEntry>>;
  rings?: { saturn?: { tau: string; innerKm: number; outerKm: number; credit: string }; uranus?: { pps: string; credit: string }; jupiter?: { lorri: string; credit: string } };
  ktx2?: Record<string, string>;   // map path -> its KTX2 (python/textures/build_ktx2.py)
  stars?: { map: string; preview?: string; raAtLeftDeg: number; raIncreasesRight: boolean; gain?: number; detail?: SkyDetailEntry; points?: string; pointCount?: number; credit: string };
}

export const BASE = `${import.meta.env.BASE_URL}textures/`;

// Map paths with a KTX2 copy, from the manifest.
let ktx2Paths: Record<string, string> = {};

export async function loadManifest(): Promise<Manifest | null> {
  try {
    const r = await fetch(`${BASE}manifest.json`);
    const m = r.ok ? ((await r.json()) as Manifest) : null;
    ktx2Paths = m?.ktx2 ?? {};
    return m;
  } catch {
    return null;
  }
}

export function loadBinary(path: string): Promise<ArrayBuffer> {
  return getBuffer(BASE + path, path);
}

export function loadJson<T>(path: string): Promise<T> {
  return getJson(BASE + path, path) as Promise<T>;
}

// Uploads maps to the GPU a few megabytes per frame, at the top of the
// frame, so an 8192 x 4096 map (128 MB) goes up over about 32 frames
// instead of blocking one frame for half a second (measured: 0.41-0.55 s
// for one texImage2D of an 8k map, 2-3 ms per 128-row strip). The texture
// is allocated once (texStorage2D), filled strip by strip, mipmapped, and
// handed to three.js as an ExternalTexture, so three never re-uploads it.
const BYTES_PER_FRAME = 4 * 1024 * 1024;

interface UploadJob {
  bitmap: ImageBitmap | null;
  levels: CompressedLevels | null;      // a KTX2 map's levels, instead of a bitmap
  colour: boolean;
  gl: WebGLTexture | null;
  level: number;                        // compressed: the level being filled
  y: number;                            // next row to upload
  resolve: (t: THREE.Texture) => void;
  reject: (e: Error) => void;
}

export class TextureUploader {
  private queue: UploadJob[] = [];
  private gl: WebGL2RenderingContext;
  private aniso: number;
  // Video memory of the maps this uploader made and has not seen freed,
  // from their formats and sizes (window.orrery.uploader with ?debug).
  gpuBytes = 0;
  constructor(private renderer: THREE.WebGLRenderer) {
    this.gl = renderer.getContext() as WebGL2RenderingContext;
    this.aniso = renderer.capabilities.getMaxAnisotropy();
    initKtx2(renderer);
    // The decode worker's script now, not with the first map: on a busy
    // link it took 3 s to arrive, and the sky's preview waited for it.
    startDecoder();
  }
  get pending(): number { return this.queue.length; }

  // The largest texture this GPU takes; decodeImage scales bigger images
  // down to it (WebGL 2 promises only 2048, so an 8k map can be too big).
  get maxSize(): number { return this.renderer.capabilities.maxTextureSize; }

  upload(bitmap: ImageBitmap, colour: boolean): Promise<THREE.Texture> {
    return new Promise((resolve, reject) => this.queue.push({ bitmap, levels: null, colour, gl: null, level: 0, y: 0, resolve, reject }));
  }

  // A KTX2 map's levels. Levels larger than the GPU takes are skipped.
  uploadCompressed(levels: CompressedLevels, colour: boolean): Promise<THREE.Texture> {
    const max = this.maxSize;
    const fit = levels.levels.findIndex((l) => l.width <= max && l.height <= max);
    const use = { ...levels, levels: levels.levels.slice(Math.max(0, fit)) };
    return new Promise((resolve, reject) => this.queue.push({ bitmap: null, levels: use, colour, gl: null, level: 0, y: 0, resolve, reject }));
  }

  // Forget queued work after a lost context (its textures went with it).
  // A lost context took the textures with it: queued work is dropped and
  // its callers told, so nothing waits forever.
  clear(): void {
    for (const j of this.queue) { j.bitmap?.close(); j.reject(new Error('WebGL context lost')); }
    this.queue = [];
    this.gpuBytes = 0;
  }

  step(): void {
    const job = this.queue[0];
    if (!job || this.gl.isContextLost()) return;
    const gl = this.gl, state = this.renderer.state;
    let bytes = 0;
    if (job.levels) {
      // Compressed: each level in strips of whole block rows, no mipmapping.
      const { internalFormat, blockBytes, levels } = job.levels;
      if (!job.gl) {
        job.gl = gl.createTexture();
        state.bindTexture(gl.TEXTURE_2D, job.gl);
        gl.texStorage2D(gl.TEXTURE_2D, levels.length, internalFormat, levels[0].width, levels[0].height);
      }
      state.bindTexture(gl.TEXTURE_2D, job.gl);
      // Small levels go up together, within the frame's budget.
      let budget = BYTES_PER_FRAME;
      while (job.level < levels.length && budget > 0) {
        const L = levels[job.level];
        const rowBytes = blockRowBytes(L.width, blockBytes);
        const blockRows = Math.ceil(L.height / 4);
        const by = job.y / 4;
        const n = Math.max(1, Math.min(blockRows - by, Math.floor(budget / rowBytes)));
        const h = Math.min(L.height - job.y, n * 4);
        gl.compressedTexSubImage2D(gl.TEXTURE_2D, job.level, 0, job.y, L.width, h, internalFormat,
          L.data.subarray(by * rowBytes, (by + n) * rowBytes));
        budget -= n * rowBytes;
        job.y += h;
        if (job.y >= L.height) { job.level++; job.y = 0; }
      }
      if (job.level < levels.length) return;
      bytes = levels.reduce((s, L) => s + L.data.byteLength, 0);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, levels.length > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    } else {
      const bitmap = job.bitmap!;
      const W = bitmap.width, H = bitmap.height;
      if (!job.gl) {
        job.gl = gl.createTexture();
        state.bindTexture(gl.TEXTURE_2D, job.gl);
        const levels = Math.floor(Math.log2(Math.max(W, H))) + 1;
        gl.texStorage2D(gl.TEXTURE_2D, levels, job.colour ? gl.SRGB8_ALPHA8 : gl.RGBA8, W, H);
      }
      state.bindTexture(gl.TEXTURE_2D, job.gl);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      const rows = Math.max(16, Math.floor(BYTES_PER_FRAME / (W * 4)));
      const n = Math.min(rows, H - job.y);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, job.y);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, job.y, W, n, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
      job.y += n;
      if (job.y < H) return;
      gl.generateMipmap(gl.TEXTURE_2D);
      bytes = Math.round((W * H * 4 * 4) / 3);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const ext = gl.getExtension('EXT_texture_filter_anisotropic');
    if (ext) gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, this.aniso);
    state.bindTexture(gl.TEXTURE_2D, null as unknown as WebGLTexture);
    this.queue.shift();
    job.bitmap?.close();
    const tex = new THREE.ExternalTexture(job.gl);
    tex.colorSpace = job.colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    const glTex = job.gl;
    this.gpuBytes += bytes;
    tex.addEventListener('dispose', () => { gl.deleteTexture(glTex); this.gpuBytes -= bytes; });
    job.resolve(tex);
  }
}

// Fetch and decode an image in a worker (decode.worker.ts), flipped as
// three.js's TextureLoader would and with no colour conversion (normal and
// relief maps are data); the bitmap is transferred back.
let decoder: Worker | null = null;
let nextId = 1;
const waiting = new Map<number, { resolve: (r: { bitmap: ImageBitmap; whiteLuminance?: number; shares?: number[] }) => void; reject: (e: Error) => void; fetched?: () => void }>();

type Decoded = { bitmap: ImageBitmap; whiteLuminance?: number; shares?: number[] };
type DecodeOpts = { premultiply: boolean; brightLuminance?: boolean; maxSize?: number; under?: string[]; masks?: DecodeRequest['masks'] };

// load: its place in the load queue (src/browser/loadQueue.ts), held until
// the worker has the files.
export function decodeImage(url: string, opts: DecodeOpts, load?: { label: string; lane: Lane; rank?: number; tag?: string }): Promise<Decoded> {
  if (load) return queued(load, (h) => decodeNow(url, opts, h.done));
  return decodeNow(url, opts);
}

function startDecoder(): void {
  if (decoder || typeof Worker !== 'function') return;
  decoder = new Worker(new URL('./decode.worker.ts', import.meta.url), { type: 'module' });
  decoder.onmessage = (e: MessageEvent<DecodeReply>) => {
    const w = waiting.get(e.data.id);
    if (!w) return;
    if ('fetched' in e.data) { w.fetched?.(); return; }
    waiting.delete(e.data.id);
    if ('error' in e.data) w.reject(new Error(e.data.error));
    else w.resolve({ bitmap: e.data.bitmap, whiteLuminance: e.data.whiteLuminance, shares: e.data.shares });
  };
}

function decodeNow(url: string, opts: DecodeOpts, fetched?: () => void): Promise<Decoded> {
  startDecoder();
  const id = nextId++;
  const abs = new URL(url, location.href).href;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject, fetched });
    decoder!.postMessage({ id, url: abs, ...opts, under: opts.under?.map((u) => new URL(u, location.href).href) } satisfies DecodeRequest);
  });
}

// A map as a texture, decoded in the worker and uploaded through the
// uploader. Body maps are opaque, so they are premultiplied (no value
// changes). Browsers without createImageBitmap use a TextureLoader.
// ktx2: the map's KTX2 copy, tried first where the GPU takes it; on any
// failure the WebP loads instead.
// load: where its downloads go in the load queue (a WebP is one bulk job
// unless the lane says otherwise). onPreview: for a KTX2 map wider than
// 2048 px, a texture of its 2048-wide levels first (userData.preview).
export type MapQueue = MapLoad & { lane?: Lane };
async function loadTexture(url: string, colour: boolean, uploader: TextureUploader, ktx2?: string, load?: MapQueue, onPreview?: (t: THREE.Texture) => void): Promise<THREE.Texture> {
  if (ktx2 && ktx2Ready()) {
    try {
      const preview = onPreview && ((levels: CompressedLevels) => void uploader.uploadCompressed(levels, colour)
        .then((t) => { t.userData.preview = true; onPreview(t); }, () => {}));
      const levels = load ? await loadKtx2Staged(ktx2, colour, load, preview) : await loadKtx2(ktx2, colour);
      return await uploader.uploadCompressed(levels, colour);
    } catch (e) {
      if ((e as Error).message === 'WebGL context lost') throw e;
      console.warn(`KTX2 map failed, loading the WebP: ${(e as Error).message}`);
    }
  }
  if (typeof createImageBitmap !== 'function' || typeof Worker !== 'function') {
    const t = await new THREE.TextureLoader().loadAsync(url);
    t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    return t;
  }
  const { bitmap } = await decodeImage(url, { premultiply: true, maxSize: uploader.maxSize }, load && { ...load, lane: load.lane ?? 'bulk' });
  return uploader.upload(bitmap, colour);
}

// What each kind of map is called on the console's load lamp.
const KIND = { day: 'surface', normal: 'relief', night: 'night side' } as const;
// Their order among a body's full-size downloads: the day map first.
const ORDER = { day: 0, night: 1, normal: 2 } as const;

export class SurfaceLoader {
  private cache = new Map<string, Promise<THREE.Texture>>();
  private previews = new Map<string, THREE.Texture>();   // shown until the full map is up
  private month = new Map<BodyKey, number>();
  private monthPath = new Map<BodyKey, string>();

  constructor(private uploader: TextureUploader) {}

  // A map, once. load: its place in the load queue; onPreview: its
  // preview, if it has one and it is up before the full map.
  load(path: string, colour: boolean, load?: MapQueue, onPreview?: (t: THREE.Texture) => void): Promise<THREE.Texture> {
    let p = this.cache.get(path);
    if (!p) {
      const k = ktx2Paths[path];
      let full = false;
      const q: Promise<THREE.Texture> = loadTexture(BASE + path, colour, this.uploader, k && BASE + k, load, (t) => {
        if (full || this.cache.get(path) !== q) { t.dispose(); return; }
        this.previews.set(path, t);
        onPreview?.(t);
      }).then((t) => { full = true; return t; });
      p = q;
      this.cache.set(path, p);
    }
    return p;
  }

  // After a lost context: every map has to be loaded again.
  reset(): void { this.cache.clear(); this.previews.clear(); this.month.clear(); this.monthPath.clear(); this.uploader.clear(); }

  // The scene is going: every map it holds is freed, and those still on
  // their way are dropped.
  dispose(): void {
    for (const p of this.cache.values()) void p.then((t) => t.dispose(), () => {});
    for (const t of this.previews.values()) t.dispose();
    this.reset();
  }

  // Free a map no longer shown (Earth's previous month: 78 MB each; the
  // sky's preview once the full map is up).
  drop(path: string): void {
    this.dropPreview(path);
    const p = this.cache.get(path);
    if (!p) return;
    this.cache.delete(path);
    void p.then((t) => t.dispose());
  }

  // Free a map's preview once the full map is in its place.
  private dropPreview(path: string): void {
    const t = this.previews.get(path);
    if (!t) return;
    this.previews.delete(path);
    t.dispose();
  }

  // A body's maps, all asked for at once (each through the load queue,
  // tagged with the body so they go first while it is the focus); each
  // shows its preview, then the full map.
  async apply(key: BodyKey, entry: SurfaceEntry, material: THREE.ShaderMaterial, date: Date): Promise<void> {
    const name = BODY_BY_KEY[key]?.name ?? key;
    const one = async (kind: 'normal' | 'night', path: string, colour: boolean) => {
      const t = await this.load(path, colour, { label: `${name} ${KIND[kind]}`, tag: key, order: ORDER[kind] }, (pre) => applySurfaceMaps(material, { [kind]: pre }));
      applySurfaceMaps(material, { [kind]: t });
      this.dropPreview(path);
    };
    await Promise.all([
      entry.normal ? one('normal', entry.normal, false) : undefined,
      entry.night ? one('night', entry.night, true) : undefined,
      this.updateDay(key, entry, material, date),
    ]);
  }

  // Load the day map (for Earth, the month's) if it is not the one in use.
  async updateDay(key: BodyKey, entry: SurfaceEntry, material: THREE.ShaderMaterial, date: Date): Promise<void> {
    const load = { label: `${BODY_BY_KEY[key]?.name ?? key} ${KIND.day}`, tag: key, order: ORDER.day };
    if (entry.dayMonthly) {
      const m = date.getUTCMonth();
      if (this.month.get(key) === m) return;
      this.month.set(key, m);
      const path = entry.dayMonthly[m];
      const maps = (day: THREE.Texture) => ({ day, dayMeanLuminance: entry.dayMeanLuminance, dayWhiteLuminance: entry.dayWhiteLuminance });
      // A preview only while no month is shown: a new month's preview would
      // be coarser than the last month's full map.
      const day = await this.load(path, true, load, (pre) => { if (this.month.get(key) === m && !this.monthPath.has(key)) applySurfaceMaps(material, maps(pre)); });
      // A month that arrives after the sim has moved on is freed at once
      // (78 MB each), unless it is the one on show.
      if (this.month.get(key) !== m) { if (this.monthPath.get(key) !== path) this.drop(path); return; }
      applySurfaceMaps(material, maps(day));
      this.dropPreview(path);
      const old = this.monthPath.get(key);
      this.monthPath.set(key, path);
      if (old && old !== path) this.drop(old);
    } else if (entry.day && !this.month.has(key)) {
      this.month.set(key, -1);
      const path = entry.day;
      const maps = (day: THREE.Texture) => ({ day, dayMeanLuminance: entry.dayMeanLuminance, tint: entry.tint });
      const day = await this.load(path, true, load, (pre) => applySurfaceMaps(material, maps(pre)));
      applySurfaceMaps(material, maps(day));
      this.dropPreview(path);
    }
  }
}
