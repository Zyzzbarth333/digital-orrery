// What the GPU scripts (bench-frames, bench-soak, bench-load,
// bench-textures, docs-clips) share on the command line and in their
// tables.

// The GPUs' names in a table's headings.
export const GPU_NAME = { intel: 'Intel', nvidia: 'NVIDIA' };

// The options in argv, each taken out as it is read, so that what is left
// is the positional arguments (argv itself): opt(k, d) the value after k,
// or d; flag(k) whether k is there; num(k, d) a positive number.
export function makeArgs(argv = process.argv.slice(2)) {
  const opt = (k, d = null) => { const i = argv.indexOf(k); return i < 0 ? d : argv.splice(i, 2)[1]; };
  const flag = (k) => { const i = argv.indexOf(k); return i < 0 ? false : (argv.splice(i, 1), true); };
  const num = (k, d) => { const v = Number(opt(k, d)); if (!(v > 0)) throw new Error(`${k} wants a positive number`); return v; };
  return { argv, opt, flag, num };
}

// A --size value, WIDTHxHEIGHT, as the viewport { width, height }.
export function viewOf(size) {
  const m = String(size).match(/^(\d+)x(\d+)$/);
  if (!m) throw new Error('--size wants WIDTHxHEIGHT, as 1920x1080');
  return { width: Number(m[1]), height: Number(m[2]) };
}

// The median of a's finite values (null, undefined and NaN are left out);
// NaN when there are none.
export function median(a) {
  const s = a.filter(Number.isFinite).sort((x, y) => x - y), m = s.length >> 1;
  return !s.length ? NaN : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
