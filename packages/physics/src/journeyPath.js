// packages/physics/src/journeyPath.js
//
// A solved journey (journey.js) as points to draw: every arc, the burns'
// places, the burn nodes with their frames and each flyby's B-plane axes.
// km about each arc's central body, ecliptic J2000.

import { propagate } from './orbital.js';
import * as X from './transfers.js';
import { bodyInfo, relState } from './journeyBodies.js';
import { excessIn } from './journeyLeg.js';

// Points along every arc of the solution (about each arc's central body,
// ecliptic km), with the burns' places: { arcs: [{ central, leg, pts }],
// marks: [{ central, at, ms, label, dv, kind }] }.
export function journeyPath(sol, perArc = 160) {
  const arcs = [], marks = [];
  for (const leg of sol.legs) {
    if (!leg.ok) continue;
    for (const arc of leg.arcs) {
      const T = (arc.t2 - arc.t1) / 1000, pts = [arc.r1];
      for (let i = 1; i <= perArc; i++) {
        const s = propagate(arc.r1, arc.v1, (T * i) / perArc, arc.mu);
        if (s && s.r.every(Number.isFinite)) pts.push(s.r);
      }
      arcs.push({ central: leg.central, leg: leg.index, pts, t1: arc.t1, t2: arc.t2 });
    }
  }
  const at = (key, central, ms) => (key === central ? [0, 0, 0] : relState(key, central, ms).r);
  for (const b of sol.burns) {
    const leg = sol.legs[b.leg];
    const central = leg.central;
    let pos;
    if (b.kind === 'mid' && leg.mid) pos = leg.mid.r;
    else if (b.kind === 'mid') pos = leg.arcs[1]?.r1 ?? leg.arcs[0].r1;
    else if (leg.geometry === 'local') pos = b.kind === 'depart' ? leg.arcs[0].r1 : propagate(leg.arcs.at(-1).r1, leg.arcs.at(-1).v1, (leg.arcs.at(-1).t2 - leg.arcs.at(-1).t1) / 1000, leg.mu ?? bodyInfo(central).mu)?.r ?? [0, 0, 0];
    else if (b.kind === 'depart' || b.kind === 'ascend') pos = leg.ringDep ?? at(leg.endA ?? b.body, central, b.ms);
    else pos = leg.ringArr ?? at(leg.endB ?? b.body, central, b.ms);
    if (b.kind === 'node') continue;
    marks.push({ central, at: pos, ms: b.ms, label: b.label, dv: b.dv, kind: b.kind });
  }
  // Burn nodes, with their frames for the handles; and at each flyby, its
  // aim point's B-plane axes (T, R in the central body's frame).
  for (const leg of sol.legs) {
    for (const n of leg.nodes ?? []) marks.push({ central: leg.central, at: n.r, ms: n.ms, label: 'Node', dv: n.dv, kind: 'node', id: `node:${leg.index}:${n.id}`, frame: n.frame });
  }
  sol.flybys.forEach((f, k) => {
    if (!f) return;
    // (The axes of the excess the flyby turns, as its B·T and B·R are:
    // about a moon, the moon's, unless the next leg leaves it via its
    // planet, where an aim by hand still turns the planet's: shapeLeg.)
    const leg = sol.legs[k], inV = sol.legs[k + 1]?.moonDep ? leg?.vinfArr : excessIn(leg);
    if (!inV) return;
    const ax = X.bPlaneAxes(inV);
    marks.push({ central: leg.central, at: at(leg.endB ?? f.body, leg.central, f.ms), ms: f.ms, label: `Aim at ${bodyInfo(f.body).name}`, dv: f.dv, kind: 'aim', id: `aim:${k}`, frame: { T: ax.T, R: ax.R, N: ax.S }, b: [f.bT, f.bR] });
  });
  return { arcs, marks };
}
