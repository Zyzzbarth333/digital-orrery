# Asteroids and comets

The orrery draws 1,581,674 small bodies from JPL's Small-Body Database
(SBDB). 135,353 are points of light: the main belt's brightest, every known
near-Earth asteroid, Jupiter trojan, centaur and trans-Neptunian object, and
the periodic comets. The other 1,446,321, the main belt fainter than H 15,
are a haze worked out from their real orbits ([the faint belt](#the-faint-belt)). The
rail's **Small bodies** switches show or hide each population. Thirty-six of
them are named: the dwarf planets, the largest asteroids, spacecraft targets
and famous comets.

| Population | SBDB classes [1] | Count | Colour |
| --- | --- | --- | --- |
| Main belt (brighter than H 15) | MBA, IMB, OMB, MCA | 65,032 | grey |
| Main belt, fainter (the haze) | MBA, IMB, OMB, MCA | 1,446,321 | grey |
| Near-Earth asteroids | IEO, ATE, APO, AMO | 43,083 | orange |
| Jupiter trojans | TJN | 16,472 | green |
| Kuiper belt: centaurs and trans-Neptunian objects | CEN, TNO | 9,419 | violet |
| Periodic comets (e < 0.995) | JFc, JFC, HTC, ETc, CTc, COM | 1,347 | cyan |

(Pluto is left out: the app has it as a planet.) By default asteroids are
drawn a natural warm grey (the mean of the S and C types' colours) and
comets a pale blue; the rail's **Colour by kind** switch colours each
population as its swatch instead.

## The data

- **Fetching** (`npm run fetch:smallbodies`, `pipelines/smallbodies.fetch.mjs`):
  the SBDB query API [2] at full precision, cached in
  `~/.cache/digital-orrery/sbdb-full` (47 MB), pages of 20,000, two seconds
  apart. The API's default output is rounded for display (Ceres's a to
  2.766 au, angles to 0.01°), tens of thousands of kilometres off, so full
  precision is asked for.
- **The named ones** (`pipelines/smallbodies.horizons.mjs`): their
  osculating elements at the shared epoch, 2026-01-01 00:00 TT, from JPL
  Horizons [3]. SBDB's solution for some of them is years old (Bennu's from
  2011, Halley's from 1967), and two-body motion from then is millions of
  kilometres off by 2026.
- **Building** (`npm run build:smallbodies`,
  `pipelines/smallbodies.build.mjs`): every orbit is carried to the
  shared epoch by two-body motion and packed into 16 bytes:
  - a (float32), e (uint16);
  - i, node, peri, M (uint16, in 0.0055° steps);
  - H (a comet's M1, from −2 to 34.4 in 0.14 mag steps);
  - the class and, for a comet, its K1 (the nearest of 5, 7.5, 10, 12.5,
    15, 20, 25 and 35; 10 where SBDB has none).

  A body with no magnitude gets H 18, which is faint. That is 17 asteroids
  and 130 comets, most of the comets fragments (58) or last seen before
  1950 (48).
  `public/data/smallbodies.bin` (the points) is 2.17 MB and is loaded
  first. `smallbodies.json` holds the counts and the named bodies at full
  precision.
- **The faint belt's file** (`smallbodies-belt.bin`, loaded after the
  points) packs each body in 12 bytes instead (`packBelt` in
  `packages/physics/src/beltGrid.js`): 17.4 MB for 1.45 million bodies, down from
  23.1 MB at 16 bytes.
  - a, uint16 over 1.3 to 4.7 au (7,800 km steps);
  - node, peri, M, uint16 (0.0055° steps, as above);
  - i over 0 to 180° in 13 bits (0.022°), e over 0 to 0.75 in 12 bits, and
    H from 15 to 27.7 in 7 bits (0.1 mag steps), in one 32-bit word.

  The class is left out: these are all main-belt asteroids, and the haze
  doesn't use it. The file spans a 1.35 to 4.60 au, e to 0.69, i to 124°
  and H 15 to 27, and the build stops if a body falls outside the ranges.
  The bits go to H first. There are 1.45 million bodies in 3 million
  cells, so a cell holds the light of a few, and H's rounding moves the
  haze more than the positions' does. Against grids binned from the
  elements at full precision:

  | Packing | Bodies' rms (worst) position at the epoch | Ten years on | Grid's cells, summed difference (largest) |
  | --- | --- | --- | --- |
  | 16 bytes | 21,000 km (97,000 km) | 21,000 km (97,000 km) | 1.2 % (2.3 % of the brightest cell) |
  | 12 bytes | 51,000 km (184,000 km) | 72,000 km (232,000 km) | 0.9 % (2.0 %) |

  Against the 16-byte pack, the bodies move 48,000 km rms (196,000 km at
  worst) at the epoch, and 70,000 km (220,000 km) ten years on: the
  rounding of a changes the mean motion a little, so the difference grows
  slowly. A cell is 6.5 million km
  across, so that is under 1 % of a cell for nearly every body (3 % at
  worst). The light is kept to 0.1 %. Loading the file in the worker takes
  0.35–0.45 s, as before.

## Drawing

`src/scene/smallBodies.ts` is one point cloud. Each frame only the time
and the camera's position change: the vertex shader solves Kepler's
equation for every body from its elements (Danby's starting guess [4], 12
Newton steps) and subtracts the camera, so the cost on the CPU does not
grow with their number.

Each body is a point of light, drawn as the stars are: a Gaussian of fixed
width in device pixels on its true position, so it neither shimmers nor
vanishes as the view turns. Its brightness follows its magnitude as seen
from the camera:
- **An asteroid:** H + 5 log₁₀(r Δ) − 2.5 log₁₀ Φ(α), the H-G system with
  G = 0.15 (Bowell et al. 1989 [5]).
- **A comet:** M1 + 5 log₁₀ Δ + K1 log₁₀ r, with its own K1.

Here r and Δ are its distances from the Sun and from the camera (au), and
α is the Sun-body-camera angle. True magnitudes would leave nearly every
body invisible, so the drawing departs from them in two stated ways:
- **Metered for sunlight at the camera,** as the scene's exposure is: the
  magnitude less 5 log₁₀ of the camera's distance from the Sun (at least
  0.2 au). From far out the belt keeps its brightness, as the planets'
  sunlit discs do.
- **Half the range:** a body of metered magnitude 19.6 (the main belt's
  median seen from the Earth) peaks at a display value of 0.08. Each
  magnitude changes that by a factor of 10^0.2, up to 3, where the
  brightest bloom a little.

So a near-Earth asteroid passing the camera brightens as it would, and the
populations read alike from the Earth or from the Kuiper belt. Where the
scene models the eye's adaptation, the points fade beside bright light, as
the stars do. A point below 1/512 of white is not drawn at all. The points
are drawn just after the stars, without depth, so the planets drawn later
cover them.

The scene passes the layer its camera position and 1 / the exposure:
- **Drawn straight to the screen** (no HDR target), the shader multiplies
  the exposure back and writes the display value, so the points add up as
  display values. Tone-mapping each point before they add up would turn a
  dense belt white.
- **Drawn into an HDR target,** the output pass exposes, tone-maps and
  encodes their sum once.

The same call is right in both cases.

The named bodies get markers in the HTML overlay, placed on the CPU and
rounded to whole device pixels: from the same elements as the points, or,
for the 14 that SB441 covers, from its table
([below](#exact-positions-for-the-largest)). The dwarf planets and the four
largest asteroids are always marked; the others once the camera is within
1.5 au.

### The point budget

Working the points out costs little; drawing them is what costs, about
0.26 µs a point on an integrated GPU and a hundredth of that on a fast one.
So the layer sets the faintest point it draws from the frame time:
- **Over 22 ms a frame** (smoothed), the cut-off rises.
- **Under 18 ms,** it falls back, which a 60 Hz display's 16.7 ms allows.
  It never falls to within a quarter of where frames last ran slow, and
  that mark fades over about 20 s, so the cut-off settles rather than
  see-saws.

A dim point's glow is nearly all core, so a point under 0.3 of white is
drawn as a 3-pixel sprite. On the laptop's Intel GPU (headless Chromium,
the solar system view) a frame took 88 ms with every point drawn and the
haze on. With the budget it takes 17 ms, against 12 ms with no small
bodies at all. On an RTX 5070 Ti the cut-off stays at nothing and a frame
takes 3.8 ms either way.

## The faint belt

Drawn one by one, the 1.45 million main-belt asteroids fainter than H 15
would be points below the screen's floor, yet together they light the belt.
So they are drawn as a haze (`src/scene/beltHaze.ts`):

1. **Binning** (`beltHaze.worker.ts`, off the main thread). Every body is
   placed on its orbit at the clock's time, by Kepler's equation.
2. **The grid** (`packages/physics/src/beltGrid.js`). Its reflected sunlight, 10^(−0.4 H) / r², is shared
   among the 8 nearest cells of a 3D grid (`beltGrid.js`): 256 × 256 × 48
   cells over ±5.6 au in x and y and ±1.6 au in z, heliocentric ecliptic.
   That takes about 0.7 s and is redone whenever the clock has moved
   2 days. The first time, a grid from every eighth body (each counted
   eight times) is posted first, after 90 ms, so the haze shows about a
   second sooner. The grid goes to the GPU as half floats, scaled so its
   largest cell is 30,000 (a part in 2,000 everywhere that shows): half the
   upload of 32-bit floats, and filterable on every WebGL 2 device, which
   32-bit float textures are not. The belt turns about 0.25° a day at 2.7 au, under a cell
   (0.9° there) in four.
3. **Drawing.** A box around the Sun is drawn from its far faces, and each
   pixel's ray marches 48 jittered steps through the grid as a 3D texture.
   The haze changes over tens of pixels (a cell is about a degree across
   seen from the Earth), so the rays are marched into a target of two CSS
   pixels a texel (a sixteenth of the pixels on a 2× screen) before the
   scene is drawn, and one full-screen pass adds it, upsampled, where the
   box used to be drawn: after the stars, before the points and the
   bodies. Screenshots of the two at the same view differ by 0.7 of 255
   (RMS) with the same mean level.
   A cloud of emitters with emissivity j has surface brightness
   (1 / 4π) ∫ j ds along the line of sight, whatever its distance.

The haze is metered as the points are (5 log₁₀ of the camera's distance
from the Sun), with its range halved by a square root. It sits a little
below the brightest points, which keep the belt's detail. The phase angle
is left out. On the Intel GPU at 2× (a 1720 × 1672 canvas) the haze costs
1.5 to 2.3 ms a frame, down from 7.5 to 12 ms when it was marched at full
resolution ([performance](../performance.md#the-belts-haze-and-the-load)), and its cost does not grow
with the number of bodies. The main-belt switch shows
or hides the haze with the points.

## Exact positions for the largest

The ellipses drift: by 2000 or 2050 Ceres's 2026 ellipse is 14.6 million km
from Ceres, Hygiea's 72 million. So the largest asteroids, and the other
named bodies JPL's SB441 files cover, take their positions from those files
instead (`packages/physics/src/sbTable.js`).

- **The source:** JPL's SB441 small-body ephemerides (Farnocchia 2021, JPL
  IOM 392R-21-005 [6]), integrated with the DE441 planets [7] and the largest
  asteroids' pull. `sb441-n16.bsp` holds the 16 most massive, the
  perturbers JPL's small-body integrations (Horizons among them) use with
  DE441; `sb441-n373s.bsp` holds 373, those 16 among
  them (the same positions: checked to a metre for four of them), from
  1550 to 2650.
- **Which:** the 16 perturbers (Ceres, Pallas, Juno, Vesta, Iris, Hygiea,
  Eunomia, Psyche, Euphrosyne, 52 Europa, Cybele, Sylvia, Thisbe, Camilla,
  Davida, Interamnia: also in the spacecraft kernel,
  [kernel](../physics/nbody-kernel.md#asteroids)), and the 9 other named
  bodies in `sb441-n373s.bsp`: Lutetia, Eros, Quaoar, Sedna, Orcus,
  Haumea, Eris, Makemake and Gonggong. 25 bodies.
- **The table:** Chebyshev series fitted by `c/sb_cheb.c`, as
  `c/de_cheb.c` fits the Earth and the Moon, written to
  `public/ephemeris/sb441-asteroids-2000-2050.bin` (0.35 MB). Each
  asteroid is stored relative to the solar-system barycentre, and the Sun
  once, relative to it too; the app takes the difference. Relative to the
  Sun, every series would have to follow the Sun's own wobble about the
  barycentre (hundreds of km over months, from Venus and the Earth), and
  every body, Eris included, needed 192-day intervals of 15 coefficients
  for 1 km. Relative to the barycentre a main-belt asteroid takes 384 to
  768 days of 12 to 20, a trans-Neptunian object 2,048 days of 6 to 8.
  Each series interpolates the SPK at the Chebyshev-Lobatto points of its
  intervals, both ends among them, so neighbouring intervals meet in
  position.
- **Outside 2000 to 2050** a body moves on the two-body ellipse through
  its state at the nearer end of the table.
- **Where they are used:**
  - `smallBodies.positionAu`: the labels.
  - The points: the scene finds each of these bodies among the packed
    points by its packed elements and, every 5 simulated days, packs its
    osculating ellipse from the table in their place (only those bytes go
    to the GPU). Carried five days the ellipse drifts under 40 km, far
    under the packing's own rounding (0.0055°: 40,000 km at Ceres).
  - The kernel, for the 16 perturbers' gravity.

**Why not all 373:** the same fit for every body in `sb441-n373s.bsp` is
5.0 MB (12.9 MB relative to the Sun). Only the named bodies have labels;
the other 348 would only move points among 135,000 drawn from their
ellipses. So the table holds the 25 that are used. Fitting all 373 takes
30 seconds, so a planner that targets small bodies could take them
later.

To regenerate (CSPICE and the kernels as in [c/README.md](../../c/README.md)):

```bash
cmake --build c/build --target sb_cheb
```

```bash
K=python/data/kernels; SB_REFERENCE=packages/physics/src/fixtures/asteroids_sb441.json c/build/sb_cheb public/ephemeris/sb441-asteroids-2000-2050.bin 2000 2050 0.8 $K/lsk/naif0012.tls $K/spk/de442.bsp $K/spk/asteroids/sb441-n373s.bsp 2000001 2000002 2000003 2000004 2000007 2000010 2000015 2000016 2000031 2000052 2000065 2000087 2000088 2000107 2000511 2000704 2000021 2000433 2050000 2090377 2090482 2136108 2136199 2136472 2225088
```

```bash
npm run fetch:asteroids
```

The last fetches the Horizons vectors the test checks against. Each
asteroid is held to 0.8 km and the Sun to 0.08 km, so that their
difference stays under 1 km.

**How right** (`asteroids.test.mjs`):

| Check | Result |
| --- | --- |
| the table, asteroid less Sun, against SB441 (`c/sb_cheb.c`, every 0.37 days, 2000–2050) | within 0.94 km |
| the JavaScript reader against SB441 (`spkezr_c`, 25 bodies, 11 dates) | within 0.49 km and 1.4 mm/s |
| against JPL Horizons, main belt and Eros, 11 dates 2000–2050 | within 340 km (Hygiea in 2050); Ceres 49 km, Vesta 73, Psyche 280, Eros 3 |
| against Horizons, the trans-Neptunian objects | 9,900 km (Haumea, Quaoar) to 198,000 km (Orcus) |
| the 2026 ellipses the labels used before, against Horizons | 2.4 million km (Eros) to 72 million (Hygiea); 9 to 10 million for the trans-Neptunian objects |
| a refreshed point against the table, 14 bodies, 2000–2050 | within 0.48′ as seen from the Sun (3.7′ for Sedna, half a step of its packed M near perihelion) |
| a minute past either end of the table | moves on from the end's state within 6 m |

Horizons integrates each body from its current orbit solution in the
Small-Body Database; SB441 from the 2021 solutions. In the main belt the
two differ by tens to hundreds of km, what the orbits have learned since.
The distant objects, seen over a small arc of their orbits, have moved by
far more. For them the table is still a hundred times closer than the
ellipse: heliocentric osculating elements of a body 40 au out swing with
the Sun's wobble about the barycentre.

## Flying to one

A named body (the 36 with labels) can be chosen, by its marker in the sky
or from the rail's **Fly to** list, which is also the way there by keyboard.
The camera flies to it as it does to a planet (cameraRig.ts), and the data
plate shows it (`src/app/small-body-plate.tsx`). Choosing a body in the
rail, the arrow keys or following a craft leaves it.

- **Where it is:** the anchor the camera follows is where its marker is
  (`positionAu`: SB441's table for the 14 it covers, the ellipse for the
  rest), at the clock's time each frame.
- **What is drawn:** a sphere at its diameter, lit by the Sun as the
  planets are (`bodyMaterial.ts`, Lommel-Seeliger for regolith), with an
  albedo of 0.15, or 0.04 for a comet's dark nucleus.
  - **The size:** SBDB's diameter where it has one. The trans-Neptunian
    objects and the comets have none there. A TNO is sized from its H
    for an albedo of 0.15, $D = 1329\ \text{km}\,p^{-1/2}\,10^{-H/5}$ [8], [9]. A
    comet's H is its coma's, so it is drawn as a 5 km nucleus. The plate
    says "not in SBDB" and how the drawn size was chosen.
- **Its point is hidden up close:** the shader works in float32 au, which
  puts a point within about 15 km of where it should be. So while the
  camera is within 0.05 au of the focused body, no point closer than twice
  the camera's distance is drawn; its sphere is.
- **The camera:** it arrives at eight radii (at least 1 km out: Bennu
  from 1.9 km), and can close to 1.2 radii. The marker's dot gives way to
  the sphere once that is more than 4 pixels across.
- **The plate:** class (SBDB), distance from the Sun and the Earth, light
  time, speed (vis-viva), diameter, H (a comet's M1), the elements a, e
  and i, perihelion and aphelion, and the period by Kepler's third law
  (`smallBodyFacts` in `smallBodies.js`), each with its source tag.
  For a body SB441 covers, the motion reads "JPL integration", the
  position is tagged SB441, and a, e and i (and so the speed, apsides and
  period) are its osculating ellipse at the clock's time rather than the
  2026 one.

`smallbodies.test.mjs` checks the plate's facts:
- Ceres's period, 4.6 years, and its perihelion and aphelion, against
  NASA's;
- Halley's period and perihelion;
- the vis-viva speed against the drawn motion, to 10⁻³ km/s;
- the size formula against Ceres's measured 939.4 km (951 km from H 3.34
  and albedo 0.090).

### Any of them, by search

The rail's **FIND** field ([`find.tsx`](../../src/app/find.tsx), the `/`
key) finds any of the 135,353 drawn bodies by number ("433", "(433)",
"433 Eros"), name ("eros") or designation ("1997 AU24", "1P", "2026 P4"
for C/2026 P4), its first three matches listed as **Asteroids and comets**
among FIND's other kinds. Each kind lists an exact name first, then one
that starts with the query, then a word in a name that does, then any
other, without case, accents or apostrophes, and writes a designation
such as 2014 FE72 with a non-breaking space so it never wraps
(`find-rank.ts`, checked by `find-rank.test.mjs`). The chosen one is flown to and given a plate as
a named one is, and joins the Fly to list. If its population is switched
off (say the comets), FIND switches it on first, with the same state as its
switch in the rail, and says so under the field ("Comets shown").

- **The index:** `public/data/smallbodies-index.txt`, one line per body of
  `smallbodies.bin` in the same order, so line j names point j. Written by
  `smallbodies.build.mjs` from the cached SBDB pages, in the same loop as
  the packed file.
  - **A line:** `designation[TAB name[TAB diameter km]]`, empty fields at
    the end dropped.
  - **Numbered asteroids:** one more than the previous numbered line leaves
    its designation empty; up to 999 more is written `+k`.
  - **Comets** carry their prefix: C/2026 P4. A numbered comet, 1P, has
    it already.
- **Its size:** 1.22 MB (0.44 MB gzip-compressed). 19,118 names, 51,958
  diameters. It is fetched only when the FIND field first takes focus.
- **Searching** runs over every line, 2 ms. A match ranks as:
  1. a number or designation, exactly;
  2. a name, exactly;
  3. the start of a name, then of a designation;
  4. a name containing the query (three letters or more).
- **A found body** (`SmallBodyLayer.adopt`) takes its packed elements, the
  drawn point's own: angles to 0.0055°, about 40,000 km at Ceres's
  distance. It takes its diameter from the index, or else the size from
  H. A body SB441's table covers (Juno, say) moves on that table and its
  point is refreshed as the named ones' are.

`smallbodies.test.mjs` checks:
- the index has one line per point;
- every named body's line is its own point (designation, a, e and class);
- encoding round-trips;
- the searches above find what they should, both Halleys among them (the
  comet and asteroid 2688), and "1997 au24" isn't read as asteroid 1997.

## How right they are

Each body follows the osculating ellipse of its orbit solution; the planets'
pull moves the real ones off it slowly (`smallbodies.test.mjs`). The 25 in
SB441's table are [above](#exact-positions-for-the-largest).

| Check | Result |
| --- | --- |
| Ceres, Vesta, Bennu, Eris and Halley against Horizons, 2026-01-01 to 2027-01-01 | 0 km at the epoch; within 101,000 km a year on (Ceres 75,000 km, 0.66′ as seen from the Sun) |
| The 16-byte packing, named bodies | within 73″ as seen from the Sun (a near-parabolic orbit magnifies the rounding of e) |
| The shader's Kepler solve (float32) against the exact one, every body, over 20 years | within 65″; all but 14 within 20″ |
| The faint belt's 12-byte packing, the main-belt points packed as the faint file is, against their 16-byte pack | 50,000 km rms (152,000 km worst) at the epoch, 68,000 km (177,000 km) ten years on; their light kept to 0.11 % |
| The faint belt's grid (`beltGrid.js`), binning the points' bodies | holds their light to 1 part in 10⁵; its light-weighted centre 11 km from theirs |

Most bodies' SBDB solutions are current (2026), but about 10,600 near-Earth
asteroids (mostly faint ones seen at one opposition), most comets (their
orbit from their last apparition), and a few thousand trojans and outer
bodies have older ones; those are drawn where two-body motion from then
puts them, which for some is far from where they are. They show where the
populations lie, not where a given faint body is tonight.

## References

[1] JPL Solar System Dynamics, "SBDB orbit classes (filter documentation)." [Online]. Available: https://ssd-api.jpl.nasa.gov/doc/sbdb_filter.html

[2] JPL Solar System Dynamics, "Small-Body Database query API." [Online]. Available: https://ssd-api.jpl.nasa.gov/doc/sbdb_query.html

[3] JPL Solar System Dynamics, "Horizons API." [Online]. Available: https://ssd.jpl.nasa.gov/horizons/

[4] J. M. A. Danby, *Fundamentals of Celestial Mechanics*. Richmond, VA, USA: Willmann-Bell, 1988. The starting value for Kepler's equation.

[5] E. Bowell et al., "Application of photometric models to asteroids," in *Asteroids II*. Tucson, AZ, USA: Univ. of Arizona Press, 1989, pp. 524–556. The H-G magnitude system.

[6] JPL Solar System Dynamics, "SB441 small-body ephemerides (`sb441-n16.bsp`, `sb441-n373s.bsp`)." [Online]. Available: https://ssd.jpl.nasa.gov/ftp/eph/small_bodies/asteroids_de441/ Documented in D. Farnocchia, JPL IOM 392R-21-005, 2021, as the files' comments cite it.

[7] R. S. Park, W. M. Folkner, J. G. Williams, and D. H. Boggs, "The JPL planetary and lunar ephemerides DE440 and DE441," *Astron. J.*, vol. 161, no. 3, Art. no. 105, 2021, doi: 10.3847/1538-3881/abd414.

[8] JPL CNEOS, "Asteroid size estimator." [Online]. Available: https://cneos.jpl.nasa.gov/tools/ast_size_est.html

[9] Fowler and Chillemi, in *The IRAS Minor Planet Survey*, Phillips Laboratory, Rep. PL-TR-92-2049, 1992. The diameter from H and albedo.
