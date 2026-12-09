// src/scene/labels.ts
//
// The bodies' and barycentres' markers and names in the HTML overlay
// (docs/frontend/panels.md, DESIGN.md's Labels in the sky): each at its
// body's projected place in whole device pixels, its dot hidden once the
// body is more than a few pixels across, hidden behind a nearer disc or on
// its planet's marker, ranked so the focus, the body pointed at and the
// focus's own stay legible where names would overprint.

import * as THREE from 'three';
import { BODIES, BODY_BY_KEY, BARYS, BARY_BY_KEY, isBary, type BaryKey, type BodyKey, type FocusKey } from './catalogue';
import { UNIT_KM } from './units';

export class BodyLabels {
  private bodies = new Map<BodyKey, HTMLDivElement>();
  private barys = new Map<BaryKey, HTMLDivElement>();
  // The labels' ranks (DESIGN.md, Labels in the sky): the focus and the
  // body pointed at (its label, or its rail row: setHover) at full
  // strength, the focus's parent and moons next, the rest lighter.
  private hoverKey: FocusKey | null = null;
  private nearFor: FocusKey | null = null;
  private near = new Set<FocusKey>();
  // A label's box, estimated from its name: Michroma's capitals with their
  // tracking advance about 1 em; the size is the sky labels' (--t-sky),
  // read again at each resize (a TYPE step resizes).
  private skyPx = 11;
  private tmp = new THREE.Vector3();
  // The bodies whose labels were placed last frame, with their discs'
  // radius in px (the scene loads the maps of those seen large enough).
  readonly seen = new Map<BodyKey, number>();

  // onPick: a label clicked.
  constructor(private overlay: HTMLElement, private onPick: (key: FocusKey) => void) {
    for (const b of BODIES) this.bodies.set(b.key, this.makeLabel(b.key, b.name));
    // Barycentres: a marker and label, no body.
    for (const b of BARYS) this.barys.set(b.key, this.makeLabel(b.key, b.short, 'bary'));
  }

  // The sky labels' type size, at each resize (a TYPE step resizes).
  measure(): void { this.skyPx = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--t-sky')) || 11; }

  private makeLabel(key: FocusKey, name: string, kind = ''): HTMLDivElement {
    const el = document.createElement('div');
    el.className = `body-marker${kind ? ` ${kind}` : ''}`;
    if (isBary(key)) el.title = BARY_BY_KEY[key].name;
    el.innerHTML = `<span class="dot"></span><span class="name">${name}</span>`;
    el.addEventListener('click', () => this.onPick(key));
    this.overlay.appendChild(el);
    return el;
  }

  // The body a rail row or a label is pointed at, or null: its label is
  // drawn at full strength, over the rest.
  setHover(key: FocusKey | null): void { this.hoverKey = key; }

  // The focus's own: its parent, its moons and its barycentre; a
  // barycentre's are its body's, and the body itself.
  private nearOf(focus: FocusKey): Set<FocusKey> {
    if (this.nearFor === focus) return this.near;
    const centre: BodyKey = isBary(focus) ? BARY_BY_KEY[focus].of : focus;
    const near = new Set<FocusKey>();
    if (centre !== focus) near.add(centre);
    const parent = BODY_BY_KEY[centre].parent;
    if (parent) near.add(parent);
    for (const b of BODIES) if (b.parent === centre) near.add(b.key);
    for (const b of BARYS) if (b.of === centre && b.key !== focus) near.add(b.key);
    this.nearFor = focus;
    return this.near = near;
  }

  // Markers and labels at each body's projected position. The dot hides once
  // the body itself is bigger than a few pixels.
  // hide: a body or barycentre, at its place (render axes, from the
  // camera), out of sight besides behind a disc: under the ground view's
  // horizon, or too faint to see by day.
  place(f: { meshes: Map<BodyKey, THREE.Mesh>; baryPos: Map<BaryKey, THREE.Vector3>; camera: THREE.Camera; w: number; h: number; pxPerRad: number; focus: FocusKey; onBody: boolean; hide?: (p: THREE.Vector3, key: FocusKey) => boolean }): void {
    const { meshes, camera, w, h, pxPerRad } = f;
    this.seen.clear();
    const dpr = window.devicePixelRatio || 1;     // the screen's pixels, not the render scale
    const screen = new Map<BodyKey, [number, number]>();
    // Discs big enough to hide what lies behind them: x, y, radius in px,
    // distance from the camera.
    const discs: [number, number, number, number][] = [];
    for (const b of BODIES) {
      const m = meshes.get(b.key)!;
      if (!m.visible) continue;                 // the Earth, from the ground
      const p = m.position;
      const ndc = this.tmp.copy(p).project(camera);
      if (ndc.z > 1 || ndc.z < -1) continue;
      const rPx = (b.radiusKm / UNIT_KM / p.length()) * pxPerRad;
      if (rPx > 4) discs.push([((ndc.x + 1) / 2) * w, ((1 - ndc.y) / 2) * h, rPx, p.length()]);
    }
    const named: { el: HTMLDivElement; x: number; y: number; key: FocusKey; r: number; rank: number }[] = [];
    const focus = f.onBody ? f.focus : null, hover = this.hoverKey;
    const near = this.nearOf(f.focus);
    // 3 the focus, 2 the body pointed at, 1 the focus's own, 0 the rest.
    const rank = (k: FocusKey) => (k === focus ? 3 : k === hover ? 2 : near.has(k) ? 1 : 0);
    const tier = (el: HTMLDivElement, k: FocusKey, r: number) => {
      el.classList.toggle('focused', r === 3);
      el.classList.toggle('hovered', r === 2);
      el.classList.toggle('near', r === 1 && k !== f.focus);
    };
    for (const b of BODIES) {
      const el = this.bodies.get(b.key)!;
      const p = meshes.get(b.key)!.position;
      const ndc = this.tmp.copy(p).project(camera);
      const behind = ndc.z > 1 || ndc.z < -1;
      if (behind || f.hide?.(p, b.key)) { el.style.display = 'none'; continue; }
      const distRender = p.length();
      const radiusPx = (b.radiusKm / UNIT_KM / distRender) * pxPerRad;
      // Whole device pixels: a fractional offset resamples the label's text.
      const x = Math.round(((ndc.x + 1) / 2) * w * dpr) / dpr, y = Math.round(((1 - ndc.y) / 2) * h * dpr) / dpr;
      screen.set(b.key, [x, y]);
      // A moon that sits on top of its planet's marker is hidden until the
      // camera is close enough to separate them (unless it is the focus or
      // pointed at).
      const ps = b.parent && b.parent !== 'sun' ? screen.get(b.parent) : undefined;
      if (ps && b.key !== f.focus && b.key !== hover && Math.hypot(x - ps[0], y - ps[1]) < 14) {
        el.style.display = 'none'; continue;
      }
      // A body behind a nearer body's disc is out of sight: so is its label.
      if (discs.some(([dx, dy, dr, dd]) => dd < distRender && Math.hypot(x - dx, y - dy) < dr)) {
        el.style.display = 'none'; continue;
      }
      el.style.display = '';
      el.style.transform = `translate(${x}px, ${y}px)`;
      const r = rank(b.key);
      named.push({ el, x, y, key: b.key, r: b.radiusKm, rank: r });
      el.classList.toggle('resolved', radiusPx > 4);
      this.seen.set(b.key, radiusPx);
      tier(el, b.key, r);
    }
    // Barycentres: hidden while they sit on their body's marker (unless
    // focused). They are drawn over discs, the Sun's or a planet's, that
    // they lie inside: the SSB is often within the Sun.
    for (const b of BARYS) {
      const el = this.barys.get(b.key)!;
      const bp = f.baryPos.get(b.key)!;
      const ndc = this.tmp.copy(bp).project(camera);
      if (ndc.z > 1 || ndc.z < -1 || f.hide?.(bp, b.key)) { el.style.display = 'none'; continue; }
      const x = Math.round(((ndc.x + 1) / 2) * w * dpr) / dpr, y = Math.round(((1 - ndc.y) / 2) * h * dpr) / dpr;
      const r = rank(b.key);
      const ps = screen.get(b.of);
      if (r < 2 && ps && Math.hypot(x - ps[0], y - ps[1]) < 14) { el.style.display = 'none'; continue; }
      el.style.display = '';
      el.style.transform = `translate(${x}px, ${y}px)`;
      tier(el, b.key, r);
      named.push({ el, x, y, key: b.key, r: 0, rank: r });
    }
    // Names that would overprint one another: the higher rank keeps its
    // name, then the larger body; the other fades under it (app.css
    // .overlap), there but not in the way, and full again when pointed at.
    // The focus and the body pointed at never fade.
    named.sort((a, b) => b.rank - a.rank || b.r - a.r);
    const boxes: [number, number, number, number][] = [];
    const em = this.skyPx, half = Math.ceil(0.75 * em) + 1;
    for (const n of named) {
      const box: [number, number, number, number] = [n.x, n.y - half, n.x + 24 + em * (n.el.textContent?.length ?? 4), n.y + half];
      const hit = n.rank < 2 && boxes.some((o) => box[0] < o[2] && o[0] < box[2] && box[1] < o[3] && o[1] < box[3]);
      n.el.classList.toggle('overlap', hit);
      if (!hit) boxes.push(box);
    }
  }

  // Everything the scene made: React's development double mount and a hot
  // reload make it twice in one page, and a page holds only about 16 WebGL
  // contexts.

  dispose(): void {
    for (const el of this.bodies.values()) el.remove();
    for (const el of this.barys.values()) el.remove();
  }
}
