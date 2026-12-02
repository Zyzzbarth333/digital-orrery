// src/app/find-rank.ts
//
// How FIND (find.tsx) ranks what it finds, and how it writes a
// designation: plain functions, so find-rank.test.mjs can pin them.

// How many of each kind the list shows.
export const PER_GROUP = 3;

// Names compared without case, accents or apostrophes ("Chang'e", "Hiʻiaka").
export const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/['’ʻ]/g, '').toLowerCase();
// How well a name matches a folded query: 0 exactly, 1 from its start, 2
// from a word's start, 3 anywhere in it; -1 not at all.
export function rank(name: string, q: string): number {
  const n = fold(name);
  if (n === q) return 0;
  if (n.startsWith(q)) return 1;
  const i = n.indexOf(q);
  if (i < 0) return -1;
  return /[\s\-(/]/.test(n[i - 1]) ? 2 : 3;
}
// The best `limit` of a catalogue for a query, by the best of each one's
// names, in the catalogue's order among equals.
export function best<T>(items: readonly T[], query: string, names: (t: T) => (string | undefined)[], limit = PER_GROUP): T[] {
  const q = fold(query.trim());
  if (!q) return [];
  const scored: [number, number, T][] = [];
  items.forEach((t, k) => {
    const r = Math.min(...names(t).map((n) => (n ? rank(n, q) : -1)).map((x) => (x < 0 ? Infinity : x)));
    if (r !== Infinity) scored.push([r, k, t]);
  });
  return scored.sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, limit).map((s) => s[2]);
}

// A provisional designation held on one line ("C/1955 N1", "2014 FE72",
// "S/2023 S 38"), so a long name wraps before it, not inside it.
export const keepDesignation = (s: string) => s.replace(/\b((?:[CPDXIS]\/)?\d{4}) ([A-Z]{1,2}\d*)(?: (\d+))?\b/g, (_, y, l, n) => `${y} ${l}${n ? ` ${n}` : ''}`);
