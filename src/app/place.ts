// src/app/place.ts
//
// The visitor's place on the Earth, kept on this device: the satellite
// plate's passes are worked out over it (satellite-passes.tsx), and the
// ground view stands there (OrreryScene.standAt). It is kept in this
// browser's localStorage and goes nowhere else; a ?ground= link shows its
// own place for that visit and never overwrites the kept one
// (docs/frontend/ground-view.md).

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
// storage is off or refuses.
export function loadPlace(): Place {
  try {
    const p = JSON.parse(localStorage.getItem(PLACE_KEY) ?? 'null');
    if (p && validPlace(p)) return { lat: p.lat, lon: p.lon, heightM: p.heightM };
  } catch { /* storage off or unreadable: the default */ }
  return GREENWICH;
}

export function savePlace(p: Place): void {
  try { localStorage.setItem(PLACE_KEY, JSON.stringify(p)); } catch { /* storage off: not kept */ }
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
