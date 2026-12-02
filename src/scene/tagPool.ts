// src/scene/tagPool.ts
//
// Small labels at screen points in the overlay, kept in a pool and reused
// from frame to frame (the guides' and the magnetic fields' tags; a click
// on one opens its plate: OrreryScene's overlay click). Each frame:
// begin(), a tag() for each shown, then end() hides the rest.

export class TagPool {
  private tags: HTMLDivElement[] = [];
  private count = 0;
  constructor(private overlay: HTMLElement) {}

  begin(): void { this.count = 0; }

  tag(at: [number, number], text: string, cls: string, title: string, dy = 0): void {
    let el = this.tags[this.count];
    if (!el) { el = document.createElement('div'); this.overlay.appendChild(el); this.tags.push(el); }
    this.count++;
    if (el.textContent !== text) el.textContent = text;
    if (el.className !== cls) el.className = cls;
    if (el.title !== title) el.title = title;
    el.style.display = '';
    el.style.transform = `translate(${Math.round(at[0])}px, ${Math.round(at[1] + dy)}px)`;
  }

  end(): void { for (let i = this.count; i < this.tags.length; i++) this.tags[i].style.display = 'none'; }

  dispose(): void { for (const t of this.tags) t.remove(); }
}
