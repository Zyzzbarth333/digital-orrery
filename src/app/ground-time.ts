// src/app/ground-time.ts
//
// The ground view's times (docs/frontend/ground-view.md): every time is
// shown in this device's own zone, by the browser's Intl.DateTimeFormat,
// with UTC beside it. There is no time-zone map, so a place far away shows
// the visitor's zone, not its own. Also the twilight stage of the Sun's
// altitude, and the night about a time: from the Sun's going down through
// -18 deg (astronomical dusk) to its coming up through it (dawn).

// Formatters are built once (each new one costs a locale lookup), in the
// device's zone and in UTC, to the minute.
const LOCAL = new Intl.DateTimeFormat('en-AU', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short' });
const UTC = new Intl.DateTimeFormat('en-AU', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' });
const DAY = new Intl.DateTimeFormat('en-AU', { weekday: 'short', day: 'numeric', month: 'short' });
const UTC_DAY = new Intl.DateTimeFormat('en-AU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

const part = (parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';

/**
 * A UTC instant as this device's clock reads it ("21:00", its zone "AEST"
 * or "GMT+10"), and in UTC ("11:00"), each to the minute.
 */
export function fmtBoth(utcMs: number): { local: string; utc: string; zone: string } {
  const d = new Date(utcMs), l = LOCAL.formatToParts(d), u = UTC.formatToParts(d);
  return { local: `${part(l, 'hour')}:${part(l, 'minute')}`, utc: `${part(u, 'hour')}:${part(u, 'minute')}`, zone: part(l, 'timeZoneName') || 'local' };
}

/** The date in this device's zone: "Tue 10 Nov". */
export const localDay = (utcMs: number): string => DAY.format(new Date(utcMs));

/**
 * The date in UTC: "Mon 9 Nov".
 * @public: ground-time.test.mjs loads it through Vite's module runner.
 */
export const utcDay = (utcMs: number): string => UTC_DAY.format(new Date(utcMs));

/**
 * A readout's date line: the date in this device's zone, then the time in
 * UTC, with the UTC date beside it where that is another day: "Tue 10 Nov ·
 * 02:00 UTC", or in Brisbane "Tue 10 Nov · Mon 9 Nov 14:50 UTC".
 */
export function dayAndUtc(utcMs: number): string {
  const local = localDay(utcMs), utc = utcDay(utcMs);
  return `${local} · ${utc === local ? '' : `${utc} `}${fmtBoth(utcMs).utc} UTC`;
}

// The stages of twilight by the Sun's true altitude, each from its lower
// edge (deg): the dome's stages (groundView.ts).
const STAGES: readonly [number, string][] = [[0, 'Day'], [-6, 'Civil twilight'], [-12, 'Nautical twilight'], [-18, 'Astronomical twilight']];

/** The twilight stage of the Sun's true altitude (deg): Night below -18. */
export function twilightStage(sunAltDeg: number): string {
  return STAGES.find(([from]) => sunAltDeg >= from)?.[1] ?? 'Night';
}

// The night's edges, deepest first: astronomical (-18 deg), nautical and
// civil dusk, and sunset (the Sun's centre 50' under the horizon: its
// upper limb on the refracted horizon). Where the Sun never sinks to one,
// the night is taken at the next.
const NIGHT_LEVELS = [-18, -12, -6, -0.8333];
const STEP_MS = 600e3, SPAN = 144;      // sampled every 10 minutes, a day either side
const TOL_MS = 1e3;

/**
 * The night `t` is in, or else the next: from the Sun going down through
 * a level to its coming up through it, found from its true altitude
 * sunAltAt(utcMs), deg. The level is -18 deg (astronomical dusk to dawn)
 * where the Sun sinks that far within a day of t, else the deepest of
 * -12, -6 and -0.8333 it reaches. A Sun under -18 deg a whole day either
 * side gives the next 24 hours; one that never sets, null. Sampled every
 * 10 minutes and bisected to a second, so a dip under a level of less than
 * 10 minutes is missed. The ground view reads it through nightKeeper.
 * @public: ground-time.test.mjs loads it through Vite's module runner.
 */
export function nightOf(sunAltAt: (utcMs: number) => number, t: number): { from: number; to: number; level: number } | null {
  const ts: number[] = [], hs: number[] = [];
  for (let k = -SPAN; k <= SPAN; k++) { ts.push(t + k * STEP_MS); hs.push(sunAltAt(t + k * STEP_MS)); }
  const last = hs.length - 1;
  // Where the Sun crosses level between samples k and k + 1, to a second.
  const edge = (k: number, level: number): number => {
    let a = ts[k], b = ts[k + 1];
    const down = hs[k] >= level;
    while (b - a > TOL_MS) {
      const m = (a + b) / 2;
      if ((sunAltAt(m) >= level) === down) a = m; else b = m;
    }
    return (a + b) / 2;
  };
  for (const level of NIGHT_LEVELS) {
    const below = (k: number) => hs[k] < level;
    const dusk = (k: number) => !below(k) && below(k + 1), dawn = (k: number) => below(k) && !below(k + 1);
    let from = -1, to = -1;
    if (below(SPAN)) {
      for (let k = SPAN - 1; k >= 0 && from < 0; k--) if (dusk(k)) from = k;
      for (let k = SPAN; k < last && to < 0; k++) if (dawn(k)) to = k;
      if (from < 0 && to < 0) return { from: t, to: t + SPAN * STEP_MS, level };
    } else {
      for (let k = SPAN; k < last && from < 0; k++) if (dusk(k)) from = k;
      if (from < 0) continue;
      for (let k = from + 1; k < last && to < 0; k++) if (dawn(k)) to = k;
    }
    return { from: from < 0 ? ts[0] : edge(from, level), to: to < 0 ? ts[last] : edge(to, level), level };
  }
  return null;
}

type Night = { from: number; to: number; level: number };
const DAY_MS = 24 * 3600e3, NO_NIGHT_MS = 6 * 3600e3;

/**
 * nightOf, held: the night about t, worked out again only when t leaves
 * the span that gives it (a few hundred positions of the Sun each time).
 * That span is the night itself and the day before its dusk back to the
 * dawn before: within a day of this dawn, with the Sun above the night's
 * level. A time earlier in the night before, as when the clock goes back,
 * is worked out afresh. A Sun that never sets is held for 6 hours either way.
 */
export function nightKeeper(sunAltAt: (utcMs: number) => number): (t: number) => Night | null {
  let held: { t: number; night: Night | null } | null = null;
  const gives = (n: Night, t: number) => t <= n.to && (t >= n.from || (t > n.to - DAY_MS && sunAltAt(t) >= n.level));
  return (t) => {
    const h = held;
    if (h && (h.night ? gives(h.night, t) : Math.abs(t - h.t) < NO_NIGHT_MS)) return h.night;
    const night = nightOf(sunAltAt, t);
    held = { t, night };
    return night;
  };
}
