// src/scene/controls.ts
//
// The sky's pointer and wheel gestures, as the camera's moves
// (docs/frontend/camera.md): the scene decides what each does to the
// camera rig. A drag turns the camera about its pivot; a right-drag, a
// middle-drag or a Shift-drag pans it, moving the pivot off the body
// (camera.md#panning). On touch, one finger turns and two pan (their
// midpoint) and pinch-zoom (their spread); lifting one goes back to
// turning from where the other is, so the view does not jump. A press
// that does not move is a click; a double-click recentres.

// A drag's turn, rad per CSS pixel.
export const TURN_PER_PX = 0.005;

export interface Gestures {
  turn(dAz: number, dEl: number): void;      // rad
  pan(dx: number, dy: number): void;         // CSS px
  zoom(factor: number): void;
  click(clientX: number, clientY: number, touch: boolean): void;
  hover(at: { x: number; y: number; touch: boolean } | null): void;   // px on the element
  recentre(): void;
}

export function attachPointer(el: HTMLElement, g: Gestures): void {
  const down = new Map<number, { x: number; y: number }>();
  let mode: 'turn' | 'pan' = 'turn';
  let lx = 0, ly = 0, spread = 0;
  // Where a press began, how far it has moved and with which button: a
  // press that does not move (a click) is picked.
  let sx = 0, sy = 0, travel = 0, button = 0;
  const mid = () => {
    let x = 0, y = 0;
    for (const p of down.values()) { x += p.x; y += p.y; }
    return [x / down.size, y / down.size];
  };
  const gap = () => { const [a, b] = [...down.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  el.addEventListener('pointerdown', (e) => {
    if (down.size >= 2) return;                 // a third finger: ignored
    down.set(e.pointerId, { x: e.clientX, y: e.clientY });
    el.setPointerCapture(e.pointerId);
    g.hover(null);                    // the tag goes while pressed; the next move brings it back
    if (down.size === 1) {
      mode = e.button === 2 || e.button === 1 || e.shiftKey ? 'pan' : 'turn';
      [lx, ly] = [e.clientX, e.clientY]; sx = lx; sy = ly; travel = 0; button = e.button;
    } else {
      mode = 'pan';
      [lx, ly] = mid(); spread = gap(); travel = Infinity;   // a two-finger touch is never a click
    }
  });
  const end = (e: PointerEvent) => {
    if (!down.has(e.pointerId)) return;
    down.delete(e.pointerId);
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
    if (down.size === 1) { [lx, ly] = mid(); mode = 'turn'; return; }   // one finger left: it turns
    if (e.type === 'pointerup' && travel < 4 && button === 0) g.click(sx, sy, e.pointerType === 'touch');
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('pointerleave', () => g.hover(null));
  el.addEventListener('pointermove', (e) => {
    const p = down.get(e.pointerId);
    if (!p) {
      const box = el.getBoundingClientRect();
      g.hover({ x: e.clientX - box.left, y: e.clientY - box.top, touch: e.pointerType === 'touch' });
      return;
    }
    g.hover(null);
    p.x = e.clientX; p.y = e.clientY;
    const [x, y] = mid();
    if (down.size === 1) travel = Math.max(travel, Math.hypot(x - sx, y - sy));
    if (mode === 'pan') g.pan(x - lx, y - ly);
    else g.turn(-(x - lx) * TURN_PER_PX, (y - ly) * TURN_PER_PX);
    if (down.size === 2) {
      const d = gap();
      if (spread > 0 && d > 0) g.zoom(spread / d);
      spread = d;
    }
    lx = x; ly = y;
  });
  // The right button pans, so its menu is not wanted over the sky.
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  // A double-click on the sky puts the pivot back on the body.
  el.addEventListener('dblclick', () => g.recentre());
}

// The wheel's zoom factor: lines are 3 % of a page; pixels as they come.
export function wheelZoom(e: WheelEvent): number {
  const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 800 : e.deltaY;
  return Math.exp(dy * 0.0015);
}
