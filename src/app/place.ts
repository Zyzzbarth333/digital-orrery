// src/app/place.ts
//
// The visitor's place on the Earth, kept on this device: the satellite
// plate's passes are worked out over it (satellite-passes.tsx), and the
// ground view stands there (OrreryScene.standAt). It is kept in this
// browser's localStorage and goes nowhere else; a ?ground= link shows its
// own place for that visit and never overwrites the kept one
// (docs/frontend/ground-view.md). The plates that show it share one copy
// (keptPlace, onPlace), so a place set in one shows in the others. The
// browser's location is asked for only when the visitor asks
// (requestPlace).

export type Place = { lat: number; lon: number; heightM: number };

const PLACE_KEY = 'orrery.passes.place';

// The Royal Observatory, Greenwich, until a place is given.
/** @public: place.test.mjs loads it through Vite's module runner. */
export const GREENWICH: Place = { lat: 51.4769, lon: -0.0005, heightM: 46 };

// Geodetic latitude (deg), longitude east (deg) and height above the
// WGS-84 ellipsoid (m), each in range.
export function validPlace(p: Place): boolean {
  return Number.isFinite(p.lat) && Math.abs(p.lat) <= 90 && Number.isFinite(p.lon) && p.lon >= -180 && p.lon <= 360
    && Number.isFinite(p.heightM) && p.heightM >= -500 && p.heightM <= 9000;
}

// The kept place, or Greenwich when none is kept, it is out of range, or
// storage is off or refuses. The plates read it through keptPlace.
/** @public: place.test.mjs loads it through Vite's module runner. */
export function loadPlace(): Place {
  try {
    const p = JSON.parse(localStorage.getItem(PLACE_KEY) ?? 'null');
    if (p && validPlace(p)) return { lat: p.lat, lon: p.lon, heightM: p.heightM };
  } catch { /* storage off or unreadable: the default */ }
  return GREENWICH;
}

// The kept place as the plates share it: read from storage once, then
// held (the same object until it changes, as useSyncExternalStore needs).
let held: Place | null = null;
const listeners = new Set<() => void>();
export function keptPlace(): Place { return (held ??= loadPlace()); }
export function onPlace(f: () => void): () => void { listeners.add(f); return () => { listeners.delete(f); }; }

// Keep a place: in storage, and for every plate showing it.
export function savePlace(p: Place): void {
  held = { lat: p.lat, lon: p.lon, heightM: p.heightM };
  try { localStorage.setItem(PLACE_KEY, JSON.stringify(held)); } catch { /* storage off: not kept */ }
  for (const f of listeners) f();
}

// Why the browser gave no place, by GeolocationPositionError's code.
const NOT_PLACED: Record<number, string> = {
  1: 'Not placed: location was refused (the browser or its settings)',
  2: 'Not placed: the browser could not find where you are',
  3: 'Not placed: the browser took too long to find you',
};

/**
 * Ask the browser where the visitor is, on their click (never before):
 * the fix, to 4 decimal places (11 m), becomes the kept place, its height
 * the browser's or, if it gives none, the kept one's. A refusal or an
 * error leaves the kept place as it was and says why. said: what to tell
 * the visitor on a fix.
 */
export function requestPlace(geo: Geolocation | undefined): Promise<{ place: Place; said: string } | { error: string }> {
  if (!geo) return Promise.resolve({ error: 'Not placed: this browser has no location' });
  return new Promise((done) => {
    geo.getCurrentPosition((pos) => {
      const c = pos.coords;
      const p = { lat: Number(c.latitude.toFixed(4)), lon: Number(c.longitude.toFixed(4)), heightM: c.altitude == null ? keptPlace().heightM : Math.round(c.altitude) };
      if (!validPlace(p)) { done({ error: 'Not placed: the browser gave a place out of range' }); return; }
      savePlace(p);
      done({ place: p, said: c.altitude == null ? 'Placed; the browser gave no height' : 'Placed' });
    }, (err) => done({ error: NOT_PLACED[err.code] ?? `Not placed: ${err.message || 'the browser gave no reason'}` }),
    { enableHighAccuracy: false, timeout: 15000, maximumAge: 600e3 });
  });
}

// A ?ground= link's place: 'lat,lon' (on the ellipsoid) or
// 'lat,lon,heightM', each field a number in range; null for anything else.
export function parseGroundParam(q: string | null): Place | null {
  const f = (q ?? '').split(',');
  if (f.length < 2 || f.length > 3 || f.some((x) => !x.trim())) return null;
  const [lat, lon, heightM = 0] = f.map(Number);
  const p = { lat, lon, heightM };
  return validPlace(p) ? p : null;
}

// "27.4698° S, 153.0251° E": the place as the plates write it.
export function placeLabel(p: Place): string {
  const lon = ((p.lon + 540) % 360) - 180;
  return `${Math.abs(p.lat).toFixed(4)}° ${p.lat < 0 ? 'S' : 'N'}, ${Math.abs(lon).toFixed(4)}° ${lon < 0 ? 'W' : 'E'}`;
}
