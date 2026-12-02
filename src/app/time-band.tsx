// src/app/time-band.tsx
//
// The header band over the sky: the clock and the rate in readout
// windows, the RUN, HOLD and NOW keys, the FLIGHT field and the indicator
// lamps; on a phone, its twin in the sheet (TimeControls). It redraws only
// when what it shows changes.

import { useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useClockValue, type SimClock } from './clock';
import { formatUtc, parseUtc, stepAt } from './clock-entry';
import type { Mission } from './mission';
import { craftStateWord } from './craft-state.js';
import { PhoneContext } from './phone';

export const RATES: { label: string; rate: number }[] = [
  { label: 'Real time', rate: 1 },
  { label: '10 s/s', rate: 10 },
  { label: '1 min/s', rate: 60 },
  { label: '1 h/s', rate: 3600 },
  { label: '1 d/s', rate: 86400 },
  { label: '1 wk/s', rate: 7 * 86400 },
  { label: '30 d/s', rate: 30 * 86400 },
  { label: '1 yr/s', rate: 365.25 * 86400 },
];

// A craft by id: one flying in the kernel, or one still climbing from the
// pad (an ascent, not yet in mission.crafts).
export function craftById(mission: Mission, id: number | null): { name: string; climbing: boolean; craft: Mission['crafts'][number] } | null {
  if (id === null) return null;
  const c = mission.crafts.find((x) => x.id === id);
  if (c) return { name: c.name, climbing: false, craft: c };
  const a = mission.ascents.find((x) => x.craft.id === id);
  return a ? { name: a.craft.name, climbing: true, craft: a.craft } : null;
}

function Lamp({ on, label, title, kind = 'status' }: { on: boolean; label: string; title: string; kind?: 'status' | 'caution' | 'warning' }) {
  // The state is said in hidden text: an aria-label on a plain span is not
  // read by every screen reader (ARIA names no generic element).
  return <span className={`lamp k-${kind}`} data-on={on} title={title}><i aria-hidden="true" />{label}<span className="sr-only">{on ? ', on' : ', off'}</span></span>;
}

// How far the clock was set, in words: +2.05 yr, -3.2 d, +45 min.
function span(ms: number): string {
  const a = Math.abs(ms) / 1000, sign = ms < 0 ? '−' : '+';
  if (a >= 365.25 * 86400) return `${sign}${(a / (365.25 * 86400)).toFixed(2)} yr`;
  if (a >= 86400) return `${sign}${(a / 86400).toFixed(1)} d`;
  if (a >= 3600) return `${sign}${(a / 3600).toFixed(1)} h`;
  return `${sign}${Math.round(a / 60)} min`;
}

// The clock's window: the one part of the header that changes every second.
// Pressed (or T), it becomes a field to type a date and time into, in UTC
// (clock-entry.ts): Enter goes there, Esc puts the clock back, and the up
// and down arrows step the part under the caret (Shift: ten at a time),
// moving the sky as they go. BACK in the jump notice returns to where the
// clock was before the typing began.
function ClockWindow({ clock }: { clock: SimClock }) {
  const sec = useClockValue(clock, (s) => Math.floor(s.timeMs / 1000));
  const playing = useClockValue(clock, (s) => s.playing);
  const iso = new Date(sec * 1000).toISOString();
  // prev: the jump BACK undid before the typing began, put back by Esc;
  // sel: the part an arrow stepped, selected again after each redraw.
  const [edit, setEdit] = useState<{ text: string; fromMs: number; prev: { fromMs: number } | null; moved: boolean; bad: boolean; sel?: [number, number] } | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const editing = edit !== null;
  useEffect(() => { if (editing) field.current?.select(); }, [editing]);
  useLayoutEffect(() => { if (edit?.sel) field.current?.setSelectionRange(edit.sel[0], edit.sel[1]); }, [edit?.text, edit?.sel]);
  const open = () => {
    const { timeMs, lastJump } = clock.snapshot;
    setEdit({ text: formatUtc(timeMs), fromMs: timeMs, prev: lastJump, moved: false, bad: false });
  };
  if (!edit) {
    return (
      <button type="button" className={`window clock clock-entry${playing ? '' : ' held'}`} onClick={open} aria-keyshortcuts="T"
        aria-label={`UTC ${iso.slice(0, 10)} ${iso.slice(11, 19)}${playing ? '' : ', held'}. Type a date and time`} title="Type a date and time, in UTC (T)">
        <time dateTime={iso}>{iso.slice(0, 10)} {iso.slice(11, 19)}</time>{!playing && <span className="hold">Hold</span>}
      </button>
    );
  }
  const close = () => setEdit(null);
  const onKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      const ms = parseUtc(edit.text, clock.snapshot.timeMs);
      if (ms === null) { setEdit({ ...edit, bad: true }); e.preventDefault(); return; }
      clock.setTime(ms, edit.fromMs);
      close();
    } else if (e.key === 'Escape') {
      // Put the clock back where it was if the arrows moved it, with the
      // jump BACK offered before (or none).
      if (edit.moved) {
        if (edit.prev) clock.setTime(edit.fromMs, edit.prev.fromMs);
        else { clock.setTime(edit.fromMs, edit.fromMs); clock.dismissJump(); }
      }
      close();
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const caret = e.currentTarget.selectionStart ?? 0;
      const step = stepAt(edit.text, caret, (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1), clock.snapshot.timeMs);
      if (step) {
        clock.setTime(step.ms, edit.fromMs);
        setEdit({ ...edit, text: step.text, moved: true, bad: false, sel: step.sel });
      } else setEdit({ ...edit, bad: true });
    } else return;
    // The app's own keys (Space, the arrows, Escape) leave a field alone.
    e.preventDefault();
  };
  return (
    <>
      <input ref={field} className="window clock clock-input" value={edit.text} size={19} spellCheck={false} autoComplete="off" inputMode="text"
        aria-label="Date and time, UTC" aria-invalid={edit.bad || undefined} aria-describedby="clock-help"
        onChange={(e) => setEdit({ ...edit, text: e.target.value, bad: false, sel: undefined })} onKeyDown={onKey} onBlur={close} />
      <div className="notice clock-help" id="clock-help" role={edit.bad ? 'alert' : undefined}>
        {edit.bad ? <span>Not a date and time: try 2027-08-02 10:06</span>
          : <span>UTC. <kbd>Enter</kbd> go, <kbd>Esc</kbd> cancel, <kbd>↑</kbd> <kbd>↓</kbd> step the part under the cursor</span>}
      </div>
    </>
  );
}

// The header's FLIGHT field: missions and craft are the app's, not a
// body's, so they are reached from here whatever is in view. The window
// names the selected craft and its state, and follows it when pressed;
// the key opens the flight console.
function FlightField({ mission, consoleOpen, onToggleConsole, following, onFollow }: {
  mission: Mission; consoleOpen: boolean; onToggleConsole: () => void; following: number | null; onFollow: (id: number) => void;
}) {
  // One snapshot string, re-rendered only when it changes (Object.is): id,
  // state and count first, the name last so a name containing the
  // separator survives.
  const key = useSyncExternalStore(mission.subscribe, () => {
    const sel = craftById(mission, mission.snapshot.selected);
    const n = mission.crafts.length + mission.ascents.length;
    if (!sel) return `none||${n}|`;
    const c = sel.craft;
    const state = craftStateWord(c, { climbing: sel.climbing, burning: !sel.climbing && !c.crashed && !c.error && c.thrusting() });
    return `${c.id}|${state}|${n}|${sel.name}`;
  });
  const [id, state, countStr, ...rest] = key.split('|');
  const name = rest.join('|');
  const craft = id !== 'none', others = Number(countStr) - (craft ? 1 : 0);
  const spoken = craft ? `Flight: ${name}, ${state.toLowerCase()}${others > 0 ? `, and ${others} more in the console` : ''}. Follow it with the camera.` : 'Flight: no craft yet';
  return (
    <div className="field flight">
      <span className="engraved" id="flight-label">Flight</span>
      <button className={`window craft-window${craft ? '' : ' empty'}${following !== null && String(following) === id ? ' followed' : ''}`}
        aria-label={spoken} disabled={!craft} onClick={() => craft && onFollow(Number(id))}
        title={craft ? `Follow ${name} with the camera` : 'No craft yet: open the console to launch one or fly a real mission'}>
        <span className="glyph" aria-hidden="true" />
        {craft ? <><span className="craft-name">{name}</span><span className={`craft-state s-${state.toLowerCase()}`}>{state}</span></>
          : <span className="craft-name">No craft</span>}
        {craft && others > 0 && <span className="craft-count" title={`${others} more in the console`}>+{others}</span>}
      </button>
      <button className="key console-key" aria-expanded={consoleOpen} aria-controls="flight-console" onClick={onToggleConsole}
        title={`${consoleOpen ? 'Close' : 'Open'} the flight console: missions, planner, rocket (M)`}>Console</button>
    </div>
  );
}

// Whether the clock is within a minute of now. The clock is silent while
// held, but the present moves on: re-read every second then.
function useLive(clock: SimClock): boolean {
  const playing = useClockValue(clock, (s) => s.playing);
  const live = useClockValue(clock, (s) => Math.abs(s.timeMs - Date.now()) < 60e3);
  const [, setTick] = useState(0);
  useEffect(() => {
    if (playing) return;
    const id = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, [playing]);
  return live;
}

function RateField({ clock }: { clock: SimClock }) {
  const rate = useClockValue(clock, (s) => s.rate);
  return (
    <div className="field rate-field">
      <label className="engraved" htmlFor="rate">Rate</label>
      <select id="rate" className="rate" value={rate} onChange={(e) => clock.setRate(Number(e.target.value))}>
        {RATES.map((r) => <option key={r.rate} value={r.rate}>{r.label}</option>)}
      </select>
    </div>
  );
}

// Annunciator, after the Shuttle's caution and warning panel: green status
// (in tolerance, never an advisory: aviation keeps green off advisories),
// amber caution, red warning. Every light is labelled (never
// colour alone); a warning sounds the master alarm, which ACK clears, but
// its light stays lit while the condition lasts.
function useLamps(mission: Mission) {
  const lamps = useSyncExternalStore(mission.subscribe, () => `${+mission.stepping}${+mission.lagging}${+mission.warning}${+mission.alarm}|${mission.warningText}`);
  return { flags: lamps.slice(0, 4), warningText: lamps.slice(5) };
}
// The master alarm, said once as it sounds (WCAG 4.1.3): the WARN lamp and
// ACK show it, and this reads its reason to a screen reader.
const WarnAlert = ({ on, text }: { on: boolean; text: string }) => (
  <span className="sr-only" role="alert">{on ? `Warning: ${text || 'a craft has crashed or the kernel refused it'}` : ''}</span>
);
const AckKey = ({ mission }: { mission: Mission }) => (
  <button className="key small master" onClick={() => mission.acknowledge()} title="Acknowledge the master alarm">Ack</button>
);
function Annunciator({ mission, live, ack = true }: { mission: Mission; live: boolean; ack?: boolean }) {
  const { flags, warningText } = useLamps(mission);
  return (
    <div className="annunciator" role="group" aria-label="Status">
      <span className="engraved status-label" aria-hidden="true">Status</span>
      <Lamp on={live} label="Live" title="The sim clock is within a minute of now" />
      <Lamp on={flags[0] === '1'} label="Kernel" title="The n-body kernel is stepping a craft" />
      <Lamp on={flags[1] === '1'} label="Lag" kind="caution" title="A craft is more than a minute behind the clock; the kernel catches up rather than take unsafe steps" />
      <Lamp on={flags[2] === '1'} label="Warn" kind="warning" title={warningText || 'A craft has crashed or the kernel refused it'} />
      {ack && flags[3] === '1' && <AckKey mission={mission} />}
    </div>
  );
}

// The band keeps one row while its groups fit and otherwise takes two on
// purpose (the clock, rate and time keys; then FLIGHT and STATUS), rather
// than letting a flex row wrap wherever it breaks. Whether they fit is
// measured: each group's own width, the gaps and the padding, against the
// band's width, so it holds at any TYPE step, craft name or held clock.
function useBandRows(phone: boolean) {
  const ref = useRef<HTMLElement>(null);
  const [rows, setRows] = useState<1 | 2>(1);
  useLayoutEffect(() => {
    const band = ref.current;
    if (!band) return;
    const measure = () => {
      const cs = getComputedStyle(band);
      const kids = [...band.children].filter((c) => getComputedStyle(c).position !== 'absolute') as HTMLElement[];
      // The status label shows only on two rows: it is not counted.
      const width = kids.reduce((w, c) => w + c.getBoundingClientRect().width - ((c.querySelector('.status-label') as HTMLElement | null)?.getBoundingClientRect().width ?? 0), 0);
      const gap = parseFloat(cs.columnGap) || 0;
      const need = width + gap * Math.max(0, kids.length - 1) + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
      // A little slack either way, so it does not flicker at the edge.
      setRows((r) => (need > band.clientWidth - (r === 1 ? 0 : 24) ? 2 : 1));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(band);
    for (const c of band.children) ro.observe(c);
    return () => ro.disconnect();
  }, [phone]);
  return { ref, rows };
}

export function TimeBand({ clock, mission, consoleOpen, onToggleConsole, following, onFollow, onFind }: {
  clock: SimClock; mission: Mission; consoleOpen: boolean; onToggleConsole: () => void; following: number | null; onFollow: (id: number) => void;
  onFind?: () => void;
}) {
  const phone = useContext(PhoneContext);
  const playing = useClockValue(clock, (s) => s.playing);
  const jump = useClockValue(clock, (s) => s.lastJump);
  const live = useLive(clock);
  const { flags, warningText } = useLamps(mission);
  const { ref: bandRef, rows } = useBandRows(phone);
  const jumpNotice = jump && (
    <div className="notice jump" role="status">
      <span>Clock set {span(jump.toMs - jump.fromMs)}</span>
      <button className="key small" onClick={() => clock.undoJump()} title={`Back to ${new Date(jump.fromMs).toISOString().slice(0, 16).replace('T', ' ')} UTC`}>Back</button>
      <button className="key small" onClick={() => clock.dismissJump()} aria-label="Dismiss">OK</button>
    </div>
  );
  const wordmark = <h1 className="wordmark">digital-orrery<span className="tagline">The real solar system, now, from NASA ephemerides</span></h1>;
  // A phone's band: the clock, one RUN key (lit while time runs) and FIND;
  // the rate, NOW, FLIGHT and the lamps are in the sheet (TimeControls),
  // and only the master alarm's ACK comes up here.
  if (phone) {
    return (
      <header className="band">
        {wordmark}
        <div className="field">
          <span className="sr-only" id="utc-label">UTC</span>
          <ClockWindow clock={clock} />
          {jumpNotice}
        </div>
        <button className="key run" aria-pressed={playing} onClick={() => clock.setPlaying(!playing)} aria-keyshortcuts="Space"
          title={playing ? 'Time runs: press to hold it (Space)' : 'Time is held: press to run it (Space)'}>Run</button>
        {flags[3] === '1' && <AckKey mission={mission} />}
        <WarnAlert on={flags[3] === '1'} text={warningText} />
        <button className="key find-key" onClick={onFind} aria-keyshortcuts="/" title="Find a body, a moon, a satellite, a spacecraft or a landing site (/)">Find</button>
      </header>
    );
  }
  return (
    <header className="band screw" ref={bandRef} data-rows={rows}>
      <span className="pnl" aria-hidden="true">PNL F1</span>
      {wordmark}
      <div className="field utc-field">
        <span className="engraved" id="utc-label">UTC</span>
        <ClockWindow clock={clock} />
        {/* The jump notice hangs just under the clock it is about, so the
            header keeps its width (inline where the header wraps). */}
        {jumpNotice}
      </div>
      <RateField clock={clock} />
      {/* RUN and HOLD latch like tape-deck keys: the lit key is the state. */}
      <div className="keys-row" role="radiogroup" aria-label="Time">
        <button className="key run" role="radio" aria-checked={playing} onClick={() => clock.setPlaying(true)} title="Run time (Space)">Run</button>
        <button className="key hold" role="radio" aria-checked={!playing} onClick={() => clock.setPlaying(false)} title="Hold time (Space)">Hold</button>
        <button className="key" onClick={() => clock.setTime(Date.now())} disabled={live} title={live ? 'Already at the present' : 'Jump to now (N)'}>Now</button>
      </div>
      <FlightField mission={mission} consoleOpen={consoleOpen} onToggleConsole={onToggleConsole} following={following} onFollow={onFollow} />
      <Annunciator mission={mission} live={live} />
      <WarnAlert on={flags[3] === '1'} text={warningText} />
    </header>
  );
}

// The phone sheet's time and flight section: what the band holds beside
// the sky (the rate, NOW, FLIGHT and the lamps), under the rail.
export function TimeControls({ clock, mission, consoleOpen, onToggleConsole, following, onFollow }: {
  clock: SimClock; mission: Mission; consoleOpen: boolean; onToggleConsole: () => void; following: number | null; onFollow: (id: number) => void;
}) {
  const live = useLive(clock);
  return (
    <section className="time-controls" aria-labelledby="time-label">
      <h2 className="strip" id="time-label">Time and flight</h2>
      <div className="time-row">
        <RateField clock={clock} />
        <button className="key" onClick={() => clock.setTime(Date.now())} disabled={live} aria-keyshortcuts="N" title={live ? 'Already at the present' : 'Jump to now (N)'}>Now</button>
      </div>
      <FlightField mission={mission} consoleOpen={consoleOpen} onToggleConsole={onToggleConsole} following={following} onFollow={onFollow} />
      <Annunciator mission={mission} live={live} ack={false} />
    </section>
  );
}
