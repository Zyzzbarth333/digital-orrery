// src/scene/satelliteData.ts
//
// The Earth satellites' data, apart from drawing them (satellites.ts): the
// rail's groups and sets, the catalogue's types, search over the loaded
// rows, CelesTrak's live refresh and a debris cloud's statistics.

import { parseGpCsv } from '@digital-orrery/physics/satellites.js';

// The live refresh: CelesTrak's GP data changes once every 2 hours
// (https://celestrak.org/usage-policy.php), so a browser asks no more often.
const LIVE_URL = 'https://celestrak.org/NORAD/elements/gp.php?GROUP=active&FORMAT=csv';
const LIVE_MIN_MS = 2 * 3600e3;
const LIVE_KEY = 'orrery.satellites.liveAt';

export type SatGroup = 'station' | 'science' | 'gps' | 'galileo' | 'weather' | 'found';
export const SAT_GROUPS: { key: SatGroup; label: string; colour: string }[] = [
  { key: 'station', label: 'Stations', colour: '#e9e3d6' },
  { key: 'science', label: 'Science', colour: '#ecd9b0' },
  { key: 'gps', label: 'GPS', colour: '#7fb0d9' },
  { key: 'galileo', label: 'Galileo', colour: '#a99be0' },
  { key: 'weather', label: 'Weather (GEO)', colour: '#8fcc85' },
  { key: 'found', label: 'Found by search', colour: '#c8c2b4' },
];
export const COLOUR_OF = Object.fromEntries(SAT_GROUPS.map((g) => [g.key, g.colour])) as Record<SatGroup, string>;

// The rail's switches, one point set each: its file, its colour in sunlight
// and in the Earth's shadow (display values), and its brightness against
// the active satellites'. The active ones are a warm white, sunlit metal and
// panels, and the Earth's blue glow in its shadow; the rest are dimmer, and
// none is amber, which is the craft's.
export type SatLayerKey = 'active' | 'debris' | 'rocket-bodies' | 'analyst';
type Rgb = [number, number, number];
export const SAT_LAYERS: { key: SatLayerKey; label: string; file: string; lit: Rgb; dark: Rgb; gain: number; hint: string }[] = [
  { key: 'active', label: 'Active satellites', file: 'satellites.csv', lit: [0.95, 0.93, 0.86], dark: [0.55, 0.62, 0.80], gain: 1,
    hint: 'Every active satellite CelesTrak lists, moved by SGP4; the named ones with their orbits. Dimmer in the Earth\'s shadow' },
  { key: 'debris', label: 'Debris clouds', file: 'satellites-debris.csv', lit: [0.86, 0.50, 0.38], dark: [0.50, 0.44, 0.56], gain: 0.55,
    hint: 'The tracked pieces of the three breakups CelesTrak keeps as groups: Fengyun-1C (2007), and Cosmos 2251 and Iridium 33 (2009)' },
  { key: 'rocket-bodies', label: 'Rocket bodies', file: 'satellites-rocket-bodies.csv', lit: [0.52, 0.80, 0.74], dark: [0.40, 0.52, 0.66], gain: 0.6,
    hint: 'Spent rocket stages left in orbit: every object named R/B in the catalogue' },
  { key: 'analyst', label: 'Analyst objects', file: 'satellites-analyst.csv', lit: [0.70, 0.64, 0.88], dark: [0.46, 0.46, 0.66], gain: 0.5,
    hint: 'Objects the US Space Force tracks but has not identified, with element sets in its analyst range' },
];
export const SAT_LAYER_KEYS = SAT_LAYERS.map((l) => l.key);
export const LAYER_OF = Object.fromEntries(SAT_LAYERS.map((l) => [l.key, l])) as Record<SatLayerKey, (typeof SAT_LAYERS)[number]>;
const css = (c: Rgb) => `rgb(${c.map((x) => Math.round(x * 255)).join(' ')})`;
const LAYER_NOUN: Record<SatLayerKey, string> = { active: 'satellite', debris: 'debris', 'rocket-bodies': 'rocket body', analyst: 'analyst object' };
export const layerColour = (k: SatLayerKey): string => css(LAYER_OF[k].lit);

export type Omm = ReturnType<typeof parseGpCsv>[number];
export interface NamedSat { id: number; name: string; group: SatGroup; layer?: SatLayerKey }
// A debris cloud CelesTrak keeps as a group (satellites.json): the breakup,
// its parent's international designator, and the pieces in the snapshot.
export interface SatCloud { key: string; name: string; intdes: string; event: string; date: string; query: string; count: number }
// What the cloud's pieces' element sets say of it, for its plate.
export interface SatCloudView extends SatCloud {
  tracked: number; fetched: string;
  perigee: [number, number, number]; apogee: [number, number, number];   // km: 10th, 50th and 90th percentiles
  incl: [number, number, number]; aKm: number;                         // deg; the median semi-major axis
  epochs: { first: string; median: string };
}
export interface SatSource { label: string; fetched: string; live: boolean }
export interface SatHit { j: number; des: string; label: string; kind: string; layer: SatLayerKey }

// The orbit's class, from its mean motion (rev/day) and eccentricity.
export function orbitClass(o: Omm): string {
  const n = o.MEAN_MOTION, e = o.ECCENTRICITY;
  if (e > 0.25) return 'high elliptical orbit';
  if (n > 11.25) return 'low Earth orbit';
  if (Math.abs(n - 1.0027) < 0.01 && o.INCLINATION < 5 && e < 0.01) return 'geostationary orbit';
  if (n > 1.2) return 'medium Earth orbit';
  return n > 0.9 ? 'geosynchronous orbit' : 'high Earth orbit';
}

// satellites.json: the named ones, the snapshot's date and each set's.
export interface SatMeta { named: NamedSat[]; fetched: string; layers: Record<string, { fetched: string; clouds?: SatCloud[] }> }

// Up to limit rows matching a query, by name, NORAD id or international
// designator: rows, each row's set, NORAD id -> row, and the named ones.
export function searchRows(query: string, limit: number, rows: readonly Omm[], rowLayer: readonly SatLayerKey[], index: ReadonlyMap<number, number>, named: readonly NamedSat[]): SatHit[] {
  const q = query.trim().toUpperCase();
  if (!q) return [];
  const hits: number[] = [];
  const id = /^\d+$/.test(q) ? Number(q) : NaN;
  if (Number.isFinite(id) && index.has(id)) hits.push(index.get(id)!);
  // The named ones by the names the app gives them ("Hubble" is HST in
  // the catalogue, "Tiangong" CSS (TIANHE)).
  for (const n of named) {
    const j = index.get(n.id);
    if (j !== undefined && !hits.includes(j) && n.name.toUpperCase().includes(q)) hits.push(j);
  }
  for (let j = 0; j < rows.length && hits.length < limit; j++) {
    const r = rows[j];
    if (hits.includes(j)) continue;
    if (r.OBJECT_NAME.toUpperCase().includes(q) || r.OBJECT_ID.toUpperCase().startsWith(q) || (Number.isFinite(id) && String(r.NORAD_CAT_ID).startsWith(q))) hits.push(j);
  }
  return hits.map((j) => {
    const r = rows[j];
    const n = named.find((x) => x.id === r.NORAD_CAT_ID);
    const name = n && n.name.toUpperCase() !== r.OBJECT_NAME.toUpperCase() ? `${n.name} (${r.OBJECT_NAME})` : r.OBJECT_NAME;
    const layer = rowLayer[j];
    return { j, des: String(r.NORAD_CAT_ID), label: `${name} · ${r.NORAD_CAT_ID}`, kind: layer === 'active' ? orbitClass(r) : `${LAYER_NOUN[layer]}, ${orbitClass(r)}`, layer };
  });
}

// CelesTrak's current element sets for the active satellites (CSV), or
// why not: no more than once in two hours from this browser; any answer
// but 200 stops it, as CelesTrak's usage policy asks.
export async function fetchLive(): Promise<string | { csv: string }> {
  let last = 0;
  try { last = Number(localStorage.getItem(LIVE_KEY)) || 0; } catch { /* storage off: no memory of the last */ }
  const wait = last + LIVE_MIN_MS - Date.now();
  if (wait > 0) return `CelesTrak updates every 2 hours: try again in ${Math.ceil(wait / 60e3)} min`;
  // Marked once CelesTrak has answered, any answer (its usage policy counts
  // requests); a request that never reached it (offline) uses up nothing.
  let res: Response;
  try { res = await fetch(LIVE_URL); } catch (e) { return `CelesTrak could not be reached: ${(e as Error).message ?? e}`; }
  try { localStorage.setItem(LIVE_KEY, String(Date.now())); } catch { /* as above */ }
  if (res.status !== 200) return `CelesTrak answered HTTP ${res.status}: not asked again`;
  const text = await res.text();
  if (parseGpCsv(text).length < 1000) return 'CelesTrak\'s answer held no catalogue';
  return { csv: text };
}

// What a debris cloud's pieces' element sets say of it, from all the
// debris rows and the snapshot's date, for its plate.
export function cloudStats(c: SatCloud, all: readonly Omm[], fetched: string): SatCloudView {
  const rows = all.filter((r) => r.OBJECT_ID.startsWith(c.intdes));
  const q = (a: number[]): [number, number, number] => {
    const s = a.slice().sort((x, y) => x - y), at = (f: number) => s[Math.min(s.length - 1, Math.floor(f * s.length))];
    return [at(0.1), at(0.5), at(0.9)];
  };
  // SGP4's mean semi-major axis from the Kozai mean motion (rev/day),
  // with WGS-72's mu and radius: within a few kilometres of its own.
  const MU = 398600.8, RE = 6378.135;
  const a = rows.map((r) => Math.cbrt(MU / (r.MEAN_MOTION * 2 * Math.PI / 86400) ** 2));
  const epochs = rows.map((r) => r.EPOCH).sort();
  const view: SatCloudView = {
    ...c, tracked: rows.length, fetched,
    perigee: q(rows.map((r, j) => a[j] * (1 - r.ECCENTRICITY) - RE)), apogee: q(rows.map((r, j) => a[j] * (1 + r.ECCENTRICITY) - RE)),
    incl: q(rows.map((r) => r.INCLINATION)), aKm: q(a)[1],
    epochs: { first: epochs[0] ?? '', median: epochs[epochs.length >> 1] ?? '' },
  };
  return view;
}
