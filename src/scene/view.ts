// src/scene/view.ts
//
// The view's scale and size as the layers that write the HTML overlay
// share them, and the markers they put on it.

// Pixels per radian at the centre of a view h pixels high under a
// vertical field of view of fovDeg.
export const pxPerRad = (fovDeg: number, h: number): number => h / (2 * Math.tan((fovDeg * Math.PI) / 360));

// The sky's size in CSS pixels, set by the scene at each resize, so the
// layers placing labels as they are drawn need not read clientWidth each
// frame (which forces a layout after other layers' style writes). Until
// it is set, the overlay is read.
export class ViewSize {
  private width = 0;
  private height = 0;
  constructor(private el: HTMLElement) {}
  set(w: number, h: number): void { this.width = w; this.height = h; }
  get w(): number { return this.width || this.el.clientWidth; }
  get h(): number { return this.height || this.el.clientHeight; }
}

// A body's marker in the overlay, hidden until placed: a dot and its name
// (app.css .body-marker), clicked to pick it.
export function makeMarker(overlay: HTMLElement, m: { cls: string; title: string; text: string; onClick: () => void }): HTMLDivElement {
  const el = document.createElement('div');
  el.className = `body-marker ${m.cls}`;
  el.title = m.title;
  const dot = document.createElement('span'), name = document.createElement('span');
  dot.className = 'dot'; name.className = 'name'; name.textContent = m.text;
  el.append(dot, name);
  el.style.display = 'none';
  el.addEventListener('click', m.onClick);
  overlay.appendChild(el);
  return el;
}

// A field's legend (app.css .field-legend): its title, the colour bar (its
// class), the ticks under the bar, the unit line and the source.
export interface Legend { title: string; bar: string; ticks: string[]; unit: string; source: string }
export function fillLegend(el: HTMLElement, l: Legend): void {
  el.innerHTML = '';
  const p = (cls: string, text: string) => { const e = document.createElement('p'); e.className = cls; e.textContent = text; return e; };
  const bar = document.createElement('div'); bar.className = l.bar;
  const ticks = document.createElement('p'); ticks.className = 'field-ticks';
  for (const t of l.ticks) { const s = document.createElement('span'); s.textContent = t; ticks.appendChild(s); }
  el.append(p('field-title', l.title), bar, ticks, p('field-unit', l.unit), p('field-source', l.source));
}
