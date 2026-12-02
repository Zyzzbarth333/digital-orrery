// Page code the GPU scripts share, as strings for the DevTools protocol to
// run in the app (window.orrery, exposed by ?debug).

// Wraps the scene's frame callback once, keeping each frame's cost (the
// app's render callback plus a one-pixel readPixels, which waits for the
// GPU to finish it: CPU and GPU time together) and start in
// orrery.__bench.cost and .start. OrreryScene.frame asks for the next frame
// with this.frame, so the wrapper stays in the loop. A script adds to it
// with page code: state (more fields of __bench, after a comma), setup (run
// once, before the wrapper goes in), before and after (each frame, around
// the timed part).
export const frameHook = ({ state = '', setup = '', before = '', after = '' } = {}) => `(() => {
  const o = window.orrery;
  if (o.__bench) return true;
  const frame = o.frame, gl = o.renderer.getContext(), px = new Uint8Array(4);
  const s = o.__bench = { cost: [], start: []${state} };${setup}
  o.frame = (now) => {${before}
    const t0 = performance.now();
    frame(now);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    s.cost.push(performance.now() - t0);
    s.start.push(t0);${after}
  };
  return true;
})()`;

// A statement for a requestAnimationFrame tick installed before the app's
// scripts: it sets t.sky when the sky first shows (any map) and t.full when
// its full map is up (the preview has left the surfaces' cache then), to
// the time the expression now gives.
export const skyWatch = (t, now) => `{
    const o = window.orrery, s = o && o.stars, m = o && o.manifest;
    if (s && ${t}.sky === null) ${t}.sky = ${now};
    if (s && m && m.stars && ${t}.full === null && !o.surfaces.cache.has(m.stars.preview) && o.surfaces.cache.has(m.stars.map)) ${t}.full = ${now};
  }`;
