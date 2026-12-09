// src/app/whats-up.tsx
//
// "What's up tonight" (docs/frontend/ground-view.md), the plate's first tab
// on the ground: the place (the browser's location, typed latitude and
// longitude, or a place picked in the chart view), the night about the
// clock (astronomical dusk to dawn, found from the Sun's altitude), and
// what rises above 10 deg in it: the planets, the Moon, the sky
// catalogue's stars brighter than magnitude 1.5 (observer.js tonight), and
// the ISS's visible passes (passes.js findPasses). Every time is in this
// device's zone with UTC beside it (ground-time.ts). Choosing a row turns
// the view to it, as the rail does on the ground (OrreryScene.aimGroundAt).
// While the clock runs at a day a second or faster, the tab holds its night.
// Also the positions the ground's readouts share: a body's place as the
// Earth's centre sees it (geoEqjAt) and the Sun's altitude (sunAltAt).

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Body as AeBody, Illumination } from 'astronomy-engine';
import { useClockValue, type ClockState, type SimClock } from './clock';
import { fmtBoth, nightKeeper } from './ground-time';
import { placeLabel, requestPlace, savePlace, validPlace, type Place } from './place';
import { Readout, type Row } from './readout';
import { usePeek } from './peek';
import { BODY_BY_KEY, isBary, type BodyKey, type FocusKey } from '../scene/catalogue';
import { baryState, bodyState } from '../scene/OrreryScene';
import { starTitle } from '../scene/skyCatalogue';
import type { SkyCatalogue, SkyLayer } from '../scene/skyLayer';
import { topocentric, tonight } from '@digital-orrery/physics/observer.js';
import { eclToEqj, fromDe442 } from '@digital-orrery/physics/ephemeris.js';
import { findPasses } from '@digital-orrery/physics/passes.js';
import type { satrecOf } from '@digital-orrery/physics/satellites.js';
import type { siteOf } from '@digital-orrery/physics/site.js';

type Site = ReturnType<typeof siteOf>;
type Vec3 = [number, number, number];
const HOUR = 3600e3, DAY = 24 * HOUR, DEG = Math.PI / 180;

/**
 * A body's or barycentre's place as the Earth's centre sees it, ICRF km,
 * at a UTC time: the scene's own positions (bodyState.ts), geometric, as
 * the ground view aims at them.
 */
export function geoEqjAt(key: FocusKey): (utcMs: number) => number[] {
  return (t) => {
    const d = new Date(t), e = bodyState('earth', d).r;
    const r = isBary(key) ? baryState(key, d).r : bodyState(key, d).r;
    return eclToEqj([r[0] - e[0], r[1] - e[1], r[2] - e[2]] as Vec3);
  };
}

/** The Sun's true altitude (deg) at a site, by UTC time. */
export function sunAltAt(site: Site): (utcMs: number) => number {
  const sun = geoEqjAt('sun');
  return (t) => topocentric(site, t, sun(t)).trueAltDeg;
}

// The night about the clock at a site, held while the clock stays in the
// span that gives it (ground-time.ts nightKeeper), one site at a time.
let keeper: { key: string; at: ReturnType<typeof nightKeeper> } | null = null;
function nightAbout(site: Site, t: number) {
  const key = `${site.latDeg},${site.lonDeg}`;
  if (keeper?.key !== key) keeper = { key, at: nightKeeper(sunAltAt(site)) };
  return keeper.at(t);
}

// At a day a second or faster the night moves on every second, and working
// it out again (its edges, the list and the ISS's passes: about a tenth of
// a second on the main thread) would stall the frame each time: the tab
// holds the night it has, and says so.
const HOLD_RATE = 86400;
const holding = (s: ClockState) => s.playing && Math.abs(s.rate) >= HOLD_RATE;

// The night's edges by the level the Sun sinks to (ground-time.ts nightOf).
const EDGES: Record<number, [string, string]> = {
  [-18]: ['Astronomical dusk', 'Dawn'], [-12]: ['Nautical dusk', 'Nautical dawn'],
  [-6]: ['Civil dusk', 'Civil dawn'], [-0.8333]: ['Sunset', 'Sunrise'],
};

// The planets and the Moon in the list, with astronomy-engine's bodies for
// their magnitudes.
const BODIES: [BodyKey, AeBody][] = [
  ['moon', AeBody.Moon], ['mercury', AeBody.Mercury], ['venus', AeBody.Venus], ['mars', AeBody.Mars],
  ['jupiter', AeBody.Jupiter], ['saturn', AeBody.Saturn], ['uranus', AeBody.Uranus], ['neptune', AeBody.Neptune],
];
const BRIGHT_MAG = 1.5, MIN_ALT_DEG = 10, STAR_KM = 1e12;

// The catalogue's stars brighter than magnitude 1.5, each at its place
// 1e12 km out (ICRS, as J2000), as groundAim.ts puts a star.
function brightStars(sky: SkyLayer, cat: SkyCatalogue): { key: string; name: string; posAt: () => number[]; mag: number }[] {
  const out = [];
  for (let i = 0; i < cat.info.n; i++) {
    const mag = sky.magOf(i);
    if (!(mag < BRIGHT_MAG)) continue;
    const ra = cat.info.ra[i] * DEG, dec = cat.info.dec[i] * DEG;
    const p = [STAR_KM * Math.cos(dec) * Math.cos(ra), STAR_KM * Math.cos(dec) * Math.sin(ra), STAR_KM * Math.sin(dec)];
    out.push({ key: `star:${i}`, name: starTitle(cat.names.get(i), cat.info.hip[i]), posAt: () => p, mag });
  }
  return out;
}

type IssSat = ReturnType<typeof satrecOf>;
export type TonightPick = { body: (k: BodyKey) => void; star: (index: number) => void; iss: (riseMs: number) => void };

// "21:40", its zone "AEST", and "11:40" UTC.
const at = fmtBoth;
const signed = (m: number) => (m < 0 ? `−${(-m).toFixed(1)}` : m.toFixed(1));

/**
 * The plate's "Tonight" tab. place: where the view stands; site: its eye
 * (GroundView.eyeSite); onStand: stand at a new place; iss: the ISS's
 * element set once the active satellites are in, or null (onSats switches
 * them on).
 */
export function WhatsUp({ clock, place, site, sky, iss, onSats, onStand, pick }: {
  clock: SimClock; place: Place; site: Site; sky: SkyLayer; iss: IssSat | null; onSats: () => void;
  onStand: (p: Place) => void; pick: TonightPick;
}) {
  // The clock's minute, or null while it runs at a day a second or faster:
  // then the night shown is held (a new place still gets its own).
  const minute = useClockValue(clock, (s) => (holding(s) ? null : Math.floor(s.timeMs / 60e3)));
  const held = minute === null;
  const kept = useRef<{ site: Site; night: ReturnType<typeof nightAbout> } | null>(null);
  const night = held && kept.current?.site === site ? kept.current.night : nightAbout(site, held ? clock.snapshot.timeMs : minute * 60e3);
  kept.current = { site, night };
  // The sky catalogue (2.95 MB), fetched for the stars' names and places,
  // once the point layer's magnitudes are in too (each loads on its own).
  const [cat, setCat] = useState<SkyCatalogue | null>(() => (Number.isNaN(sky.magOf(0)) ? null : sky.ready));
  useEffect(() => {
    let on = true;
    void Promise.all([sky.load(), sky.starsReady]).then(([c]) => { if (on) setCat(c); }, () => {});
    return () => { on = false; };
  }, [sky]);

  const list = useMemo(() => {
    if (!night) return [];
    const mid = new Date((night.from + night.to) / 2);
    const items = BODIES.map(([k, ae]) => ({
      key: k, name: BODY_BY_KEY[k].name, posAt: geoEqjAt(k), mag: Illumination(ae, mid).mag,
      semiDiameterDeg: k === 'moon' ? 0.259 : 0,
    }));
    return tonight(site, [night.from, night.to], [...items, ...(cat ? brightStars(sky, cat) : [])], MIN_ALT_DEG);
  }, [site, night, cat, sky]);

  // The ISS's passes it can be seen on, from six hours before dusk to six
  // after dawn (a visible pass needs the Sun 6 deg down, so these are the
  // evening's and the morning's twilight passes too).
  const passes = useMemo(() => {
    if (!iss || !night) return null;
    const from = night.from - 6 * HOUR, all = findPasses(iss, site, from, { days: (night.to + 6 * HOUR - from) / DAY });
    return { seen: all.filter((p) => p.kind === 'visible' && p.visible), other: all.filter((p) => p.kind !== 'visible').length };
  }, [iss, site, night]);

  const label = night ? EDGES[night.level] ?? EDGES[-18] : null;
  const edge = (name: string, t: number): Row => {
    const f = at(t);
    return { label: name, value: f.local, unit: f.zone, alt: `${f.utc} UTC`, src: fromDe442('earth', new Date(t)) ? 'DE442' : 'AE', derived: true, info: 'ground-night' };
  };
  const nightRows: Row[] = night && label ? [edge(label[0], night.from), edge(label[1], night.to)] : [];
  usePeek(nightRows);

  return (
    <div className="tab-body whats-up">
      <div className="plate-head">
        <h2>What&apos;s up</h2>
        <p className="engraved">{placeLabel(place)}</p>
      </div>
      <PlaceForm place={place} onStand={onStand} />
      <h3 className="strip split"><span>The night</span><span>{night && night.level !== -18 ? 'no astronomical night' : 'Sun 18° down'}</span></h3>
      {night ? <Readout rows={nightRows} /> : <p className="status">The Sun does not set here tonight</p>}
      {held && <p className="status">Held while the clock runs at 1 d/s or faster</p>}
      <h3 className="strip split"><span>What&apos;s up</span><span>above {MIN_ALT_DEG}°</span></h3>
      {night && (list.length ? (
        <ul className="tonight-list">
          {list.map((r) => {
            const hi = at(r.maxAtMs), rise = r.riseMs === null ? null : at(r.riseMs), set = r.setMs === null ? null : at(r.setMs);
            const star = r.key.startsWith('star:');
            return (
              <li key={r.key}>
                <button type="button" className="tonight-row" title={`Turn the view to ${r.name}`}
                  onClick={() => (star ? pick.star(Number(r.key.slice(5))) : pick.body(r.key as BodyKey))}>
                  <span className="name">{r.name}</span>
                  <span className="mag">{r.mag === undefined ? '' : `mag ${signed(r.mag)}`}</span>
                  <span className="when">{rise ? `rises ${rise.local}` : 'up at dusk'} · high {r.maxAltDeg.toFixed(0)}° {hi.local} · {set ? `sets ${set.local}` : 'up at dawn'}</span>
                  <span className="utc">UTC {rise ? `${rise.utc} · ` : ''}{hi.utc}{set ? ` · ${set.utc}` : ''}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : <p className="status">Nothing above 10° tonight</p>)}
      {night && !cat && <p className="status">Loading the bright stars…</p>}
      <h3 className="strip split"><span>The ISS</span><span>visible passes</span></h3>
      {!iss ? (
        <div className="keys-row wrap">
          <button type="button" className="key small" onClick={onSats} title="Switch on the active satellites (2.5 MB), which the ISS's passes are worked out from">Show satellites</button>
          <span className="hint">Its passes need the active satellites</span>
        </div>
      ) : !night || !passes ? null : passes.seen.length ? (
        <ul className="tonight-list">
          {passes.seen.map((p) => {
            const v = p.visible!, a = at(v.from.t), b = at(v.to.t);
            return (
              <li key={p.peak.t}>
                <button type="button" className="tonight-row" title="Set the clock to a minute before it rises, and look where it comes up"
                  onClick={() => pick.iss(p.rise?.t ?? v.from.t)}>
                  <span className="name">ISS</span>
                  <span className="mag">max {p.peak.elDeg.toFixed(0)}°</span>
                  <span className="when">seen {a.local}–{b.local} {a.zone}</span>
                  <span className="utc">UTC {a.utc}–{b.utc}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : <p className="status">No visible pass tonight{passes.other ? ` (${passes.other} by day or in shadow)` : ''}</p>}
      <div className="plate-notes">
        <p>Times in this device&apos;s zone, with UTC: there is no map of time zones, so a place far away shows yours. Rise and set within the night; &quot;high&quot; is the highest true altitude. Positions are geometric + refraction. Choose one to turn the view to it.</p>
      </div>
    </div>
  );
}

// The place: the browser's location (asked only on the click), or a typed
// latitude and longitude; either becomes the kept place and the view moves
// there. A refusal or an error leaves the place as it was and says why.
function PlaceForm({ place, onStand }: { place: Place; onStand: (p: Place) => void }) {
  const [draft, setDraft] = useState({ lat: String(place.lat), lon: String(place.lon) });
  const [said, setSaid] = useState<{ text: string; bad: boolean } | null>(null);
  // A place set elsewhere (a fix, the chart, a link) shows in the fields.
  useEffect(() => { setDraft({ lat: String(place.lat), lon: String(place.lon) }); }, [place.lat, place.lon]);
  const typed = { lat: Number(draft.lat), lon: Number(draft.lon), heightM: 0 };
  const ok = draft.lat.trim() !== '' && draft.lon.trim() !== '' && validPlace(typed);
  const bad = (k: 'lat' | 'lon') => { const n = Number(draft[k]); return !draft[k].trim() || !Number.isFinite(n) || (k === 'lat' ? Math.abs(n) > 90 : n < -180 || n > 360); };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ok) { setSaid({ text: 'Not placed: a latitude from −90 to 90 and a longitude from −180 to 360', bad: true }); return; }
    savePlace(typed);
    onStand(typed);
    setSaid({ text: `Standing at ${placeLabel(typed)}`, bad: false });
  };
  const locate = async () => {
    setSaid({ text: 'Asking the browser…', bad: false });
    const r = await requestPlace(typeof navigator !== 'undefined' && 'geolocation' in navigator ? navigator.geolocation : undefined);
    if ('place' in r) { onStand(r.place); setSaid({ text: r.said, bad: false }); }
    else setSaid({ text: `${r.error}; still at ${placeLabel(place)}`, bad: true });
  };
  return (
    <form className="ground-place" onSubmit={submit} aria-label="The place">
      <div className="keys-row wrap">
        <button type="button" className="key small" onClick={() => void locate()} title="Ask the browser where you are. It stays in this browser: nothing is sent anywhere">Use my location</button>
      </div>
      <div className="place-grid two">
        <label className="num"><span className="engraved" title="Geodetic latitude, north positive">Latitude</span>
          <input className="input" type="number" step="any" min={-90} max={90} aria-invalid={bad('lat')} value={draft.lat} onChange={(e) => setDraft({ ...draft, lat: e.target.value })} /><span className="unit">°N</span>
        </label>
        <label className="num"><span className="engraved" title="Longitude, east positive">Longitude</span>
          <input className="input" type="number" step="any" min={-180} max={360} aria-invalid={bad('lon')} value={draft.lon} onChange={(e) => setDraft({ ...draft, lon: e.target.value })} /><span className="unit">°E</span>
        </label>
      </div>
      <div className="keys-row wrap">
        <button type="submit" className="key small" title="Stand at the latitude and longitude typed, on the ellipsoid, and keep it as your place">Stand here</button>
      </div>
      <p className={`hint place-said${said?.bad ? ' bad' : ''}`} role="status">{said?.text ?? ''}</p>
    </form>
  );
}
