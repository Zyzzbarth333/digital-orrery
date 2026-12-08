// src/app/rail.tsx
//
// The body rail beside the sky: FIND, the bodies with their distances, each
// layer's switches (SwitchRow) under its group's strip (RailGroup), the
// TYPE keys and the credits. The distances redraw only when one shown
// changes.

import { useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { loadManifest, type Manifest } from '../scene/surfaces';
import { useClockValue, type SimClock } from './clock';
import { typeStep } from './type-step';
import { BARYS, BARY_BY_KEY, BODIES, BODY_BY_KEY, isPlanetMoon, systemOf, type BaryKey, type BodyKey, type FocusKey } from '../scene/catalogue';
import { baryState, bodyState, type Frame } from '../scene/OrreryScene';
import { FindField, type FindApi } from './find';
import { KEYS_TOGGLE } from './key-sheet';
import type { Named } from '../scene/smallBodies';
import { IRREGULAR_MOONS } from '../scene/irregularMoons';
import { LANDING_SITES, SMALL_BODY_NAMES, siteBody, type LandingSite } from '@digital-orrery/physics/landingSites.js';
import type { GuideKey } from '../scene/guides';
import type { FlowFrame, FlowPlane } from '../scene/gravityFlow';
import type { MagneticKey } from '../scene/magnetic';
import { PhoneContext } from './phone';
import { norm, sub } from '@digital-orrery/physics/vec.js';
import { AU_KM } from '@digital-orrery/physics/constants.js';

// A rail section's heading. Beside the sky it is a nomenclature strip over
// the section; in the phone's sheet the section folds away under it, and
// the heading says in a line what it has on.
export function RailGroup({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  const phone = useContext(PhoneContext);
  if (!phone) {
    // The rows say ON or OFF themselves: the strip holds only the group's name.
    return <><h2 className="strip">{title}</h2>{children}</>;
  }
  return (
    <details className="section rail-group">
      <summary className="strip"><span>{title}</span><span className="sum-note">{note}</span></summary>
      {children}
    </details>
  );
}
// A layer's switch in the rail: its lamp, lit in the layer's colour while
// it is on, its name, and ON or OFF.
export function SwitchRow({ on, onToggle, label, colour, title }: { on: boolean; onToggle: (on: boolean) => void; label: string; colour: string; title: string }) {
  return (
    <button className="body-row" role="switch" aria-checked={on} onClick={() => onToggle(!on)} title={title}>
      <span className="lamp-sq" style={{ background: on ? colour : 'transparent', borderColor: colour }} />
      <span>{label}</span>
      <span className="dist">{on ? 'on' : 'off'}</span>
    </button>
  );
}
// "Main belt, Comets" or "none".
export const onNote = (labels: string[]) => labels.length ? labels.join(', ') : 'none shown';

// The irregular moons (src/scene/irregularMoons.ts): a layer to show or
// hide, off by default. Each one is flown to from the FIND field.
export interface IrregularRail { on: boolean; onToggle: (on: boolean) => void }
function IrregularMoonsRail({ on, onToggle }: IrregularRail) {
  return (
    <RailGroup title="Irregular moons" note={on ? `${IRREGULAR_MOONS.length} shown` : 'none shown'}>
      <ul className="body-list small-bodies">
        <li>
          <SwitchRow on={on} onToggle={onToggle} label={`${IRREGULAR_MOONS.length} moons`} colour="var(--phosphor-dim)"
            title={`Jupiter's, Saturn's and Neptune's ${IRREGULAR_MOONS.length} small outer moons, as points with their orbits; most go round backwards`} />
        </li>
      </ul>
    </RailGroup>
  );
}

// The sky (src/scene/skyLayer.ts): the constellations' lines and their
// names, two layers, off by default, and on the ground (grid given) the
// altitude-azimuth grid (groundView.ts). Stars are picked in the sky
// itself, or found with FIND.
type SkyKey = 'lines' | 'names' | 'grid';
export interface SkyRail { lines: boolean; names: boolean; grid?: boolean; onToggle: (k: SkyKey, on: boolean) => void }
function SkyRailGroup({ lines, names, grid, onToggle }: SkyRail) {
  const figures = [lines && 'lines', names && 'names'].filter(Boolean) as string[];
  const shown = [figures.length ? `constellation ${figures.join(' and ')}` : '', grid ? 'the grid' : ''].filter(Boolean);
  const row = (k: SkyKey, on: boolean, label: string, title: string, colour = 'var(--sky-line)') => (
    <li><SwitchRow on={on} onToggle={(v) => onToggle(k, v)} label={label} colour={colour} title={title} /></li>
  );
  return (
    <RailGroup title="Sky" note={shown.length ? shown.join(', ') : 'none shown'}>
      <ul className="body-list small-bodies">
        {row('lines', lines, 'Constellation lines', 'The 88 constellations\' figures, as the IAU\'s charts draw them (Sky & Telescope, after H. A. Rey): an aid, not the sky')}
        {row('names', names, 'Constellation names', 'Each constellation\'s Latin name, at its middle')}
        {grid !== undefined && row('grid', grid, 'Altitude–azimuth grid', 'On the ground: circles every 10° of altitude and lines every 15° of azimuth, from the horizon', 'var(--label-dim)')}
      </ul>
    </RailGroup>
  );
}

// The landing sites (src/scene/landingSites.ts): a layer to show or hide,
// off by default, and each site to fly to, the Moon's in the order they
// landed, then each other body's.
export interface SitesRail { on: boolean; onToggle: (on: boolean) => void; current: string | null; onFly: (key: string) => void }
const SITE_GROUPS: [string, (s: LandingSite) => boolean][] = [
  ['Moon, 1959–1976', (s) => siteBody(s) === 'moon' && s.landed < '1977'], ['Moon, since 2013', (s) => siteBody(s) === 'moon' && s.landed >= '1977'],
  ...[...new Set(LANDING_SITES.map(siteBody))].filter((b) => b !== 'moon').map((b): [string, (s: LandingSite) => boolean] =>
    [b.startsWith('sb:') ? SMALL_BODY_NAMES[b] ?? b.slice(3) : BODY_BY_KEY[b as BodyKey].name, (s) => siteBody(s) === b]),
];
const SITE_BODY_COUNT = new Set(LANDING_SITES.map(siteBody)).size;
const siteSuffix = (s: LandingSite) => s.kind === 'crash' || s.impact ? ', crashed' : s.kind === 'estimate' ? ', not found' : s.kind === 'entry' ? ', entry' : s.kind === 'impact' ? ', impact' : s.kind === 'touch' ? ', touched' : '';
function LandingSitesRail({ on, onToggle, current, onFly }: SitesRail) {
  return (
    <RailGroup title="Landings" note={on ? `${LANDING_SITES.length} sites shown` : 'none shown'}>
      <ul className="body-list small-bodies">
        <li>
          <SwitchRow on={on} onToggle={onToggle} label="Landing sites" colour="var(--phosphor)"
            title={`${LANDING_SITES.length} places on ${SITE_BODY_COUNT} worlds where spacecraft came down, struck or went in, from Luna 2 to RESILIENCE: shown near each body, from the measured coordinates`} />
        </li>
      </ul>
      <label className="sb-pick">
        <span className="engraved">Fly to</span>
        <select className="input select" value={current ?? ''} onChange={(e) => { if (e.target.value) onFly(e.target.value); }}>
          <option value="">a landing site…</option>
          {SITE_GROUPS.map(([group, inGroup]) => (
            <optgroup key={group} label={group}>
              {LANDING_SITES.filter(inGroup).map((s) => <option key={s.key} value={s.key}>{s.name} ({s.landed.slice(0, 4)}){siteSuffix(s)}</option>)}
            </optgroup>
          ))}
        </select>
      </label>
    </RailGroup>
  );
}

// The console's type size: three latching keys, as a panel's dimmer has
// detents (also + and -). 1 suits a laptop's layout; 3 reaches the
// readability standard's sizes at a desk (DESIGN.md, Typography).
function TypeKeys() {
  const step = useSyncExternalStore(typeStep.subscribe, typeStep.get);
  return (
    <div className="type-keys" role="radiogroup" aria-labelledby="type-label">
      <span className="engraved" id="type-label">Type</span>
      {([1, 2, 3] as const).map((n) => (
        <button key={n} type="button" className="key small" role="radio" aria-checked={step === n} onClick={() => typeStep.set(n)} aria-keyshortcuts="+ -"
          title={(n === 1 ? 'Type to fit a laptop' : n === 2 ? 'Larger type' : 'Type at the readability standard\'s sizes (NASA-STD-3001): wider panels') + ' (+ and - step it)'}>{n}</button>
      ))}
    </div>
  );
}

// The small-body populations the rail can show or hide (src/scene/smallBodies.ts).
// The named small bodies' kinds, in the rail's list order.
const SMALL_KINDS: [string, string][] = [
  ['dwarf planet', 'Dwarf planets'], ['asteroid', 'Asteroids'], ['near-Earth asteroid', 'Near-Earth asteroids'],
  ['Jupiter trojan', 'Jupiter trojans'], ['centaur', 'Centaurs'], ['trans-Neptunian object', 'Trans-Neptunian objects'], ['comet', 'Comets'],
];

const SMALL_BODY_ROWS: { key: 'belt' | 'neo' | 'trojans' | 'outer' | 'comets'; label: string; colour: string; title: string }[] = [
  { key: 'belt', label: 'Main belt', colour: '#a3a3a3', title: 'Main-belt asteroids brighter than H 15 (JPL SBDB)' },
  { key: 'neo', label: 'Near-Earth', colour: '#ff9e4d', title: 'Every near-Earth asteroid in JPL SBDB' },
  { key: 'trojans', label: 'Trojans', colour: '#8fcc85', title: "Jupiter's trojans, ahead of and behind it in its orbit" },
  { key: 'outer', label: 'Kuiper belt', colour: '#b399f2', title: 'Centaurs and trans-Neptunian objects, Eris, Haumea and Makemake among them' },
  { key: 'comets', label: 'Comets', colour: '#73dbf2', title: 'Periodic comets (orbits from their last apparition for most)' },
];

// Drawing aids for gravity (src/scene/guides.ts), each off until switched on.
const GUIDE_ROWS: { key: GuideKey | MagneticKey; label: string; colour: string; title: string }[] = [
  { key: 'axes', label: 'Spin axes', colour: '#c8c2b4', title: "Each body's spin axis through its poles (IAU rotation models), north marked N" },
  { key: 'flow', label: 'Gravity field', colour: '#8fc8d8', title: "The field of every body summed, as lines flowing with the pull in a plane through the focus, brighter where it is stronger" },
  { key: 'field', label: 'Surface gravity', colour: '#2f8fb0', title: 'The real gravity field on the surface: EGM2008 for Earth, GRAIL for the Moon, J2 for the planets' },
  { key: 'spheres', label: 'SOI and Hill', colour: '#ffb22e', title: "Each body's sphere of influence (solid) and Hill sphere (dashed) about its parent" },
  { key: 'lagrange', label: 'Lagrange', colour: '#ecd9b0', title: 'L1 to L5 of Sun-Earth, Earth-Moon, Sun-Jupiter and the focused body with its parent' },
  { key: 'pulls', label: 'Pulls', colour: '#ff7a3d', title: 'The four strongest gravitational pulls on the focused body, GM / d²' },
  { key: 'magnetic', label: 'Magnetic fields', colour: '#f5f0e4', title: 'Mars\'s magnetised crust (MGS and MAVEN); field lines of Mercury (MESSENGER), Earth (IGRF-14), Ganymede (Juno), Jupiter (JRM33 and its current sheet), Saturn (Cassini 11), Uranus and Neptune (Voyager), shaded by field strength' },
  { key: 'aurora', label: 'Auroras', colour: '#52ff73', title: "The Earth's auroras: NOAA's live OVATION Prime map near now, Starkov's oval for the day's Kp otherwise; Jupiter's, Saturn's, Uranus's, Neptune's and Ganymede's auroral zones, the moons' footprints and Mars's discrete aurora, in false colour" },
  { key: 'belts', label: 'Radiation belts', colour: '#7fb8c9', title: "The Earth's inner and outer Van Allen belts and the radiation belts of Jupiter, Saturn, Uranus and Neptune, as shells along their L-shells in each planet's own field" },
];

// The moons each planet has in the rail (Earth's Moon is always shown).
const MOON_COUNT: Partial<Record<BodyKey, number>> = {};
for (const b of BODIES) if (isPlanetMoon(b.key)) MOON_COUNT[b.parent!] = (MOON_COUNT[b.parent!] ?? 0) + 1;

export function BodyRail({ clock, focus, onSelect, frame = 'sun', onFrame, find, onKeys, onHover, smallBodies, onSmallBodies, named = [], small = null, onSmall, guides, onGuides, satellites, irregular, sites, sky, flow, onFlow, time }: { clock: SimClock; focus: FocusKey | null; onSelect: (k: FocusKey) => void; frame?: Frame; onFrame?: (f: Frame) => void; find?: FindApi; onKeys?: () => void; onHover?: (k: FocusKey | null) => void; smallBodies?: Record<string, boolean>; onSmallBodies?: (key: 'belt' | 'neo' | 'trojans' | 'outer' | 'comets' | 'colours', on: boolean) => void; named?: readonly Named[]; small?: string | null; onSmall?: (pdes: string) => void; guides?: Record<GuideKey | MagneticKey, boolean>; onGuides?: (key: GuideKey | MagneticKey, on: boolean) => void; satellites?: ReactNode ; irregular?: IrregularRail; sites?: SitesRail; sky?: SkyRail; flow?: { frame: FlowFrame; plane: FlowPlane }; onFlow?: (o: { frame: FlowFrame; plane: FlowPlane }) => void; time?: ReactNode }) {
  // Redraw when a shown distance (two decimals) changes, not every tick.
  // Moons show none (they sit at their planet's). In the SSB frame the
  // distances are from the solar system barycentre, the Sun's included.
  const dists = useClockValue(clock, (s) => {
    const date = new Date(s.timeMs);
    const o = frame === 'ssb' ? baryState('ssb', date).r : [0, 0, 0];
    return BODIES.map((b) => ((b.key === 'sun' && frame === 'sun') || isPlanetMoon(b.key) ? ''
      : (norm(sub(bodyState(b.key, date).r, o)) / AU_KM).toFixed(3))).join(',');
  }).split(',');
  // A planet's moons are listed under it, two to a row, while it, one of
  // them or its barycentre is in view; the chosen row is scrolled into view.
  const open = focus ? (focus === 'moon' ? 'earth' : systemOf(focus)) : null;
  // A barycentre's row: under the Sun and Earth, or first in a planet's grid.
  const baryRow = (k: BaryKey, chip: boolean) => (
    <li key={k}>
      <button className={`body-row ${chip ? 'moon-chip' : 'child'}`} data-body={k} aria-current={k === focus} onClick={() => onSelect(k)}
        title={`${BARY_BY_KEY[k].name}: the centre of mass of ${BARY_BY_KEY[k].members}`}>
        <span className="lamp-sq bary" />
        <span>Barycentre</span>
        {!chip && <span className="dist" />}
      </button>
    </li>
  );
  const baryOf = (k: BodyKey) => BARYS.find((b) => b.of === k)?.key;
  const list = useRef<HTMLUListElement>(null);
  const rail = useRef<HTMLElement>(null);
  // Choosing a planet below an open moon grid closed that grid, and the row
  // just chosen jumped up from under the pointer (by up to 360 px, leaving a
  // moon or a switch there for the next click). So while the mouse is over
  // the rail, a grid that was open stays open until the mouse leaves; and a
  // row chosen by touch or a key is kept where it was by scrolling the list
  // by as much as it moved (docs/frontend/camera.md#the-rail-holds-still).
  const hovered = useRef(false);
  const [kept, setKept] = useState<{ open: string | null; linger: string[] }>({ open, linger: [] });
  if (kept.open !== open) {
    setKept({ open, linger: hovered.current && kept.open ? [...kept.linger, kept.open].filter((k) => k !== open) : [] });
  }
  const shown = (k: string) => k === open || kept.linger.includes(k);
  const chosen = useRef<{ el: Element; x: number; y: number } | null>(null);
  const noteChoice = (e: ReactMouseEvent) => {
    const el = (e.target as Element).closest('.body-row');
    if (!el) return;
    const r = el.getBoundingClientRect();
    chosen.current = { el, x: r.x, y: r.y };
  };
  useLayoutEffect(() => {
    const c = chosen.current;
    chosen.current = null;
    if (!c || !c.el.isConnected) return;
    const r = c.el.getBoundingClientRect();
    if (rail.current) rail.current.scrollTop += r.y - c.y;
    if (list.current) list.current.scrollLeft += r.x - c.x;      // a phone's row of bodies
  }, [focus, kept]);
  // After layout, so a grid that has just opened is measured.
  useEffect(() => {
    const id = requestAnimationFrame(() => list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
    return () => cancelAnimationFrame(id);
  }, [focus]);
  const lamp = (c: number) => <span className="lamp-sq" style={{ background: `#${c.toString(16).padStart(6, '0')}` }} />;
  return (
    <nav className="rail screw" aria-labelledby="bodies-label" ref={rail}
      onPointerEnter={(e) => { if (e.pointerType === 'mouse') hovered.current = true; }}
      onPointerLeave={(e) => { if (e.pointerType !== 'mouse') return; hovered.current = false; if (kept.linger.length) setKept((k) => ({ ...k, linger: [] })); }}>
      <span className="pnl" aria-hidden="true">L1</span>
      <p className="rail-mark" aria-hidden="true">digital-orrery</p>
      {/* One search over every body, layer and craft (find.tsx): / focuses it. */}
      {find && <FindField api={find} />}
      <h2 className="strip split" id="bodies-label"><span>Bodies</span>
        {onFrame
          ? <button className="frame-key" aria-pressed={frame === 'ssb'} onClick={() => onFrame(frame === 'sun' ? 'ssb' : 'sun')}
            title={frame === 'sun' ? 'Distances and orbits about the Sun\'s centre. Choose to give them about the solar system barycentre' : 'Distances and orbits about the solar system barycentre. Choose to give them about the Sun\'s centre'}>
            AU · {frame === 'sun' ? 'Sun' : 'SSB'}</button>
          : <span title="distance from the Sun">AU</span>}
      </h2>
      {/* A row pointed at or focused names its body at full strength in the sky (OrreryScene.setHover). */}
      <ul className="body-list" ref={list} onClickCapture={noteChoice}
        onPointerOver={(e) => onHover?.(((e.target as Element).closest('[data-body]') as HTMLElement | null)?.dataset.body as FocusKey ?? null)}
        onPointerLeave={() => onHover?.(null)}
        onFocus={(e) => onHover?.(((e.target as Element).closest('[data-body]') as HTMLElement | null)?.dataset.body as FocusKey ?? null)}
        onBlur={() => onHover?.(null)}>
        {BODIES.map((b, i) => {
          if (isPlanetMoon(b.key)) return null;
          const child = b.parent !== null && b.parent !== 'sun';
          const r = (b.key === 'sun' && frame === 'sun') || child ? null : Number(dists[i]);
          const moons = MOON_COUNT[b.key];
          const shut = moons !== undefined && !shown(b.key);
          return [
            <li key={b.key}>
              <button className={`body-row${child ? ' child' : ''}`} data-body={b.key} aria-current={b.key === focus}
                aria-expanded={moons !== undefined ? !shut : undefined}
                onClick={() => onSelect(b.key)}
                title={child ? `${b.name}, moon of ${BODY_BY_KEY[b.parent!].name}` : r === null ? b.name : `${b.name}: ${r.toFixed(3)} AU from the ${frame === 'sun' ? 'Sun' : 'solar system barycentre'}${shut ? `; choose to list its ${moons} moon${moons === 1 ? '' : 's'}` : ''}`}>
                {lamp(b.colour)}
                <span>{b.name}{shut && <span className="moon-count" aria-label={`, ${moons} moons`}>+{moons}</span>}</span>
                <span className="dist">{r === null ? '' : r.toFixed(2)}</span>
              </button>
            </li>,
            // The Sun's and Earth's barycentres (after the Moon) as rows.
            b.key === 'sun' && shown('sun') && baryRow('ssb', false),
            b.key === 'moon' && shown('earth') && baryRow('emb', false),
            moons !== undefined && !shut && (
              <li key={`${b.key}-moons`}>
                <ul className="moon-grid" aria-label={`Moons and barycentre of ${b.name}`}>
                  {baryOf(b.key) && baryRow(baryOf(b.key)!, true)}
                  {BODIES.filter((m) => m.parent === b.key).map((m) => (
                    <li key={m.key}>
                      <button className="body-row moon-chip" data-body={m.key} aria-current={m.key === focus} onClick={() => onSelect(m.key)} title={`${m.name}, moon of ${b.name}`}>
                        {lamp(m.colour)}
                        <span>{m.name}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </li>
            ),
          ];
        })}
      </ul>
      {smallBodies && onSmallBodies && (
        <RailGroup title="Small bodies" note={onNote(SMALL_BODY_ROWS.filter((g) => smallBodies[g.key]).map((g) => g.label))}>
          <ul className="body-list small-bodies">
            {SMALL_BODY_ROWS.map((g) => (
              <li key={g.key}><SwitchRow on={!!smallBodies[g.key]} onToggle={(v) => onSmallBodies(g.key, v)} label={g.label} colour={g.colour} title={g.title} /></li>
            ))}
            <li>
              <SwitchRow on={!!smallBodies.colours} onToggle={(v) => onSmallBodies('colours', v)} label="Colour by kind" colour="var(--phosphor)"
                title="Colour each population as its swatch; off, asteroids are drawn a natural grey and comets pale blue" />
            </li>
          </ul>
          {/* The named ones, to fly to: the same as clicking a marker in the
              sky, and the way there by keyboard. */}
          {named.length > 0 && onSmall && (
            <label className="sb-pick">
              <span className="engraved">Fly to</span>
              <select className="input select" value={small ?? ''} onChange={(e) => { if (e.target.value) onSmall(e.target.value); }}>
                <option value="">a named one…</option>
                {SMALL_KINDS.map(([kind, label]) => {
                  const list = named.filter((b) => b.kind === kind);
                  return list.length ? <optgroup key={kind} label={label}>{list.map((b) => <option key={b.pdes} value={b.pdes}>{b.name}</option>)}</optgroup> : null;
                })}
              </select>
            </label>
          )}
        </RailGroup>
      )}
      {irregular && <IrregularMoonsRail {...irregular} />}
      {sites && <LandingSitesRail {...sites} />}
      {sky && <SkyRailGroup {...sky} />}
      {satellites}
      {guides && onGuides && (
        <RailGroup title="Guides" note={onNote(GUIDE_ROWS.filter((g) => guides[g.key]).map((g) => g.label))}>
          <ul className="body-list small-bodies guides">
            {GUIDE_ROWS.map((g) => (
              <li key={g.key}>
                <SwitchRow on={guides[g.key]} onToggle={(v) => onGuides(g.key, v)} label={g.label} colour={g.colour} title={g.title} />
                {/* The field's frame and plane, while it is shown. */}
                {g.key === 'flow' && guides.flow && flow && onFlow && (
                  <div className="flow-opts">
                    <label className="sb-pick">
                      <span className="engraved">Frame</span>
                      <select className="input select" value={flow.frame} onChange={(e) => onFlow({ ...flow, frame: e.target.value as FlowFrame })}
                        title="Inertial: the plain sum. Falling: as seen falling freely with the focus, its own pull and the others' tides. Less its own: the same without the focus's own pull, what pulls things off their orbits about it. Rotating: the focus and its parent's rotating frame, where the Lagrange points are the field's still points">
                        <option value="inertial">Inertial</option>
                        <option value="falling">Falling</option>
                        <option value="others">Less its own</option>
                        <option value="rotating">Rotating</option>
                      </select>
                    </label>
                    <label className="sb-pick">
                      <span className="engraved">Plane</span>
                      <select className="input select" value={flow.plane} disabled={flow.frame === 'rotating'} onChange={(e) => onFlow({ ...flow, plane: e.target.value as FlowPlane })}
                        title="Orbit: the plane of the focus's system (its biggest moon's orbit, or its own). View: square to the line of sight. The rotating frame always uses the pair's orbit">
                        <option value="orbit">Orbit</option>
                        <option value="view">View</option>
                      </select>
                    </label>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </RailGroup>
      )}
      {time}
      <div className="rail-foot">
        <p>
          {onKeys ? <button type="button" className="foot-key" {...{ [KEYS_TOGGLE]: '' }} onClick={onKeys} aria-keyshortcuts="?" title="Every keyboard shortcut (?)"><kbd>?</kbd> keys</button>
            : <><kbd>?</kbd> keys</>} · <kbd>/</kbd> find
        </p>
        <p>Choose a body to fly there; drag to turn, right-drag or Shift-drag to pan, scroll to zoom.</p>
        <TypeKeys />
        <div className="foot-links">
          <a href="https://github.com/Zyzzbarth333/digital-orrery/blob/main/docs/README.md" target="_blank" rel="noreferrer">How it works</a>
          <Credits />
        </div>
      </div>
    </nav>
  );
}

// Where every image and catalogue comes from, as their providers ask
// (docs/frontend/textures.md#sources-and-credits), read from the texture
// manifest so it always matches what is drawn.
function Credits() {
  const [m, setM] = useState<Manifest | null>(null);
  useEffect(() => { void loadManifest().then(setM); }, []);
  const items: [string, string][] = [];
  if (m) {
    // Bodies whose maps share a source (Saturn's moons) share one line.
    const byCredit = new Map<string, string[]>();
    for (const [k, e] of Object.entries(m.bodies)) {
      if (!e) continue;
      const names = byCredit.get(e.credit) ?? [];
      names.push(BODY_BY_KEY[k as BodyKey].name);
      byCredit.set(e.credit, names);
    }
    for (const [credit, names] of byCredit) items.push([names.join(', '), credit]);
    if (m.rings?.saturn) items.push(["Saturn's rings", m.rings.saturn.credit]);
    if (m.stars) items.push(['Sky', m.stars.credit]);
  }
  items.push(['Mars dust', 'Mars dust climatology v2 (Montabone et al. 2015, 2020; LMD), from TES, THEMIS and MCS: CC BY-SA 3.0. Changes: the kriged daily maps resampled to one byte per cell (the square root of the optical depth) and split by sol; the baked files are CC BY-SA 3.0 too']);
  items.push(['Daily Earth', 'NASA GIBS / EOSDIS: Terra MODIS, Suomi NPP and NOAA-20 and -21 VIIRS corrected reflectance; GOES-East and GOES-West ABI GeoColor (NOAA, via NASA SPoRT)']);
  items.push(['Moon orbits', "JPL's satellite ephemerides (mar099s, jup365, sat441, sat415, ura184, nep098, plu060) for 2000–2049; outside that, JPL Solar System Dynamics' planetary satellite mean elements fitted to JPL Horizons, and astronomy-engine for the Galilean moons"]);
  // CC BY 4.0 asks for a link to the licence and, where practical, to the
  // material; the maps' own credit lines name it.
  const ccLink = (
    <>Solar System Scope&apos;s maps (<a href="https://www.solarsystemscope.com/textures/" target="_blank" rel="noreferrer">solarsystemscope.com</a>) are
      used under <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>.</>
  );
  items.push(['Ephemerides', 'JPL DE442 and satellite kernels via NAIF SPICE; astronomy-engine (MIT)']);
  items.push(['Flown missions', "Artemis I: NASA/JSC navigation's as-flown ephemeris, via JPL Horizons; Artemis II: NASA JSC/FOD/NAV's reconstruction, via NAIF; Juno: JPL navigation's reconstruction, via JPL Horizons; DART: its navigation's reconstruction and Dimorphos, via JPL Horizons, and Daly et al., Nature 616 (2023), CC BY 4.0; LRO: its final reconstruction from the PDS, via JPL Horizons; MESSENGER: JHU/APL's reconstruction, via JPL Horizons, and APL's maneuver records"]);
  items.push(['Magnetic fields', 'IGRF-14 (IAGA V-MOD, via NOAA NCEI); JRM33 and con2020 (Connerney et al. 2022, 2020); Cassini 11 (Dougherty et al. 2018, Cao et al. 2020) via libinternalfield (MIT); Voyager 2 dipoles (Ness et al. 1986, 1989); MESSENGER (Anderson et al. 2012)']);
  items.push(['Auroras', 'NOAA SWPC OVATION Prime live aurora forecast (US Government work); Starkov 1994 oval as Sigernes et al. 2011 give it; Kp from GFZ Potsdam via CelesTrak; Badman et al. 2006 (Saturn); Clarke et al. 2004 (Jupiter); Melin et al. 2025 (Neptune)']);
  items.push(['Radiation belts', 'Reeves and Daglis 2016 (Earth); Roussos and Kollmann 2021, Roussos et al. 2018 (Jupiter, Saturn); Cooper and Stone 1991 (Uranus); Mauk et al. 1991 (Neptune)']);
  items.push(['Ganymede and Mars', 'Weber et al. 2022, Kivelson et al. 2002, Feldman et al. 2000 (Ganymede); Langlais et al. 2019 via libinternalfield (MIT), Bertaux et al. 2005, Brain et al. 2006 (Mars); Hue et al. 2023 (lead angles)']);
  items.push(['Equation font', 'DejaVu Math TeX Gyre, from the DejaVu fonts: Bitstream Vera licence, its DejaVu and math additions public domain']);
  return (
    <details className="credits">
      <summary>Credits</summary>
      <dl className="credits-list">
        {items.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        <div><dt>Licences</dt><dd>{ccLink}</dd></div>
      </dl>
    </details>
  );
}
