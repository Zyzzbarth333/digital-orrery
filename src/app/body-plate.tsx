// src/app/body-plate.tsx
//
// The right-hand plate (Plate), and in it the data of the body (DataPlate)
// or barycentre (BaryPlate) in view; the other plates have files of their
// own. Every readout carries its source (the provenance column): a solid
// tag for data, a dashed one for values derived here. Numbers are re-read
// from the ephemeris at most ten times a second. On the ground the plate
// has two tabs: "What's up tonight" (whats-up.tsx) and the data, which
// starts with where the chosen one is in the place's sky (SkyHere).

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { dailyEarthInfo } from '../scene/clouds';
import { cloudsRow } from './clouds-row';
import { marsDustInfo } from '../scene/marsDust';
import { dustRow } from './dust-row';
import { useClock, type SimClock } from './clock';
import { BARY_BY_KEY, BODY_BY_KEY, isBary, type BaryKey, type BodyKey, type FocusKey, type MoonKey } from '../scene/catalogue';
import { moonSource, moonKernel } from '@digital-orrery/physics/moons.js';
import { baryState, bodyState, type Frame } from '../scene/OrreryScene';
import { baryGm } from '@digital-orrery/physics/barycentres.js';
import { MU_SUN } from '@digital-orrery/physics/bodies.js';
import { ROTATION } from '@digital-orrery/physics/pck.data.js';
import { helioStateEcl, fromDe442 } from '@digital-orrery/physics/ephemeris.js';
import { PlateBody, Readout, fmtGroup, sig10, type Row } from './readout';
import { keptPlace, onPlace, placeLabel } from './place';
import { dayAndUtc, fmtBoth, localDay } from './ground-time';
import { geoEqjAt } from './whats-up';
import { airmass, riseTransitSet, topocentric } from '@digital-orrery/physics/observer.js';
import type { siteOf } from '@digital-orrery/physics/site.js';
import { SmallBodyPlate } from './small-body-plate';
import type { Named } from '../scene/smallBodies';
import { IrregularMoonPlate } from './irregular-moon-plate';
import type { IrregularMoon } from '../scene/irregularMoons';
import { siderealDays, obliquity, solarDays, density, escapeSpeed, sunRotationDays, galacticYears } from '@digital-orrery/physics/bodyfacts.js';
import { byLabel } from './peek';
import { norm, sub } from '@digital-orrery/physics/vec.js';
import { AU_KM, C_KM_S } from '@digital-orrery/physics/constants.js';


// A moon's motion row: JPL's satellite ephemeris where its system's table
// for the year is loaded, else the fallback the catalogue names.
function moonRow(key: MoonKey, date: Date, fallback: string): Row {
  const src = moonSource(key, date);
  if (src === 'table') return { label: 'Motion', value: 'Ephemeris', alt: 'about its planet, on rails', src: 'JPL', info: 'moon-orbit', detail: `JPL ${moonKernel(key)}, within 1 km` };
  return { label: 'Motion', value: 'Mean orbit', alt: 'about its planet, on rails', src: src === 'theory' ? 'AE' : 'JPL', info: 'moon-orbit', detail: fallback };
}

// The right-hand plate: the data of the body in view. Missions, the
// planner and the rocket moved to the flight console (console.tsx).
// covered: the flight console lies over the plate (up to 1680 px wide), so
// it leaves the tab order and stops re-rendering.
// sat: the satellite plate (satellite-plate.tsx), when one is in view.
// onStand: the Earth's STAND HERE key (OrreryScene.standAt).
// ground: on the ground, the eye's site (GroundView.eyeSite), where what
// was last chosen is in its sky (OrreryScene.groundTargetSky) and the way
// off to it (FLY THERE; none for a star).
// tonight: on the ground, the "What's up tonight" tab (whats-up.tsx);
// tab and onTab: which tab shows, kept by the app (a choice shows the data).
type Site = ReturnType<typeof siteOf>;
type SkyNow = { azDeg: number; trueAltDeg: number; apparentAltDeg: number };
export type GroundSky = { site: Site; sky: () => SkyNow | null; onFly: (() => void) | null };
export type PlateTab = 'tonight' | 'data';
export function Plate({ clock, focus, frame = 'sun', covered = false, small = null, sat = null, irregular = null, onStand, ground, tonight, tab = 'data', onTab }: { clock: SimClock; focus: FocusKey; frame?: Frame; covered?: boolean; small?: Named | null; sat?: ReactNode ; irregular?: IrregularMoon | null; onStand?: () => void; ground?: GroundSky; tonight?: ReactNode; tab?: PlateTab; onTab?: (t: PlateTab) => void }) {
  const [collapsed, setCollapsed] = useState(true);
  const shown = tonight ? tab : 'data';
  // A tab opens at its top (the plate, or on a phone the sheet, scrolls).
  const aside = useRef<HTMLElement>(null);
  useEffect(() => {
    const a = aside.current, sheet = a?.closest('.sheet-body');
    if (a) a.scrollTop = 0;
    if (sheet) sheet.scrollTop = 0;
  }, [shown]);
  return (
    <aside className="plate screw" ref={aside} aria-label="Target readouts" data-collapsed={collapsed} inert={covered || undefined}>
      <span className="pnl" aria-hidden="true">R1</span>
      <button className="key plate-toggle" onClick={() => setCollapsed(!collapsed)} aria-expanded={!collapsed}>{collapsed ? 'Show data' : 'Hide data'}</button>
      {/* Only the chosen tab's panel is drawn, so only its tab names it
          (aria-controls); the arrows move between tabs (arrow-groups.ts). */}
      {tonight && (
        <div className="tabs" role="tablist" aria-label="On the ground">
          {(['tonight', 'data'] as const).map((k) => (
            <button key={k} type="button" role="tab" id={`ptab-${k}`} aria-selected={shown === k} aria-controls={shown === k ? `ppanel-${k}` : undefined}
              className="key tab" onClick={() => onTab?.(k)}>{k === 'tonight' ? 'Tonight' : 'Data'}</button>
          ))}
        </div>
      )}
      <div className="tab-panel" {...(tonight ? { role: 'tabpanel', id: `ppanel-${shown}`, 'aria-labelledby': `ptab-${shown}` } : {})}>
        {!covered && (tonight && shown === 'tonight' ? tonight
          : irregular ? <><GroundStrip clock={clock} ground={ground} /><IrregularMoonPlate clock={clock} moon={irregular} /></>
          : sat ? <><GroundStrip clock={clock} ground={ground} />{sat}</>
          : small ? <><GroundStrip clock={clock} ground={ground} /><SmallBodyPlate clock={clock} body={small} /></>
          : isBary(focus) ? <BaryPlate clock={clock} bary={focus} frame={frame} ground={ground} /> : <DataPlate clock={clock} focus={focus} frame={frame} onStand={onStand} ground={ground} />)}
      </div>
    </aside>
  );
}

// A period as hours below two days, else days.
function period(days: number): { value: string; unit: string } {
  return days < 2 ? { value: (days * 24).toFixed(3), unit: 'h' } : { value: fmtGroup(days, 2), unit: 'd' };
}

// ----- On the ground: where it is in the place's sky -----
// The readout block (docs/frontend/ground-view.md, Readouts): its apparent
// altitude (geometric + refraction, Saemundsson) and true altitude, its
// azimuth and airmass (Kasten and Young), and, for a body, its rise,
// transit and set in the place's day (observer.js), each in this device's
// zone with UTC beside it, and the UTC date too where it is another day.
// Light time and aberration are left out (under 30 arcsec for the planets).
const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const deg = (d: number, dp = 2) => (d < 0 ? `−${(-d).toFixed(dp)}` : d.toFixed(dp));
type RiseSet = ReturnType<typeof riseTransitSet> & { day: number };

function skyRows(sky: SkyNow, src: string, rs: RiseSet | null): Row[] {
  const X = airmass(sky.apparentAltDeg);
  const rows: Row[] = [
    { label: 'Altitude', value: deg(sky.apparentAltDeg), unit: '°', alt: sky.apparentAltDeg < 0 ? 'apparent: below the horizon' : 'apparent: as seen, through the air', src: 'Saem.', derived: true, info: 'ground-alt' },
    { label: 'True altitude', value: deg(sky.trueAltDeg), unit: '°', alt: 'geometric, without the air', src, derived: true, info: 'ground-alt' },
    { label: 'Azimuth', value: sky.azDeg.toFixed(2), unit: '°', alt: `${COMPASS[Math.round(sky.azDeg / 22.5) % 16]}, clockwise from north`, src, derived: true, info: 'ground-az' },
    { label: 'Airmass', value: Number.isFinite(X) ? X.toFixed(X < 10 ? 2 : 1) : '—', alt: Number.isFinite(X) ? 'air looked through, 1 at the zenith' : 'below the horizon', src: 'K–Y', derived: true, info: 'ground-airmass' },
  ];
  if (!rs) return rows;
  const on = `on ${localDay(rs.day + 12 * 3600e3)}`;
  const when = (label: string, t: number | null, more = ''): Row => {
    if (t === null) return { label, value: '—', alt: `none in the day ${on}`, src, derived: true, info: 'ground-rise-set' };
    const f = fmtBoth(t);
    return { label, value: f.local, unit: f.zone, alt: `${dayAndUtc(t)}${more}`, src, derived: true, info: 'ground-rise-set' };
  };
  // The true altitude at transit: under the horizon for a body that never rises.
  const high = rs.maxAltDeg < 0 ? `, ${deg(rs.maxAltDeg, 1)}° (below the horizon)` : `, ${deg(rs.maxAltDeg, 1)}° up`;
  const transit = when('Transit', rs.transit, rs.transit === null ? '' : high);
  if (rs.always) return [...rows, { label: 'Rise and set', value: rs.always === 'up' ? 'Always up' : 'Never rises', alt: on, src, derived: true, info: 'ground-rise-set' }, transit];
  return [...rows, when('Rise', rs.rise), transit, when('Set', rs.set)];
}

// A body's rise, transit and set in the place's day: its local mean day
// (by longitude) that holds now, worked out once a day.
function useRiseSet(site: Site | null, key: FocusKey, now: number): RiseSet | null {
  const lon = site ? ((site.lonDeg + 540) % 360) - 180 : 0, off = lon * 240e3, DAY = 86400e3;
  const day = Math.floor((now + off) / DAY) * DAY - off;
  return useMemo(() => {
    if (!site) return null;
    const geo = geoEqjAt(key), r = norm(geo(day + DAY / 2));
    // The upper limb on the horizon: a body's semi-diameter (none for a barycentre).
    const semi = isBary(key) ? 0 : Math.asin(Math.min(1, BODY_BY_KEY[key].radiusKm / r)) * 180 / Math.PI;
    return { ...riseTransitSet(site, day, geo, semi), day };
  }, [site, key, day]);
}

// Where a body or barycentre is in the place's sky now, and its rows, or
// null off the ground (or for the Earth under the feet).
function useSkyHere(ground: GroundSky | undefined, key: FocusKey, now: number, src: string): { sky: SkyNow; rows: Row[] } | null {
  const on = ground && key !== 'earth' ? ground.site : null;
  const rs = useRiseSet(on, key, now);
  if (!on) return null;
  const sky = topocentric(on, now, geoEqjAt(key)(now));
  return { sky, rows: skyRows(sky, src, rs) };
}

// The sky block and FLY THERE, which leaves the ground for the normal
// flight; then the rows below it (a body's data), if any. A status line,
// always there so a screen reader hears it change, says "Below the
// horizon" while the target is under it (below: its apparent altitude < 0).
function SkyHere({ rows, ground, below, data }: { rows: Row[]; ground: GroundSky; below: boolean; data?: Row[] }) {
  return (
    <>
      {ground.onFly && <div className="keys-row wrap"><button type="button" className="key small" onClick={ground.onFly} title="Leave the ground and fly to it">Fly there</button></div>}
      <p className="hint sky-below" role="status">{below ? 'Below the horizon' : ''}</p>
      <h3 className="strip split sky-here"><span>From here</span><span>geometric + refraction</span></h3>
      <Readout rows={rows} />
      {data && <><h3 className="strip">Data</h3><Readout rows={data} /></>}
    </>
  );
}

// Above any other plate on the ground (a satellite, a probe, a small body,
// a site, a star): FLY THERE, and where it is in the sky now (no rise or
// set: a satellite's passes are on its own plate).
function GroundStrip({ clock, ground }: { clock: SimClock; ground?: GroundSky }) {
  useClock(clock);
  const sky = ground?.sky() ?? null;
  if (!ground || !sky) return null;
  return <div className="ground-strip"><SkyHere rows={skyRows(sky, 'topo', null)} ground={ground} below={sky.apparentAltDeg < 0} /></div>;
}

// The plate's kind line on the ground: it says when the body is under the horizon.
const belowHorizon = (alt: number | null, kind: string) => (alt !== null && alt < 0 ? `${kind}, below the horizon` : kind);

function DataPlate({ clock, focus, frame = 'sun', onStand, ground }: { clock: SimClock; focus: BodyKey; frame?: Frame; onStand?: () => void; ground?: GroundSky }) {
  const s = useClock(clock);
  const b = BODY_BY_KEY[focus];
  const date = new Date(s.timeMs);
  const st = bodyState(focus, date);
  const earth = bodyState('earth', date);
  // The kept place, shared with the satellite plate (place.ts).
  const kept = useSyncExternalStore(onPlace, keptPlace);
  const here = useSkyHere(ground, focus, s.timeMs, fromDe442(b.moon ? b.parent! : focus, date) ? 'DE442' : 'AE');
  const rSun = norm(st.r);
  const fromEarth = norm(sub(st.r, earth.r));
  const ownGm = b.planetGm ?? b.gm;
  const clouds = useSyncExternalStore(dailyEarthInfo.subscribe, dailyEarthInfo.get);
  const dust = useSyncExternalStore(marsDustInfo.subscribe, marsDustInfo.get);
  const rows: Row[] = [];
  // Every planet, Pluto and the Moon come from DE442's table where it covers
  // the date (2000-2050), else from astronomy-engine; a planet's moon rides on
  // its planet's. For the Sun, the SSB (DE442's own inside the table).
  const pm = b.moon;
  const eph = fromDe442(pm ? b.parent! : focus, date) ? 'DE442' : 'AE';
  // In the SSB frame, distance and speed are the barycentre's, and the Sun
  // moves.
  const ssb = frame === 'ssb' ? baryState('ssb', date) : null;
  rows.push(focus === 'sun'
    ? ssb
      ? { label: 'Motion', value: 'About the SSB', alt: 'swung by the giant planets', src: eph, info: 'ssb-offset' }
      : { label: 'Motion', value: 'Fixed', alt: 'the centre of the frame', src: 'frame', derived: true, info: 'frame' }
    : pm
      ? moonRow(focus as MoonKey, date, pm.elements)
      : { label: 'Motion', value: 'Ephemeris', alt: 'on rails, not integrated', src: eph, info: 'ephemeris' });
  if (ssb) {
    const r = norm(sub(st.r, ssb.r)), v = norm(sub(st.v, ssb.v));
    rows.push({ label: 'From the SSB', value: (r / AU_KM).toFixed(6), unit: 'AU', alt: `${fmtGroup(r)} km`, src: eph, info: 'ssb-distance' });
    rows.push({ label: 'Speed', value: v.toFixed(focus === 'sun' ? 4 : 3), unit: 'km/s', alt: 'barycentric', src: eph, info: 'ssb-speed' });
  } else if (focus !== 'sun') {
    rows.push({ label: 'From the Sun', value: (rSun / AU_KM).toFixed(6), unit: 'AU', alt: `${fmtGroup(rSun)} km`, src: eph, info: 'sun-distance' });
    rows.push({ label: 'Speed', value: norm(st.v).toFixed(3), unit: 'km/s', alt: 'heliocentric', src: eph, info: 'sun-speed' });
  }
  if (focus !== 'earth') {
    rows.push({ label: 'From Earth', value: fmtGroup(fromEarth), unit: 'km', src: eph, info: 'earth-distance' });
    const lt = fromEarth / C_KM_S;
    rows.push({
      label: 'Light time', value: lt < 60 ? lt.toFixed(3) : lt < 3600 ? (lt / 60).toFixed(2) : (lt / 3600).toFixed(3),
      unit: lt < 60 ? 's' : lt < 3600 ? 'min' : 'h', src: 'd/c', derived: true, info: 'light-time',
    });
  }
  rows.push(pm
    ? { label: 'Mean radius', value: fmtGroup(b.radiusKm, b.radiusKm < 100 ? 2 : 1), unit: 'km', src: 'JPL', info: 'moon-radius', detail: `NAIF ${pm.naif}${!pm.radiusNote ? '' : pm.radiusNote.startsWith('volume-equivalent of ') ? `: the sphere of equal volume to ${pm.radiusNote.replace('volume-equivalent of ', '')} km` : `: ${pm.radiusNote}`}` }
    : { label: 'Mean radius', value: fmtGroup(b.radiusKm, b.radiusKm < 10000 ? 1 : 0), unit: 'km', src: 'IAU', info: 'mean-radius' });
  // The shape the scene draws, where it is not a sphere.
  const [ra, rb, rc] = b.radiiKm;
  if (ra !== rc || rb !== rc) {
    const dp = ra < 10000 ? 1 : 0;
    const flat = (ra - rc) / ra;
    rows.push({
      label: 'Shape', value: ra === rb ? `${fmtGroup(ra, dp)} × ${fmtGroup(rc, dp)}` : `${fmtGroup(ra, dp)} × ${fmtGroup(rb, dp)} × ${fmtGroup(rc, dp)}`,
      unit: 'km', alt: ra === rb ? 'equator × pole' : 'semi-axes', src: 'IAU', info: 'triaxial',
      detail: `flattening ${(flat * 100).toFixed(flat < 0.01 ? 2 : 1)} %${ra === rb ? ` (1/${(1 / flat).toFixed(flat < 0.01 ? 1 : 2)})` : ''}`,
    });
  }
  if (b.gm) {
    rows.push(pm
      ? { label: 'GM', value: sig10(b.gm), unit: 'km³/s²', src: 'JPL', info: 'moon-gm', detail: b.gmNote }
      : { label: b.planetGm ? 'GM, system' : 'GM', value: sig10(b.gm), unit: 'km³/s²', src: 'DE442', info: 'gm', detail: b.gmNote });
  } else if (pm) {
    rows.push({ label: 'GM', value: 'Not measured', src: 'JPL', info: 'moon-gm', detail: `NAIF ${pm.naif}: Horizons gives no mass for it` });
  }
  if (b.planetGm) {
    const [naif, kernel] = (b.planetGmNote ?? '').split(', ');
    rows.push({ label: 'GM, planet', value: sig10(b.planetGm), unit: 'km³/s²', src: kernel?.split(' ')[0] ?? 'NAIF', info: 'gm-planet', detail: `${naif}, from the satellite kernel ${kernel}` });
  }
  if (ownGm) {
    rows.push({ label: 'Mean density', value: (density(ownGm, b.radiusKm) / 1000).toFixed(3), unit: 'g/cm³', src: 'M/V', derived: true, info: 'density' });
  }
  if (ownGm && focus !== 'sun') {
    rows.push({ label: 'Surface gravity', value: ((ownGm / (b.radiusKm * b.radiusKm)) * 1000).toFixed(3), unit: 'm/s²', alt: 'sphere, no rotation', src: 'GM/R²', derived: true, info: 'surface-gravity' });
  }
  if (ownGm) {
    rows.push({ label: 'Escape speed', value: escapeSpeed(ownGm, b.radiusKm).toFixed(focus === 'sun' ? 1 : 3), unit: 'km/s', alt: 'from the surface', src: '√2GM/R', derived: true, info: 'escape-speed' });
  }
  if (b.geometricAlbedo) {
    rows.push(pm
      ? { label: 'Geometric albedo', value: b.geometricAlbedo.toFixed(2), src: 'JPL', info: 'moon-albedo', detail: `NAIF ${pm.naif}` }
      : { label: 'Geometric albedo', value: b.geometricAlbedo.toFixed(3), src: 'NSSDCA', info: 'albedo' });
  }
  // The weather drawn on the Earth: GOES's frame where it reaches, and the
  // day (or days) of GIBS's mosaic under it.
  if (focus === 'earth' && clouds) {
    const row = cloudsRow(clouds);
    if (row) rows.push(row);
  }
  // Mars's dust: the sol's map of the dust climatology, or no observation.
  if (focus === 'mars' && dust) rows.push(dustRow(dust));
  if (focus !== 'sun' && (b.gm || pm)) {
    // The period of the osculating orbit at this instant, from the state:
    // a = 1 / (2/r - v^2/mu), with mu = the Sun's GM plus the body's (the
    // Moon's about Earth: Earth's plus the Moon's).
    // A moon's about its planet's centre, with the planet's own GM; a
    // planet's from its system barycentre (where the scene draws the planet
    // at its centre, which its moons swing about), with the system's GM.
    const host = b.parent !== 'sun' && b.parent ? BODY_BY_KEY[b.parent] : null;
    const about = host ? bodyState(host.key, date) : { r: [0, 0, 0], v: [0, 0, 0] };
    const o = !host && b.planetGm ? (helioStateEcl(focus, date) as { r: number[]; v: number[] }) : st;
    const rr = norm(sub(o.r, about.r));
    const vv = norm(sub(o.v, about.v));
    const mu = (host ? (host.planetGm ?? host.gm!) : MU_SUN) + (b.gm ?? 0);
    const a = 1 / (2 / rr - (vv * vv) / mu);
    const T = 2 * Math.PI * Math.sqrt(a ** 3 / mu) / 86400;
    rows.push({ label: 'Orbital period', value: fmtGroup(T, 3), unit: 'd', src: '2-body', derived: true, info: 'orbital-period', detail: `of the osculating orbit about ${host ? host.name : 'the Sun'} at this instant (a = ${fmtGroup(a, 0)} km); the real orbit is perturbed` });
  }
  // How it turns (the IAU rotation model, bodyfacts.js): the sidereal
  // period, the solar day where it differs by more than 0.1 %, and the tilt
  // of the spin axis to the orbit (over 90°: it turns backwards).
  if (pm && !(focus in ROTATION)) {
    // No IAU model (Hyperion tumbles; the small and irregular moons' spins
    // are unknown): drawn turning with its orbit (orientation.js).
    rows.push({ label: 'Rotation', value: 'Not modelled', alt: 'drawn turning with its orbit', src: 'IAU', info: 'moon-rotation', detail: `NAIF ${pm.naif}: pck00011 has no rotation model for it` });
  } else if (pm) {
    // The planets' moons all turn once each orbit; the period is the IAU
    // model's prime meridian rate (pck00011, orientation.js).
    const W1 = ROTATION[focus as keyof typeof ROTATION].pm[1];
    rows.push({
      label: 'Rotation', ...period(360 / Math.abs(W1)), alt: `synchronous: once each orbit of ${BODY_BY_KEY[b.parent!].name}`, src: 'IAU', info: 'moon-rotation',
      detail: `NAIF ${pm.naif}, ${W1.toFixed(7)}° a day${W1 < 0 ? ': backwards about the IAU north pole, which is on the solar system\'s north side' : ''}`,
    });
  } else if (focus !== 'sun') {
    const about = focus === 'moon' ? earth : null;
    const rel = about ? { r: st.r.map((x, i) => x - about.r[i]), v: st.v.map((x, i) => x - about.v[i]) } : st;
    const tilt = obliquity(focus, date, rel);
    const P = siderealDays(focus);
    // The Sun's direction turns at the mean motion about the Sun: the
    // Earth's, for the Moon.
    const helio = focus === 'moon' ? earth : st;
    const muH = MU_SUN + (focus === 'moon' ? BODY_BY_KEY.earth.gm! + b.gm! : b.gm ?? 0);
    const rH = norm(helio.r), vH = norm(helio.v);
    const yearDays = 2 * Math.PI * Math.sqrt((1 / (2 / rH - (vH * vH) / muH)) ** 3 / muH) / 86400;
    const solar = solarDays(focus, date, rel, yearDays);
    const back = tilt > 90;
    rows.push({
      label: 'Rotation', ...period(P), alt: `sidereal${back ? ', turning backwards' : ''}`, src: 'IAU', info: 'rotation',
      detail: focus === 'earth' ? 'the IAU\'s 360.9856235° a day, the Earth Rotation Angle\'s rate (IERS Conventions 2010) to 3 parts in 10⁸: the stellar day to 3 ms'
        : focus === 'neptune' ? 'NASA\'s fact sheet gives 16.11 h, the period of Voyager 2\'s radio bursts; the IAU model turns at 541.14° a day'
          : focus === 'moon' ? 'locked: it turns once each orbit of the Earth' : undefined,
    });
    if (Math.abs(solar - P) / P > 0.001) rows.push({ label: 'Solar day', ...period(solar), alt: 'noon to noon', src: '2-body', derived: true, info: 'solar-day', detail: `with a year of ${fmtGroup(yearDays, 2)} d${focus === 'moon' ? ' (the Earth\'s): the Moon\'s day is the month from new moon to new moon' : ''}` });
    rows.push({
      label: 'Axial tilt', value: tilt.toFixed(2), unit: '°', alt: `to the ${focus === 'moon' ? 'orbit about Earth' : 'orbit'}${back ? ': over 90°, retrograde' : ''}`, src: 'IAU', derived: true, info: 'obliquity',
      detail: focus === 'pluto' ? 'NASA\'s fact sheet gives 122.53°; the IAU 2015 pole puts it at this'
        : focus === 'moon' ? 'its orbit\'s plane rocks, so this varies by about 0.1° (6.68° on average)' : undefined,
    });
  } else {
    rows.push({ label: 'Rotation', ...period(siderealDays('sun')), alt: 'sidereal, the IAU\'s (Carrington) rate', src: 'IAU', info: 'rotation-sun' });
    rows.push({ label: 'At the equator', ...period(sunRotationDays(0)), alt: 'sidereal', src: 'HHF 1990', info: 'sun-differential' });
    rows.push({ label: 'Near the poles', ...period(sunRotationDays(90)), alt: 'sidereal, the fit carried to 90°', src: 'HHF 1990', info: 'sun-differential' });
    rows.push({ label: 'Axial tilt', value: obliquity('sun', date).toFixed(2), unit: '°', alt: 'its equator to the ecliptic', src: 'IAU', derived: true, info: 'sun-tilt' });
    // The SSB (barycentres.js): DE442's own inside its table, else from
    // every planet, not astronomy-engine's four giants; in the SSB frame the
    // rows above already give it.
    if (!ssb) {
      const d = norm(baryState('ssb', date).r);
      rows.push({ label: 'From the SSB', value: fmtGroup(d), unit: 'km', alt: `${(d / b.radiusKm).toFixed(2)} solar radii, from its centre`, src: eph, derived: !fromDe442('ssb', date), info: 'ssb-offset' });
    }
    rows.push({ label: 'Galactic orbit', value: fmtGroup(galacticYears() / 1e6, 0), unit: 'million yr', alt: 'once round the Galaxy\'s centre', src: 'VLBA', derived: true, info: 'galactic-orbit' });
  }
  // The phone's peek: a planet's (and the Sun's) distance from Earth and
  // light time; a moon's distance from its planet and period; the Earth's
  // own distance and speed.
  const parent = b.parent && b.parent !== 'sun' ? BODY_BY_KEY[b.parent] : null;
  const row = (l: string) => rows.find((r) => r.label === l);
  let fromParent: Row | undefined;
  if (pm && parent) {
    const src = moonSource(focus as MoonKey, date);
    fromParent = { label: `From ${parent.name}`, value: fmtGroup(norm(sub(st.r, bodyState(parent.key, date).r))), unit: 'km', src: src === 'table' ? 'JPL' : src === 'theory' ? 'AE' : 'JPL', info: 'moon-orbit' };
  }
  const peek = here ? byLabel(here.rows, 'Altitude', 'Azimuth')
    : fromParent ? [fromParent, row('Orbital period')]
    : focus === 'moon' ? byLabel(rows, 'From Earth', 'Orbital period')
      : focus === 'earth' ? byLabel(rows, ssb ? 'From the SSB' : 'From the Sun', 'Speed')
        : byLabel(rows, 'From Earth', 'Light time');
  const kind = focus === 'sun' ? (ssb ? 'Star, swinging about the barycentre' : 'Star, at the centre of the frame') : b.parent && b.parent !== 'sun' ? `Moon of ${BODY_BY_KEY[b.parent].name}` : focus === 'pluto' ? 'Dwarf planet' : 'Planet';
  // The Earth's plate offers the ground view, at the place kept on this
  // device (place.ts; a satellite's passes set it).
  const stand = focus === 'earth' && onStand ? (
    <>
      <Readout rows={rows} />
      <div className="keys-row wrap">
        <button type="button" className="key small" onClick={onStand} title="Stand on the Earth at the place kept on this device, and see its sky (your location, a typed place, the chart or a satellite's passes set it)">Stand here</button>
        <span className="hint">{placeLabel(kept)}</span>
      </div>
    </>
  ) : ground && here ? <SkyHere rows={here.rows} ground={ground} below={here.sky.apparentAltDeg < 0} data={rows} /> : undefined;
  return <PlateBody title={b.name} kind={belowHorizon(here?.sky.apparentAltDeg ?? null, kind)} rows={rows} peek={peek} readout={stand} />;
}

// The plate for a barycentre: where it is, what it is the centre of, and
// how far its body's centre sits from it.
function BaryPlate({ clock, bary, frame = 'sun', ground }: { clock: SimClock; bary: BaryKey; frame?: Frame; ground?: GroundSky }) {
  const s = useClock(clock);
  const b = BARY_BY_KEY[bary];
  const date = new Date(s.timeMs);
  const st = baryState(bary, date);
  const here = useSkyHere(ground, bary, s.timeMs, fromDe442(bary === 'ssb' ? 'ssb' : bary === 'emb' ? 'earth' : BARY_BY_KEY[bary].of, date) ? 'DE442' : 'AE');
  const earth = bodyState('earth', date);
  const rows: Row[] = [];
  // DE442's table inside 2000-2050 (the SSB its own, each system's
  // barycentre its planet), else astronomy-engine.
  const eph = fromDe442(bary === 'ssb' ? 'ssb' : bary === 'emb' ? 'earth' : b.of, date) ? 'DE442' : 'AE';
  rows.push({ label: 'Motion', value: 'Barycentre', alt: `the centre of mass of ${b.members}`, src: eph, info: 'bary-what' });
  const ssb = frame === 'ssb' && bary !== 'ssb' ? baryState('ssb', date) : null;
  const o = ssb ? ssb : { r: [0, 0, 0], v: [0, 0, 0] };
  const r = norm(sub(st.r, o.r)), v = norm(sub(st.v, o.v));
  rows.push({ label: ssb ? 'From the SSB' : 'From the Sun', value: (r / AU_KM).toFixed(6), unit: 'AU', alt: `${fmtGroup(r)} km`, src: eph, info: ssb ? 'ssb-distance' : 'sun-distance' });
  rows.push({ label: 'Speed', value: v.toFixed(bary === 'ssb' ? 4 : 3), unit: 'km/s', alt: ssb ? 'barycentric' : 'heliocentric', src: eph, info: ssb ? 'ssb-speed' : 'sun-speed' });
  const fromEarth = norm(sub(st.r, earth.r));
  rows.push({ label: 'From Earth', value: fmtGroup(fromEarth), unit: 'km', src: eph, info: 'earth-distance' });
  rows.push({ label: 'GM within', value: sig10(baryGm(bary)), unit: 'km³/s²', alt: b.members, src: 'DE442', info: 'bary-gm' });
  // How far the body it is listed with sits from it.
  const body = BODY_BY_KEY[b.of];
  const off = norm(sub(bodyState(b.of, date).r, st.r));
  rows.push({
    label: `${body.name}'s centre`, value: fmtGroup(off, off < 100 ? 3 : 0), unit: 'km', alt: `${(off / body.radiusKm).toFixed(3)} ${body.name} radii from it${off > body.radiusKm ? ', outside the body' : ''}`,
    src: bary === 'ssb' ? eph : bary === 'emb' ? 'DE442' : 'JPL', derived: true, info: bary === 'ssb' ? 'ssb-offset' : 'bary-offset',
  });
  const kind = bary === 'ssb' ? 'Centre of mass of the solar system' : bary === 'emb' ? 'Centre of mass of Earth and the Moon' : `Centre of mass of the ${body.name} system`;
  // The phone's peek: how far from Earth, and from the frame's centre.
  return <PlateBody title={b.name} kind={belowHorizon(here?.sky.apparentAltDeg ?? null, kind)} rows={rows}
    peek={here ? byLabel(here.rows, 'Altitude', 'Azimuth') : byLabel(rows, 'From Earth', ssb ? 'From the SSB' : 'From the Sun')}
    readout={ground && here ? <SkyHere rows={here.rows} ground={ground} below={here.sky.apparentAltDeg < 0} data={rows} /> : undefined} />;
}
