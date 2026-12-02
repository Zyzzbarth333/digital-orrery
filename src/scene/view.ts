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
