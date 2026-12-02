// src/app/journey.ts
//
// The journey being planned in the PLANNER tab, shared with the scene that
// draws it. Edits re-solve it at once by patched conics (journey.js); when
// an edit is let go, the kernel flies it in a worker (journey.worker.ts)
// and its flown path and closest approaches come back. React reads it
// through useJourney(); the scene through view().

import { useSyncExternalStore } from 'react';
import { solveJourney as solveJs, journeyPath, registerSmallBodies, defaultArrival as defaultArrivalJs, bodyInfo, legOptions, applyOption, aimNode as aimNodeJs, ledgerLines as ledgerLinesJs, type Journey, type Waypoint } from '@digital-orrery/physics/journey.js';
import type { FlightRequest, FlightReply, ProfilesReply, LegProfile, RemediesRequest, RemediesReply, Remedies } from './journey.worker';
import { getJson } from '../browser/fetchData.js';
import type { V3 } from '@digital-orrery/physics/vec.js';

const DAY_MS = 86400e3;

// The parts of journey.js's solution the app reads.
export interface Stop { body: string; kind: string; altKm: number; arrMs: number; depMs: number; stayDays?: number }
export interface Leg {
  index: number; geometry: string; central: string; from: string; to: string; depMs: number; arrMs: number; tofDays: number;
  depDv: number; arrDv: number; midDv: number; ok: boolean; error?: string; revs?: number; vinfDep: number[] | null; vinfArr: number[] | null;
  resonance?: { N: number; M: number; theta: number; phi: number; vinf: number; missKm: number };
  shaped?: boolean; missKm?: number; reaches?: boolean; nodes?: { id: number; ms: number; dv: number }[];
  plane?: LegPlane;
  stayOrbit?: StayOrbit;
}
// The parking orbit's plane on the day the leg leaves (journeyPlane.js planeAt).
interface LegPlane { priced: boolean; why?: string; body?: string; aimed?: boolean; stayDays?: number; iDeg?: number | null; rateDegDay?: number | null; firstOrderDegDay?: number | null; angleDeg?: number; inPlaneDv?: number; dv?: number; extraDv?: number; model?: 'moon'; iEndDeg?: number | null }
// A stay in lunar orbit before the leg: the eccentricity the Moon's field
// raises over it (journeyPlane.js moonStay).
interface StayOrbit { altKm: number; stayDays: number; toDays: number; iDeg: number; eMax: number; lowKm: number; lowMs: number; fallMs: number | null; fallDays: number | null; safeAltKm?: number | null }
export interface Flyby { byHand?: boolean; body: string; dv: number; delta: number; rp: number; gain: number; bT: number; bR: number; aim: number; vinf: number; vinfOut?: number; about: string; tooTight?: boolean; unpoweredOnly?: boolean; periapsisDv: number; steerDv: number }
// A burn, and what it pays for (note: a landing's capture and descent, a
// powered flyby's reason).
export interface Burn { ms: number; body: string; dv: number; kind: string; label: string; leg: number; note?: string }
// What costs nothing: a flyby's gravity assist (its change of velocity,
// gainDv, about the Sun or for a moon about its planet, about; and the
// credit against buying it with the engine) or a landing through the air
// (journey.js solveJourney).
interface Credit { ms: number; body: string; dv: 0; kind: 'assist' | 'entry'; label: string; leg: number; note: string; gainDv?: number; about?: string; creditDv?: number }
export type LedgerLine = (Burn & { paid: true }) | (Credit & { paid: false });
export interface JourneySolution { stops: Stop[]; legs: Leg[]; flybys: (Flyby | undefined)[]; burns: Burn[]; credits: Credit[]; totalDv: number; creditDv: number; startMs: number; endMs: number; durationDays: number; ok: boolean; error?: string }
const solveJourney = (j: Journey) => solveJs(j) as unknown as JourneySolution;
// The ledger's lines in time order: the burns (paid) and the credits (free).
export const ledgerLines = (sol: JourneySolution) => ledgerLinesJs(sol as never) as unknown as LedgerLine[];
const defaultArrival = (p: Stop, body: string, alt: number, kind: string) => defaultArrivalJs(p as never, body, alt, kind) as number;
export type { Journey, Waypoint };
export interface Vehicle { payload: number; booster: 'solid' | 'storable' | 'hydrolox'; upper: 'solid' | 'storable' | 'hydrolox'; isp1: number | null; isp2: number | null; eps1: number; eps2: number; n: number | null }

// The scene's views of a journey and its handles' actions (src/types/journey.ts).
import type { JourneyArcView, JourneyMarkView, JourneyView, JourneyHandlers } from '../types/journey';
export type { JourneyArcView, JourneyMarkView, JourneyView, JourneyHandlers };

export interface KernelCheck { state: 'idle' | 'flying' | 'done' | 'failed'; reply?: FlightReply; forVersion?: number; error?: string }

let nextId = 1;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export class JourneyStore {
  journey: Journey;
  solution: JourneySolution;
  version = 0;
  kernel: KernelCheck = { state: 'idle' };
  private views: JourneyView | null = null;
  private listeners = new Set<() => void>();
  private worker: Worker | null = null;
  // The window profiles in a worker of their own, so the strips need not
  // wait for the flight (seconds, in the full model).
  private profileWorker: Worker | null = null;
  private smallLoaded = false;
  private snap = { version: 0, tick: 0 };

  constructor(startMs: number) {
    const start = Date.UTC(new Date(startMs).getUTCFullYear(), new Date(startMs).getUTCMonth(), new Date(startMs).getUTCDate());
    this.journey = { start: { body: 'earth', kind: 'pad', altKm: 200, dateMs: start, latDeg: 28.5 }, waypoints: [] };
    this.solution = solveJourney(this.journey);
  }

  // Small bodies as waypoints: the named ones from the catalogue.
  async loadSmallBodies(baseUrl: string): Promise<void> {
    if (this.smallLoaded) return;
    this.smallLoaded = true;
    try {
      const meta = await getJson(`${baseUrl}data/smallbodies.json`);
      registerSmallBodies(meta.named);
      this.named = meta.named;
      this.notify();
    } catch (err) {
      // Asked again next time, so one failed load isn't for the session.
      this.smallLoaded = false;
      console.warn(`journey: small bodies not loaded: ${err}`);
    }
  }
  named: unknown[] = [];

  get snapshot() { return this.snap; }
  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };
  private bump(): void {
    this.version++;
    this.notify();
  }
  // Something to show changed (the kernel's answer), the journey did not.
  private notify(): void {
    this.views = null;
    this.snap = { version: this.version, tick: this.snap.tick + 1 };
    for (const fn of this.listeners) fn();
  }

  // Replace the journey and solve it by patched conics.
  set(j: Journey): void {
    this.journey = j;
    // (A journey made elsewhere, such as the GO board's options, may carry
    // waypoint ids of its own: new ones start past them.)
    nextId = Math.max(nextId, ...j.waypoints.map((w) => (w.id ?? 0) + 1));
    try { this.solution = solveJourney(j); } catch (err) { this.solution = { ...this.solution, ok: false, legs: [], burns: [], credits: [], creditDv: 0, error: String(err) } as JourneySolution; }
    if (this.kernel.state !== 'flying') this.kernel = { state: 'idle' };
    this.bump();
  }

  // Waypoints: added at the end (or before index), moved, removed, edited.
  add(body: string, kind: Waypoint['kind'], at: number | null = null): void {
    const S = this.solution.stops, i = at ?? this.journey.waypoints.length;
    const prev = S[i] ?? S[S.length - 1];
    const altKm = kind === 'flyby' ? 300 : body === 'moon' ? 100 : 400;
    let dateMs: number;
    try { dateMs = Math.round(defaultArrival(prev, body, altKm, kind) / DAY_MS) * DAY_MS; } catch { dateMs = prev.depMs + 200 * DAY_MS; }
    const w: Waypoint = { id: nextId++, body, kind, altKm, stayDays: kind === 'flyby' ? 0 : 3, dateMs };
    const list = [...this.journey.waypoints];
    list.splice(i, 0, w);
    // Waypoints after an insertion keep their spacing, moved on by the new leg.
    if (at !== null && i < list.length - 1) {
      const shift = w.dateMs + (w.stayDays ?? 0) * DAY_MS - prev.depMs;
      for (let k = i + 1; k < list.length; k++) list[k] = { ...list[k], dateMs: list[k].dateMs + shift };
    }
    // The new leg starts at its porkchop optimum (the cheapest departure
    // and flight time near its window), when there is one.
    let j: Journey = { ...this.journey, waypoints: list };
    try {
      const o = (legOptions(j, i) as { options: { type: string }[] }).options.find((x) => x.type === 'porkchop');
      if (o) j = applyOption(j, i, o as never) as Journey;
    } catch (err) { console.warn('journey: the leg\'s launch window was not found; keeping the first guess', err); }
    this.set(j);
  }
  move(i: number, d: -1 | 1): void {
    const list = [...this.journey.waypoints], j = i + d;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    // Dates stay in order: the two swap theirs.
    const a = list[i].dateMs, b = list[j].dateMs;
    list[i] = { ...list[i], dateMs: Math.min(a, b) }; list[j] = { ...list[j], dateMs: Math.max(a, b) };
    this.set({ ...this.journey, waypoints: list });
  }
  remove(i: number): void { this.set({ ...this.journey, waypoints: this.journey.waypoints.filter((_, k) => k !== i) }); }
  edit(i: number, patch: Partial<Waypoint>): void {
    this.set({ ...this.journey, waypoints: this.journey.waypoints.map((w, k) => (k === i ? { ...w, ...patch, ...(patch.dateMs !== undefined || patch.body || patch.kind ? { via: patch.via ?? (w.via === 'bielliptic' ? 'bielliptic' : 'lambert'), chosen: patch.chosen } : {}) } : w)) });
  }
  editStart(patch: Partial<Journey['start']>): void { this.set({ ...this.journey, start: { ...this.journey.start, ...patch } }); }

  // ---------------- burn nodes and flyby aims, from the scene ----------------
  // Ids: "node:<leg>:<node id>" (a node on the leg into waypoint <leg>) and
  // "aim:<waypoint>" (a flyby's aim point).
  selected: string | null = null;
  private patchNodes(k: number, f: (nodes: NonNullable<Waypoint['nodes']>) => NonNullable<Waypoint['nodes']>): void {
    const w = this.journey.waypoints[k];
    if (!w) return;
    this.set({ ...this.journey, waypoints: this.journey.waypoints.map((x, i) => (i === k ? { ...w, nodes: f(w.nodes ?? []) } : x)) });
  }
  private parse(id: string): { kind: string; k: number; n: number } { const [kind, k, n] = id.split(':'); return { kind, k: Number(k), n: Number(n) }; }
  node(id: string) { const { k, n } = this.parse(id); return this.journey.waypoints[k]?.nodes?.find((x) => x.id === n) ?? null; }
  handlers: JourneyHandlers = {
    select: (id) => { this.selected = id; this.notify(); },
    nudge: (id, axis, d) => { const { k, n } = this.parse(id); this.patchNodes(k, (ns) => ns.map((x) => (x.id === n ? { ...x, [axis]: x[axis] + d } : x))); },
    move: (id, ms) => { const { k, n } = this.parse(id); this.patchNodes(k, (ns) => ns.map((x) => (x.id === n ? { ...x, ms } : x))); },
    add: (k, ms) => { const id = nextId++; this.patchNodes(k, (ns) => [...ns, { id, ms, pro: 0, nor: 0, rad: 0 }]); this.selected = `node:${k}:${id}`; this.notify(); },
    remove: (id) => {
      const { kind, k, n } = this.parse(id);
      if (kind === 'node') this.patchNodes(k, (ns) => ns.filter((x) => x.id !== n));
      else this.set({ ...this.journey, waypoints: this.journey.waypoints.map((w, i) => (i === k ? { ...w, aim: undefined } : w)) });
      if (this.selected === id) this.selected = null;
      this.notify();
    },
    aim: (id, bT, bR) => { const { k } = this.parse(id); this.set({ ...this.journey, waypoints: this.journey.waypoints.map((w, i) => (i === k ? { ...w, aim: { bT, bR } } : w)) }); },
    release: () => this.check(),
  };
  // The selected node's burn set so its leg reaches its target (Lambert).
  aimSelected(): void {
    if (!this.selected?.startsWith('node:')) return;
    const { k, n } = this.parse(this.selected);
    this.set(aimNodeJs(this.journey, k, n) as Journey);
    this.check();
  }

  // The kernel flies the journey (once an edit is let go). A flight still
  // under way for an older version is stopped: in the full model one can
  // take a minute, and its answer would be thrown away.
  check(): void {
    if (!this.solution.ok || !this.journey.waypoints.length) return;
    if (this.kernel.state === 'flying' && this.kernel.forVersion !== this.version) { this.worker?.terminate(); this.worker = null; }
    if (this.profilesFor !== this.version && this.profilesAsked !== undefined && this.profilesAsked !== this.version) { this.profileWorker?.terminate(); this.profileWorker = null; }
    const onProfiles = (e: MessageEvent<FlightReply | ProfilesReply>): boolean => {
      if (!('type' in e.data) || e.data.type !== 'profiles') return false;
      if (e.data.forVersion === this.version) { this.profiles = e.data.profiles; this.profilesFor = e.data.forVersion; this.notify(); this.askRemedies(); }
      return true;
    };
    if (!this.profileWorker) {
      this.profileWorker = new Worker(new URL('./journey.worker.ts', import.meta.url), { type: 'module' });
      this.profileWorker.onmessage = (e: MessageEvent<FlightReply | ProfilesReply | RemediesReply>) => {
        if ('type' in e.data && e.data.type === 'remedies') {
          if (e.data.key === this.remediesKeyNow()) { this.remedies = e.data.remedies; this.remediesKey = e.data.key; this.notify(); }
          return;
        }
        onProfiles(e as MessageEvent<FlightReply | ProfilesReply>);
      };
    }
    if (!this.worker) {
      this.worker = new Worker(new URL('./journey.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e: MessageEvent<FlightReply | ProfilesReply>) => {
        if (onProfiles(e)) return;
        if (e.data.forVersion !== this.kernelFor) return;
        const r = e.data as FlightReply;
        this.kernel = r.error ? { state: 'failed', error: r.error, forVersion: r.forVersion } : { state: 'done', reply: r, forVersion: r.forVersion };
        this.notify();
        this.askRemedies();
      };
      this.worker.onerror = (e) => { this.kernel = { state: 'failed', error: e.message, forVersion: this.kernelFor }; this.notify(); };
    }
    this.kernelFor = this.version;
    this.kernel = { state: 'flying', forVersion: this.version };
    this.worker.postMessage({ journey: this.journey, named: this.named, forVersion: this.version } satisfies FlightRequest);
    // And each leg's window profile, for the plotting table's strips and lamps.
    this.profileWorker.postMessage({ type: 'profiles', journey: this.journey, named: this.named, forVersion: this.version } satisfies FlightRequest);
    this.profilesAsked = this.version;
    this.notify();
  }
  private kernelFor = -1;
  // Each leg's cheapest delta-v by departure date (feasibility.js), from the
  // worker, for the version it was asked for.
  profiles: (LegProfile | null)[] = [];
  profilesFor = -1;
  private profilesAsked: number | undefined = undefined;
  // The plotting table (plot-table.tsx): open or not, kept here so the
  // PLANNER tab can open it and App can show it without passing props.
  plotOpen = typeof location !== 'undefined' && location.hash === '#plot';
  setPlotOpen(on: boolean): void {
    this.plotOpen = on;
    // The state is kept: the phone sheet marks its history entry there (sheet.tsx).
    try { history.replaceState(history.state, '', on ? '#plot' : location.pathname + location.search); } catch { /* not in a page */ }
    this.notify();
  }
  // The rocket the STACK station sizes (staging.js), kept here so GO reads it.
  vehicle: Vehicle = { payload: 1000, booster: 'storable', upper: 'hydrolox', isp1: null, isp2: null, eps1: 0.1, eps2: 0.1, n: null };
  setVehicle(patch: Partial<Vehicle>): void { this.vehicle = { ...this.vehicle, ...patch }; this.notify(); }
  // A ?plan= link: the porkchop to open and compute in the table.
  autoPlan: string | null = null;
  // The ship's delta-v budget from the parking orbit on (km/s), for the lamps.
  budget = 8;
  setBudget(b: number): void { this.budget = b; this.notify(); this.askRemedies(); }

  // What to change where the GO board reads NO GO (remedies.js), worked out
  // in the profiles' worker once the profiles and the kernel's flight are
  // in for this version (about a second and a half for a moon of Jupiter:
  // each option is the journey solved again). Asked again when the budget
  // changes. The key names the state they were worked out for.
  remedies: Remedies | null = null;
  private remediesKey = '';
  private remediesAsked = '';
  private remediesKeyNow(): string | null {
    const k = this.kernel;
    if (this.profilesFor !== this.version || (k.state !== 'done' && k.state !== 'failed') || k.forVersion !== this.version) return null;
    return `${this.version}|${this.budget}|${k.state}`;
  }
  // The options for the journey as it stands, or null while they are being
  // worked out (or there is nothing to work them out from).
  remediesNow(): Remedies | null { const key = this.remediesKeyNow(); return key && key === this.remediesKey ? this.remedies : null; }
  private askRemedies(): void {
    const key = this.remediesKeyNow();
    if (!key || key === this.remediesAsked || !this.profileWorker) return;
    this.remediesAsked = key;
    const r = this.kernel.state === 'done' ? this.kernel.reply : null;
    this.profileWorker.postMessage({ type: 'remedies', journey: this.journey, named: this.named, key, budget: this.budget, profiles: this.profiles, flight: r ? { impact: r.impact, arrivals: r.arrivals, correctionsDv: r.correctionsDv } : null } satisfies RemediesRequest);
  }

  dispose(): void { this.worker?.terminate(); this.worker = null; this.profileWorker?.terminate(); this.profileWorker = null; }

  // The frame the whole journey is drawn and flown about: the Sun, unless
  // every leg stays about one planet (Earth and the Moon).
  frame(): string {
    const c = new Set(this.solution.legs.map((l) => l.central));
    return c.size === 1 ? [...c][0] : 'sun';
  }

  // For the scene: arcs and burn places about their central bodies
  // (ecliptic km), and the kernel's flown path about the journey's frame.
  view(): JourneyView | null {
    if (!this.journey.waypoints.length) return null;
    if (this.views) return this.views;
    const p = journeyPath(this.solution as never) as { arcs: JourneyArcView[]; marks: JourneyMarkView[] };
    let flown: JourneyView['flown'] = null;
    const r = this.kernel.state === 'done' && this.kernel.forVersion === this.version ? this.kernel.reply : null;
    if (r) flown = { central: r.frame, pts: r.pathEcl as V3[] };
    this.views = { version: this.version, arcs: p.arcs, marks: p.marks, flown, selected: this.selected };
    return this.views;
  }

  // A one-line name for the journey ("Earth – Venus – Jupiter").
  title(): string { return [this.journey.start.body, ...this.journey.waypoints.map((w) => w.body)].map((k) => { try { return bodyInfo(k).name; } catch { return k; } }).join(' – '); }
  dates(): string { return `${iso(this.solution.startMs)} to ${iso(this.solution.endMs)}`; }
}

export function useJourney(s: JourneyStore): { version: number; tick: number } {
  return useSyncExternalStore(s.subscribe, () => s.snapshot);
}
