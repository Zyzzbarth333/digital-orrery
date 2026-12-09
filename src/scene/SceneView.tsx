// src/scene/SceneView.tsx
//
// Hosts the imperative three.js scene in React. The scene owns its render
// loop; React only mounts it and passes focus changes both ways.

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { SceneClock } from '../types/clock';
import { OrreryScene } from './OrreryScene';
import { missingDataSets } from './dataCheck';
import { loadState, onLoadChange, type LoadJob } from '../browser/loadQueue.js';
import type { FocusKey } from './catalogue';
import type { Frame } from './OrreryScene';

interface Props {
  clock: SceneClock;
  focus: FocusKey;
  onFocusChange: (key: FocusKey) => void;
  frame?: Frame;                                         // orbits about the Sun or the SSB
  onReady?: (scene: OrreryScene) => void;
  onFrame?: (timeMs: number, jumps: number) => void;   // used only without WebGL
  insetRight?: number;                                  // px of the sky covered on the right (the console)
  insetBottom?: number;                                 // px covered from the bottom (a phone's sheet)
  view: { kind: 'focus' | 'follow'; name: string };    // what the camera is on, for the view plate
  flying?: boolean;
  grounded?: boolean;                                    // standing on the Earth (OrreryScene.standAt)
  panned?: boolean;                                      // the camera panned off what it is on
  onCentre?: () => void;                                 // back onto it (C)
  onHome?: () => void;                                   // the opening view (H)
  onView?: (s: ViewStep) => void;                        // a step of the view (the plate's pad)
  // On a phone (docs/frontend/phone.md) the view plate rides on the sheet's
  // top edge and the touch hint is a line of its peek: where to put them.
  plateHost?: HTMLElement | null;
  hintHost?: HTMLElement | null;
  // The chart view (src/app/chart-view.tsx): drawn in the sky's cell while
  // it is on, the 3D labels and the view plate hidden; onChart opens it
  // (the plate's CHART key), absent where there is nothing to chart.
  chart?: ReactNode;
  chartOn?: boolean;
  chartName?: string | null;
  onChart?: () => void;
  // On the ground, the band across the top of the sky (src/app/ground-band.tsx),
  // with the load readout under it.
  band?: ReactNode;
}

// The view plate names what the camera is on, with two cues for the mode
// (word and glyph: a circle for a body, a diamond for a craft, as in the
// sky), and says when a flight is under way and how to stop it, or that
// the camera stands on the ground and how to leave. Its keys:
// CENTRE while the camera is panned off what it is on, and HOME.
// The view plate's pad: a step each way and closer or farther, as word keys
// (the drag, wheel and pinch without a gesture; Shift and the arrows, and
// [ and ], from the keyboard).
export type ViewStep = 'up' | 'down' | 'left' | 'right' | 'in' | 'out';
const PAD: [ViewStep, string, string][] = [
  ['up', 'Up', 'Turn the view up (Shift ↑)'], ['in', 'In', 'Zoom in ( ] )'],
  ['left', 'Left', 'Turn the view left (Shift ←)'], ['down', 'Down', 'Turn the view down (Shift ↓)'], ['right', 'Right', 'Turn the view right (Shift →)'], ['out', 'Out', 'Zoom out ( [ )'],
];

// What is loading, in a readout window at the sky's top left, while
// anything is (src/browser/loadQueue.js): the most urgent download open,
// its bytes so far, and how many more wait. Dark (gone) when nothing is,
// and it fades in only after half a second, so a quick load never flashes
// it. Redrawn at most four times a second.
function LoadReadout() {
  const [jobs, setJobs] = useState<{ open: LoadJob[]; waiting: LoadJob[] }>({ open: [], waiting: [] });
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const read = () => { timer = null; const s = loadState(); setJobs({ open: s.open.map((j) => ({ ...j })), waiting: s.waiting }); };
    const off = onLoadChange(() => { timer ??= setTimeout(read, 250); });
    read();
    return () => { off(); if (timer) clearTimeout(timer); };
  }, []);
  const now = jobs.open.find((j) => j.lane === 'first') ?? jobs.open[0];
  if (!now) return null;
  const more = jobs.open.length - 1 + jobs.waiting.length;
  const mb = (b: number) => (b / 1e6).toFixed(1);
  return (
    <div className="load-readout" role="status">
      <span className="engraved">Loading</span>
      <span className="name">{now.label}</span>
      {now.total > 0 && <span className="bytes" aria-hidden="true">{mb(now.got)} / {mb(now.total)} MB</span>}
      {more > 0 && <span className="more">+{more} queued</span>}
    </div>
  );
}

function ViewPlate({ view, flying, grounded, panned, onCentre, onHome, onView, onChart, chartName }: { view: Props['view']; flying: boolean; grounded: boolean; panned: boolean; onCentre?: () => void; onHome?: () => void; onView?: (s: ViewStep) => void; onChart?: () => void; chartName?: string | null }) {
  const [pad, setPad] = useState(false);
  const padId = useId();
  return (
    <div className={`view-plate${flying ? ' flying' : ''}${panned ? ' panned' : ''}`}>
      {pad && onView && (
        <div className="view-pad" id={padId} role="group" aria-label="Turn and zoom the view">
          {PAD.map(([s, label, title]) => <button key={s} type="button" className={`key small pad-${s}`} onClick={() => onView(s)} title={title}>{label}</button>)}
        </div>
      )}
      <span role="status" aria-live="polite" className="view-status">
        <span className={`mode m-${view.kind}`} aria-hidden="true" />
        <span className="engraved">{view.kind === 'focus' ? 'Focus' : 'Follow'}</span>
        <span className="name">{view.name}</span>
        {flying && <span className="enroute">En route · <kbd>Esc</kbd> stop</span>}
        {grounded && !flying && <span className="enroute">On the ground · <kbd>Esc</kbd> leave</span>}
        {panned && !flying && !grounded && <span className="enroute">Panned</span>}
      </span>
      {panned && !flying && onCentre && (
        <button type="button" className="key small" onClick={onCentre} aria-keyshortcuts="C" title={`Put the view back on ${view.name} (C, or double-click the sky)`}>Centre</button>
      )}
      {onHome && <button type="button" className="key small" onClick={onHome} aria-keyshortcuts="H" title="Back to the opening view, the Sun from above the inner planets (H)">Home</button>}
      <button type="button" className="key small chart-key" onClick={onChart} disabled={!onChart} aria-keyshortcuts="K"
        title={onChart ? `A flat chart of ${chartName ?? 'the body'}: relief, sheets and names (K)` : `No map of ${chartName ?? 'this'} to chart`}>Chart</button>
      {onView && <button type="button" className="key small" aria-expanded={pad} aria-controls={pad ? padId : undefined} onClick={() => setPad(!pad)}
        title="Keys to turn and zoom the view without dragging (also Shift and the arrows, [ and ])">View</button>}
    </div>
  );
}

export function SceneView({ clock, focus, onFocusChange, onReady, onFrame, insetRight = 0, insetBottom = 0, view, flying = false, grounded = false, frame = 'sun', panned = false, onCentre, onHome, onView, plateHost = null, hintHost = null, chart = null, chartOn = false, chartName = null, onChart, band = null }: Props) {
  const hostRef = useRef<HTMLElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<OrreryScene | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // A first-visit hint for touch (on phones only: a line of the sheet's
  // peek): it goes at the first touch of the sky and stays gone for this browser.
  const [hint, setHint] = useState(() => { try { return localStorage.getItem('orrery.touchHint') !== 'seen'; } catch { return true; } });
  const seen = () => { if (!hint) return; setHint(false); try { localStorage.setItem('orrery.touchHint', 'seen'); } catch { /* private window */ } };
  const [lost, setLost] = useState(false);

  useEffect(() => {
    let scene: OrreryScene;
    try {
      scene = new OrreryScene(hostRef.current!, overlayRef.current!, clock);
    } catch (e) {
      // No WebGL (GPU off or blocked): keep the panels, explain the blank
      // view, and run the clock (and the mission) from a frame loop of our
      // own, since the scene's loop is what normally advances them.
      setFailed(e instanceof Error ? e.message : String(e));
      // A 100 ms timer, not animation frames: nothing is drawn, the panels
      // refresh ten times a second, and timers run where frames do not.
      let last = performance.now();
      const timer = setInterval(() => {
        const now = performance.now();
        clock.tick((now - last) / 1000);
        last = now;
        onFrame?.(clock.snapshot.timeMs, clock.snapshot.jumps);
      }, 100);
      return () => clearInterval(timer);
    }
    scene.onFocusChange = onFocusChange;
    scene.onContextLost = setLost;
    sceneRef.current = scene;
    onReady?.(scene);
    return () => { scene.dispose(); sceneRef.current = null; };
    // The scene lives for the component's lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clock]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (scene && scene.focus !== focus) scene.focusOn(focus);
  }, [focus]);

  useEffect(() => { sceneRef.current?.setInsetRight(insetRight); }, [insetRight]);
  useEffect(() => { sceneRef.current?.setInsetBottom(insetBottom); }, [insetBottom]);

  useEffect(() => { sceneRef.current?.setFrame(frame); }, [frame]);

  // The data in public/ (ADR-0001): a clone without it says how to get it.
  const [missing, setMissing] = useState<string[]>([]);
  useEffect(() => { let on = true; void missingDataSets(import.meta.env.BASE_URL).then((m) => { if (on) setMissing(m); }); return () => { on = false; }; }, []);

  return (
    // The sky is the page's main content (a landmark a screen reader can jump to).
    <main className="scene-host" ref={hostRef} onPointerDown={seen} aria-label={chartOn ? 'Chart' : 'Sky'} data-chart={chartOn || undefined}>
      <div className="scene-overlay" ref={overlayRef} />
      {chart}
      {band ? <div className="sky-top">{band}{!failed && <LoadReadout />}</div> : !failed && <LoadReadout />}
      {hint && !failed && hintHost && createPortal(<p className="touch-hint">Tap a name to fly there · drag to turn · two fingers to pan and zoom</p>, hintHost)}
      {!failed && !chartOn && (plateHost
        ? createPortal(<ViewPlate view={view} flying={flying} grounded={grounded} panned={panned} onCentre={onCentre} onHome={onHome} onView={onView} onChart={onChart} chartName={chartName} />, plateHost)
        : <ViewPlate view={view} flying={flying} grounded={grounded} panned={panned} onCentre={onCentre} onHome={onHome} onView={onView} onChart={onChart} chartName={chartName} />)}
      {missing.length > 0 && (
        <div className="scene-error caution" role="alert">
          The app's data is missing here ({missing.join(', ')}). In a clone, run “npm run data” to fetch it, then reload.
          <small>public/manifest.json lists what it should hold (README, Quick start).</small>
        </div>
      )}
      {lost && !failed && (
        <div className="scene-error caution" role="alert">
          The graphics card dropped the 3D view (this happens after sleep or a driver reset). It comes back when the browser restores it; the panels and the clock keep running.
        </div>
      )}
      {failed && (
        <div className="scene-error caution" role="alert">
          The 3D view needs WebGL, which this browser could not start. The data panels still work.
          <small>{failed}</small>
        </div>
      )}
    </main>
  );
}
