# The 3D scene

How the front end draws the solar system at true scale and true positions.
Code: `src/scene/` (three.js, TypeScript) and `src/app/` (React panels).
Nothing in `packages/physics/src/` depends on it.

## True scale, true positions

Every body is drawn at its real size and shape (below) and at its
ephemeris position for the sim time; nothing is enlarged or moved for visibility. At most zoom levels
that makes the planets far smaller than a pixel, so each body also carries an
HTML marker (a ring and its name) at its projected position. The ring hides
once the body's disc is wider than 4 px, and a moon's marker hides while it
sits within 14 px of its planet's, unless the moon is focused.

Positions come from `helioStateEcl` in `packages/physics/src/ephemeris.js`, re-read
every frame:
- **Every planet, Pluto and the Moon, 2000–2050:** DE442 itself, through a
  Chebyshev table, within a metre
  ([ephemerides](../physics/ephemerides-and-gm.md#de442-in-the-app)).
  Mars to Pluto are system barycentres, drawn at their own centres, offset
  by their moons' pull.
- **Outside those years:** astronomy-engine, within 1×10⁻⁴ of each planet's
  distance from the Sun against DE442 (335,000 km for Neptune); see
  [validation](../validation.md#ephemeris-and-porkchop-porkchoptestmjs).
  Its planets are system barycentres too.
- **The SSB** (the SSB frame, the Sun's path): DE442's own inside the
  table; outside it, summed over every body.
- **At the table's ends** each body blends from DE442 into astronomy-engine
  over 30 days (Earth) to 8 years (Pluto), so no orbit line kinks where one
  gives way to the other
  ([ephemerides](../physics/ephemerides-and-gm.md#at-the-tables-ends)).
- **Twenty major moons** of Mars to Pluto: astronomy-engine's Galilean
  moons and JPL's mean elements, within 0.3 % of their orbits' radii for
  most; see [Moons](moons.md).

## Shapes

Each body is its IAU triaxial ellipsoid, from NAIF's pck00011 (`radiiKm` in
`catalogue.ts`, from `packages/physics/src/pck.data.js`; table in
[orientation](../physics/orientation.md#shapes)). Every mesh is one unit
sphere with its poles on local $Z$, scaled to $(a, b, c)$ along local $X$,
$Y$, $Z$ and turned each frame to the body-fixed axes of
[orientation](../physics/orientation.md), so the semi-axes lie along the
body's prime meridian, 90° east of it and its pole. Saturn is 9.8 % flatter
at the poles than at the equator, Jupiter 6.5 %, and Phobos is
26 × 23 × 18 km with its long axis toward Mars.

![Saturn and Jupiter on main (spheres of the mean radius) and as their IAU
ellipsoids](shapes-saturn-jupiter.jpg)

What a non-uniform scale changes, and how each part handles it:
- **Shading** (`bodyMaterial.ts`): the normal is the inverse transpose of
  the model matrix times the sphere's, so the terminator and the
  Lommel-Seeliger and Lambert terms follow the flattened surface. Maps are
  still looked up by the planetocentric longitude and latitude of the
  surface point (the convention of the USGS and IAU maps), and a normal
  map's east-north-up slope is turned about the ellipsoid's own normal.
- **Eclipses:** an occluder is an ellipsoid. In its body frame scaled to a
  unit sphere (rows $X/a$, $Y/b$, $Z/c$) whether a line from a point to
  the Sun meets it is unchanged, so the disc-overlap formula of
  [lighting](lighting.md#eclipses) runs there with the occluder exactly a
  unit sphere; the Sun's disc, stretched by under the flattening, is taken
  as a disc of its radius times $(abc)^{-1/3}$. For a sphere this is the
  old formula exactly (`ELLIPSOID_SHADOW`). Saturn's shadow on its rings
  is worked the same way.
- **The rings' shadow on Saturn:** the ray to the Sun meets the equatorial
  plane whatever the surface's shape, so it is unchanged.
- **Earth's atmosphere** (`atmosphere.ts`): the shell is the ellipsoid
  scaled by $R_t/R_g$ and turned with the Earth. Its shader, and the
  sunlight reaching the ground, work in the body frame scaled so the
  ellipsoid is the sphere of the mean radius $R_g$ (`atmoShape`), and
  convert step lengths back to km; for the Earth that scale is within
  0.3 % of 1, so the scattering is unchanged and the air follows the
  surface instead of floating 14 km over the poles.
- **Camera:** the closest approach is 1.2 times the largest semi-axis
  (`maxRadiusKm`), so the camera never ends inside an equatorial bulge or
  Phobos's long end. Arrival and the remembered zoom stay in mean radii.
- **Markers and label occlusion** keep the sphere of the mean radius: a
  label is hidden behind a disc of that radius, off by under 7 % of the
  disc at the limb (Saturn's pole).

## Frame and units

The scene frame is heliocentric ecliptic J2000, with ecliptic north up on
screen (three.js is $y$-up); orbits and distances can be given about the
solar system barycentre instead ([Barycentres](barycentres.md)):

$$
(x, y, z)_\text{render} = \frac{1}{1000\ \text{km}}\,
\left(x,\ z,\ -y\right)_\text{ecliptic} - \text{camera}.
$$

One render unit is 1000 km (`UNIT_KM` and `toRender` in
[`units.ts`](../../src/scene/units.ts)). The ecliptic conversion from J2000
equatorial uses the mean obliquity at J2000, 23.4392911°
([frames](../physics/frames-and-time.md)). The bodies' states, a planet at its
own centre and its moons about it, are worked out in
[`bodyState.ts`](../../src/scene/bodyState.ts).

## Floating origin

A 32-bit GPU float has 24 bits of mantissa, so at Neptune's distance
($4.5\times10^9$ km) it cannot resolve anything under about 270 km, and an
Earth-sized sphere would visibly jitter. The scene therefore keeps every
position in 64-bit JavaScript numbers in kilometres, and before each frame
subtracts the camera's position from them. The camera sits at the render
origin, so whatever is near it (the focused body) is drawn with full
precision; whatever is far away has large coordinates, but its errors are
far below a pixel.

A logarithmic depth buffer covers the depth range, from the near plane to a
far plane of $10^{10}$ render units, with no visible z-fighting. Three.js
writes each fragment's depth as $\log_2(1 + w) / \log_2(\text{far} + 1)$,
with $w$ its distance along the view axis, so the depth's precision does
not depend on the near plane, which only decides what is clipped. The near
plane is a tenth of the camera's distance from its pivot, between 1 m and
1 km: 1 km for anything followed from beyond 10 km, as before, and 5 m for a
craft followed from 50 m ([Camera](camera.md#close-to-a-craft)).

The depth counts in metres. Three's $w$ is in render units of 1000 km, so
its first resolvable step near the eye is metres wide. `depth.ts` scales $w$
by $K = 10^6$ (metres per render unit) and divides by
$\log_2(\text{far} + 1) + \log_2 K$, so the depth is
$\log_2(1 + wK) / (\log_2(\text{far} + 1) + \log_2 K)$: the same far reach,
with 24 bits that resolve under a millimetre at 2 m and under a metre at
100 km. A ground view needs millimetres near the eye; the far views keep
their reach.

## Camera

The camera orbits the focused body or craft: distance $d$ in km, azimuth and
elevation about ecliptic north. Dragging changes the angles (elevation
clamped to ±86°); scrolling scales $d$ by $e^{0.0015\,\Delta}$, eased over a
quarter second, and stops at 1.2 times the body's largest semi-axis. Selecting a body flies the
camera there on van Wijk and Nuij's zoom-and-pan path, interruptible and
redirectable, ending at 8 radii (at least 20,000 km), $1.6\times10^9$ km for
the Sun, or the zoom the user last chose in radii. See [Camera](camera.md).

## Orbit lines

Each orbit line is the body's real path for one orbital period, centred on
the sim time and relative to its parent (the Sun, or the planet for a moon),
sampled at 360 points from the same ephemeris. It is drawn at the parent's
current position. A line is resampled when the sim time moves more than 5% of
a period from its centre (at most every 0.5 s a line, and for at most 2 ms
a frame), so it always passes close to the body. Because it is the ephemeris path and not a Kepler ellipse, it
includes the perturbations the ephemeris has. Code:
[`orbitLines.ts`](../../src/scene/orbitLines.ts).

Up close, 360 points are not enough. Each chord spans a degree of the orbit
and bows up to $r(1 - \cos 0.5°)$ off the path: 5,700 km at 1 au, nearly
the Earth's radius. Seen from near the planet, the line was bent and missed
its centre. So the focused body's orbit, and its planet's when the focus is
a moon, has a fine stretch drawn over it:
- **Its extent:** 0.5 % of a period either side of the body, in 256 steps,
  each 0.014°.
- **Its precision:** the chords' bow is about a kilometre at 1 au, and the
  vertices are stored relative to the stretch's centre, so float32 keeps
  them to metres.
- **Upkeep:** the stretch is resampled when the body has moved a fifth of
  the way to its edge.
- **Joining the coarse line:** the coarse line skips the same span (a `gap`
  in `orbitTrail.ts`), and both share the trail's $u$, so the glow runs
  across the join unbroken.

Measured against the ephemeris (DE442 Earth table, 200 instants over 74
days), the Earth sat up to 5,682 km off its 360-point line, and sits within
1.1 km of the fine stretch.

Close in, a line recedes. Where it passes the camera at under 5 % of its
orbit's size (its farthest point from the parent) it fades, to nothing
under 0.3 % (`orbitTrail.ts`). Zoomed in on a body, its orbit about the
Sun is a nearly straight bright line through the view that shows nothing
of the curve; now it fades out near the body while the moons' orbits,
large against the camera's distance, stay. At 1.3 million km from the
Earth its own orbit's line is gone and the Moon's stays; at 4 million km
from Saturn, likewise Saturn's and its moons'. At system scale every line
is far from the camera against its size and is drawn as before. A craft's
flown trail fades the same way against its size about its primary.

The line is a faint outline of the whole orbit with a glowing trail behind
the body (`orbitTrail.ts`). Each vertex carries $u$, its time offset from the
line's centre in periods; each frame sets
$\text{now} = (t - t_\text{centre}) / P$. A point that the body passed
$\Delta = \text{now} - u \ge 0$ periods ago glows by $g = e^{-\Delta/\tau}$
with $\tau = 0.08$, and its opacity is $a = a_0 + (1 - a_0)\,g$ with the
outline at $a_0 = 0.3$. So the trail is brightest at the body, fades over
roughly the last tenth of an orbit, and the rest of the orbit stays outlined.
Points ahead of the body are outline only. The glow is additive and drawn at
a display level (divided by the exposure the HDR output applies), like the
other drawing aids. A spacecraft's flown path
uses the same shader, with $u$ its age along the trail (newest 0, oldest
$-1$), $\tau = 0.25$ and $a_0 = 0.12$.

## Labels

A label is hidden when its body is behind a nearer body's disc, and a moon's
label when it sits on its planet's marker (unless it is the focus or pointed
at). The labels rank themselves: the focus and the body pointed at (its
label, or its row in the rail) at full strength, the focus's parent and moons
next, the rest lighter ([panels.md](panels.md#labels-in-the-sky)). Names that
would overprint keep the higher rank's first, then the larger body's; the
other fades under it, and is full again when pointed at. Code:
[`labels.ts`](../../src/scene/labels.ts).

## What a click shows

Everything in the scene that can be clicked opens a plate on the right
with its facts, each with its source tag, worked out afresh as the clock
runs. Audited 18 November 2026:

| Clicked | Plate | Was |
| --- | --- | --- |
| A planet, moon or the Sun (its marker or the rail) | the body's: distance, speed, size, GM, rotation, albedo | as before |
| A barycentre, the Earth–Moon one among them (its marker or the rail) | where it is, what it is the centre of, its GM, its offset | as before |
| An irregular moon, a named asteroid or comet | its orbit, size and discovery ([moons](moons.md), [small bodies](small-bodies.md)) | as before |
| An Earth satellite, a debris cloud | SGP4's place and speeds, the element set, passes ([satellites](satellites.md)) | now with ground speed |
| A spacecraft beyond Earth orbit | its Horizons state and legs ([spacecraft](spacecraft.md)) | as before |
| A craft of the mission | the flight console's mission tab, and the camera follows it ([mission](mission.md)) | as before |
| A landing site, on any body | the landing, its place and source, the Sun there ([landing sites](landing-sites.md)) | the Moon's only |
| A guide's tag: a spin axis's pole, an SOI or Hill sphere, a Lagrange point, a pull | the guide's own plate: the pole's RA and Dec, the turn and the tilt; the sphere's radius and the orbit it comes from; the point's distances, mass ratio and stability; the pull and its distance | a hover title only |
| A magnetic field's tag (magnetopause, bow shock, dipole, auroral oval) | what the tag marks and the model it is drawn from | a hover title only |
| An orbit line | the body's osculating orbit about its parent now: a, e, the apsides, inclination, period, where it is | nothing |
| A journey's arc or burn node | the planner's handles ([mission](mission.md)) | as before |

The guide and orbit plates ([`guide-plate.tsx`](../../src/app/guide-plate.tsx))
show until the view changes or a body is chosen. An orbit line is picked
within 6 px of a click, from its vertices projected as the last frame
drew them (`OrbitLines.pick`, `orbitLines.ts`); a tag is the pooled element
([`tagPool.ts`](../../src/scene/tagPool.ts)) the guides or the magnetic
layer drew, read for what it shows. The Sun's path about the barycentre is
not picked.

| | |
| --- | --- |
| ![The Earth from 3.5 million km with the Lagrange guides on: the Earth–Moon points about the Earth and the Sun–Earth L1 and L2 farther out; the plate for Sun–Earth L1 gives 1,474,527 km from the Earth, the mass ratio 3.0035e-6 and unstable](plate-lagrange-point.jpg) | ![Mars with Phobos's and Deimos's orbits; the plate for Deimos's orbit line gives a = 23,459 km, e 0.000275, inclination 24.1° to the ecliptic and a period of 30.302 h](plate-orbit-line.jpg) |

## Lighting

Sunlight falls off as $1/d^2$, the exposure is metered at the camera's
distance from the Sun, each body reflects its NASA geometric albedo, and
eclipses are computed from the overlap of the Sun's and the occluder's
discs. The scene renders in HDR and is tone-mapped once (Khronos PBR
Neutral), with bloom, the Sun's glare and point stars that adapt to bright
light. See [Lighting](lighting.md).

## Time

`SimClock` (`src/app/clock.ts`) holds the UTC time, a rate in sim seconds per
real second and a play state. The render loop advances it by the real frame
time (capped at 1 s, so a hidden tab does not jump). React panels subscribe
through `useSyncExternalStore` and re-render at most ten times a second;
the header and the body rail redraw only when a value they show changes
(`useClockValue`).

![The inner solar system at 30 days a second: the planets go round the Sun, the clock in the header races ahead and the rate reads 30 d/s](../clips/time-warp.webp)

The URL can set the start state: `?focus=mars&t=2030-01-01T00:00Z`, and
`&view=sun` starts on the sunlit side of the focused body.

## No WebGL

If the browser cannot create a WebGL context, the panels still load and the
view shows a short message instead of the scene.
