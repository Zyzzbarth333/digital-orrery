// packages/physics/src/transfers.test.mjs
//
// transfers.js on its own: the patched-conic pieces the journey planner is
// built from, at their edges. Curtis's worked examples for the closed-form
// transfers are in journey.test.mjs CASE 1 and 2; here the hyperbola onto
// an asymptote (its straight-out and backwards cases), the swing-by charge
// at its ends, the B-plane aim and its inverse, the powered flyby and the
// resonant cone, each against the two-body relations it stands on.
// Curtis: Orbital Mechanics for Engineering Students, 4th ed.

import * as X from './transfers.js';
import { dot, cross, norm, unit } from './vec.js';

let failures = 0;
function check(name, ok) { console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}`); if (!ok) failures++; }
const header = (s) => { console.log('='.repeat(60)); console.log(s); console.log('='.repeat(60)); };
const near = (x, ref, tol) => Math.abs(x - ref) <= tol;
const rel = (x, ref) => Math.abs(x / ref - 1);
const deg = Math.PI / 180;
const MU_E = 398600, MU_J = 126686534;                   // Curtis Table A.2

// The outgoing asymptote of the two-body hyperbola through (r, v): its
// direction from the eccentricity vector (Curtis eq. (2.40), the true
// anomaly at infinity, eq. (2.97)) and the speed out there (vis-viva).
function asymptote(r, v, mu) {
  const h = cross(r, v), ev = cross(v, h).map((x, i) => x / mu - r[i] / norm(r)), e = norm(ev);
  const p = unit(ev), q = unit(cross(h, p)), th = Math.acos(-1 / e);
  return { u: p.map((x, i) => x * Math.cos(th) + q[i] * Math.sin(th)), speed: Math.sqrt(dot(v, v) - 2 * mu / norm(r)) };
}

header('CASE 1: the hyperbola through a point onto an asymptote (asymptoteVelocities)');
{
  // A moon's place 421,800 km from Jupiter (Io's distance), the way out at
  // 6 km/s, 50 degrees off the radius: two hyperbolas, each leaving along it.
  const r = [421800, 0, 0], w = [6 * Math.cos(50 * deg), 6 * Math.sin(50 * deg), 0.8];
  const vs = X.asymptoteVelocities(r, w, MU_J);
  let worstDir = 0, worstSpeed = 0;
  // (The angle by its sine: acos near 1 loses half the digits.)
  for (const v of vs) { const a = asymptote(r, v, MU_J); worstDir = Math.max(worstDir, dot(a.u, w) > 0 ? Math.asin(Math.min(1, norm(cross(a.u, unit(w))))) : Math.PI); worstSpeed = Math.max(worstSpeed, rel(a.speed, norm(w))); }
  console.log(`  two roots, both ${norm(vs[0]).toFixed(4)} km/s at the moon's place (vis-viva), one each way round; worst asymptote ${(worstDir / deg).toExponential(2)} deg off the way out, its speed ${worstSpeed.toExponential(2)} off`);
  check('both hyperbolas leave along the way out: within 1e-9 deg and 1e-12 of its speed', vs.length === 2 && worstDir / deg < 1e-9 && worstSpeed < 1e-12);
  check('one swings the short way round (prograde about r x w), the other the long way', vs.filter((v) => dot(cross(r, v), cross(r, w)) > 0).length === 1);
  // r along the way out: one radial hyperbola, straight out at sqrt(w^2 +
  // 2 mu / r) (vis-viva); r against it: none leaves along it.
  const out = X.asymptoteVelocities(r, [9, 0, 0], MU_J), back = X.asymptoteVelocities(r, [-9, 0, 0], MU_J);
  const vr = Math.sqrt(81 + 2 * MU_J / 421800);
  console.log(`  along the radius: ${out.length} root, ${out[0] ? out[0].map((x) => x.toFixed(6)).join(', ') : '-'} km/s (vis-viva ${vr.toFixed(6)} straight out); against it: ${back.length} roots`);
  check('r along the way out: the one radial velocity, its speed by vis-viva to 1e-12; r against it: none', out.length === 1 && rel(out[0][0], vr) < 1e-12 && out[0][1] === 0 && out[0][2] === 0 && back.length === 0);
}

header('CASE 2: the swing-by charge (swingbyMargin)');
{
  const R = 71492, M = (h) => X.swingbyMargin(R * (1 + h), R);
  const rows = [[0, Infinity], [-0.1, Infinity], [0.1, 0.81], [0.5, 0.05], [1, 0], [3, 0]];
  console.log(`  ${rows.map(([h]) => `${h} R up ${M(h).toFixed(4)}`).join(', ')} km/s; no radius ${X.swingbyMargin(1000, 0)}`);
  check('at the surface (u = 0) and below, Infinity; 0.81 km/s a tenth of a radius up and 0.05 at half (to 1e-12); none from two radii out, nor with no radius', rows.every(([h, want]) => (want === Infinity ? M(h) === Infinity : near(M(h), want, 1e-12))) && X.swingbyMargin(1000, 0) === 0);
  // Flat where it starts: V (1 - u)^2 / u has zero slope at u = 1.
  const slope = (M(1 - 1e-4) - M(1)) / 1e-4;
  console.log(`  slope just inside two radii: ${slope.toExponential(2)} km/s a radius`);
  check('it starts flat at two radii (slope under 1e-4 km/s a radius just inside)', slope >= 0 && slope < 1e-4);
}

header('CASE 3: three-level patched conics at a moon (moonExcess, moonRoots)');
{
  const rm = [421800, 0, 0], vm = [0, Math.sqrt(MU_J / 421800), 0], w = [-4, 3, 0.5];
  const roots = X.moonRoots({ rm, vm, vinf: w, mu: MU_J, rPlanet: 71492 }), best = X.moonExcess({ rm, vm, vinf: w, mu: MU_J, rPlanet: 71492 });
  console.log(`  roots: ${roots.map((x) => `${x.speed.toFixed(4)} km/s + ${x.margin.toFixed(4)} margin, periapsis ${x.rp.toFixed(0)} km${x.ahead ? ' ahead' : ''}`).join('; ')}; taken ${best.cost.toFixed(4)}`);
  check('the cheaper root is taken, and its excess about the moon is the craft\'s velocity less the moon\'s', best.cost === Math.min(...roots.map((x) => x.cost)) && norm(best.vinf.map((x, i) => x - (best.vAbout[i] - vm[i]))) === 0);
  // Arriving is leaving with time reversed: the same speeds.
  const arr = X.moonRoots({ rm, vm: vm.map((x) => -x), vinf: w.map((x) => -x), mu: MU_J, arrive: true });
  check('arriving along -w at a moon going the other way costs what leaving along w does (time reversed, to 1e-12)', arr.length === 2 && arr.every((x, i) => rel(x.speed, X.moonRoots({ rm, vm, vinf: w, mu: MU_J })[i].speed) < 1e-12));
}

header('CASE 4: the B-plane aim and the flyby it gives (bPlane, flybyFromB)');
{
  // Curtis Example 8.6's Venus approach, tilted out of the ecliptic and
  // turned about an axis across it (so the aim has both B.T and B.R), then
  // recovered from its aim point.
  const vin = [37.51 - 35.02, 2.782, 0.4], muV = 324900, rp = 6352, normal = unit(cross(vin, [0.3, -0.2, 1]));
  const f = X.flyby({ vinfIn: vin, mu: muV, rp, normal }), b = X.bPlane(vin, f.vinfOut, rp, muV);
  const g = X.flybyFromB({ vinfIn: vin, mu: muV, bT: b.bT, bR: b.bR });
  const off = norm(g.vinfOut.map((x, i) => x - f.vinfOut[i])) / norm(vin);
  console.log(`  aim (${b.bT.toFixed(1)}, ${b.bR.toFixed(1)}) km, |B| ${Math.hypot(b.bT, b.bR).toFixed(3)} (eq. (8.71): ${X.aimingRadius(rp, norm(vin), muV).toFixed(3)}); back to periapsis ${g.rp.toFixed(6)} km, turn ${(g.delta / deg).toFixed(6)} deg, the way out ${off.toExponential(2)} off`);
  check('|B| is the aiming radius, eq. (8.71), to 1e-12', rel(Math.hypot(b.bT, b.bR), X.aimingRadius(rp, norm(vin), muV)) < 1e-12);
  check('the aim point gives back the periapsis (1e-9 km), the turn (1e-12 rad) and the way out (1e-12)', near(g.rp, rp, 1e-9) && near(g.delta, f.delta, 1e-12) && off < 1e-12);
  check('an aim at the centre turns the craft straight back', (() => { const c = X.flybyFromB({ vinfIn: vin, mu: muV, bT: 0, bR: 0 }); return c.rp === 0 && c.delta === Math.PI && c.vinfOut.every((x, i) => x === -vin[i]); })());
}

header('CASE 5: the powered flyby (poweredFlyby)');
{
  // 5 km/s in and out at the Earth, turned 53.1 degrees (acos 3/5): a turn
  // the Earth can give above 300 km (89.6 degrees there), so no burn, and
  // the periapsis is the one whose two half-hyperbolas turn it (eq. (8.75)).
  const muE = MU_E, vi = [3, 4, 0], vo = [5, 0, 0], d = Math.acos(3 / 5);
  const p = X.poweredFlyby({ vinfIn: vi, vinfOut: vo, mu: muE, rpMin: 6678 });
  console.log(`  equal speeds, ${(d / deg).toFixed(3)} deg: periapsis ${p.rp.toFixed(3)} km, turn there ${(X.turnAngle(p.rp, 5, muE) / deg).toFixed(9)} deg, burns ${p.periapsisDv} and ${p.steerDv} km/s`);
  check('equal speeds: no burn at periapsis nor at the edge, and the periapsis turns it acos(3/5) (1e-9 deg)', p.periapsisDv === 0 && p.steerDv === 0 && !p.tooTight && near(X.turnAngle(p.rp, 5, muE) / deg, d / deg, 1e-9));
  // A turn too wide for the lowest pass (163.7 degrees): at rpMin, and the
  // rest steered at the edge, 2 v sin(missing / 2).
  const vw = [-4, -3, 0], q = X.poweredFlyby({ vinfIn: vi, vinfOut: vw, mu: muE, rpMin: 6678 }), missing = q.delta - X.turnAngle(6678, 5, muE);
  console.log(`  ${(q.delta / deg).toFixed(3)} deg: at ${q.rp} km, ${(missing / deg).toFixed(3)} deg left, steered ${q.steerDv.toFixed(6)} km/s (2 v sin(missing/2): ${(2 * 5 * Math.sin(missing / 2)).toFixed(6)})`);
  check('too wide: at rpMin, and the rest steered at 2 v sin(missing/2) (1e-12)', q.tooTight && q.rp === 6678 && near(q.steerDv, 2 * 5 * Math.sin(missing / 2), 1e-12));
}

header('CASE 6: the resonant cone (resonantCone, resonantVinf)');
{
  // The Earth at 1 au, a 2:1 return (Galileo's two years from Earth back
  // to Earth, 1990-92) at 9 km/s.
  const muS = 1.32712440018e11, rB = [1.495978707e8, 0, 0], vB = [0, 29.78, 0], TB = 365.25 * 86400;
  const c = X.resonantCone({ r: norm(rB), vB, mu: muS, vinf: 9, N: 2, M: 1, TB });
  const worst = [0, 60, 135, 250].map((phi) => {
    const w = X.resonantVinf({ rB, vB, vinf: 9, theta: c.theta, phi: phi * deg }), v = vB.map((x, i) => x + w[i]);
    return Math.max(rel(norm(w), 9), Math.abs(Math.acos(dot(unit(w), unit(vB))) - c.theta), rel(norm(v), c.vsc));
  }).reduce((a, b) => Math.max(a, b));
  console.log(`  2:1 at 9 km/s: a ${(c.a / 1.495978707e8).toFixed(4)} au (2^(2/3) = ${(2 ** (2 / 3)).toFixed(4)}), theta ${(c.theta / deg).toFixed(3)} deg, the craft at ${c.vsc.toFixed(4)} km/s; worst at four clock angles ${worst.toExponential(2)}`);
  check('the period is twice the body\'s (a = 2^(2/3) au to 1e-12 of the body\'s own Kepler a)', rel(c.a, Math.cbrt(muS * (2 * TB / (2 * Math.PI)) ** 2)) < 1e-12 && c.feasible);
  check('at any clock angle the excess is 9 km/s, theta off the body\'s velocity, and the craft\'s speed the cone\'s (1e-12)', worst < 1e-12);
}

header('CASE 7: the burns at each end (departureDv, captureDv)');
{
  const r = 6678, vc = Math.sqrt(MU_E / r);
  console.log(`  from rest at infinity: departure ${X.departureDv(0, MU_E, r).toFixed(9)} km/s ((sqrt 2 - 1) v_c ${((Math.SQRT2 - 1) * vc).toFixed(9)}); into a parabola ${X.captureDv(0, MU_E, r, 1)}`);
  check('leaving onto a parabola costs (sqrt 2 - 1) v_c (1e-12); a capture into one from rest at infinity costs nothing', near(X.departureDv(0, MU_E, r), (Math.SQRT2 - 1) * vc, 1e-12) && X.captureDv(0, MU_E, r, 1) === 0);
  check('a capture into the circle is the departure from it run backwards, bit for bit', [0.5, 3, 9].every((v) => X.captureDv(v, MU_E, r, 0) === X.departureDv(v, MU_E, r)));
}

console.log(failures ? `RESULT: ${failures} check(s) FAILED` : 'RESULT: all checks PASSED');
process.exit(failures ? 1 : 0);
