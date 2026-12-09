# Changelog

What users will notice, newest first. Numbers in brackets are pull
requests. The project follows [Semantic Versioning](https://semver.org/)
once it has releases. Until then, everything sits under Unreleased.

## Unreleased

### The 3D scene
- The depth buffer counts in metres, so a view from the ground resolves millimetres near the eye (under 1 mm at 2 m) while the far views keep their reach (this pull request).

### The ground view
- Standing on the Earth, a band across the sky gives the place, the time in your device's own zone and in UTC, and the Sun's altitude with its stage of twilight. The plate's What's up tab lists what stands above 10° between astronomical dusk and dawn: the Moon, the planets and the stars brighter than magnitude 1.5, each with when it rises, peaks and sets, and the ISS's visible passes that evening and morning, twilight included, or how many it makes by day or in shadow. Choosing one turns the view to it. While the clock runs at 1 d/s or faster the tab holds its night and says so. A body chosen on the ground reads its apparent and true altitude, azimuth, airmass, and rise, transit and set, labelled "geometric + refraction", with the UTC date beside the UTC time where it is another day. The place is set by "Use my location" (asked only on that click; a refusal leaves it as it was and says why), by typed latitude and longitude, or by a click on the Earth's chart and its "Stand here", and the satellite plate shares it (this pull request).
- From the ground the sky is seen through the air. Refraction lifts the stars, the constellation lines, the Sun, the Moon, the planets, the satellites and the craft's markers to where the readouts put them (0.48° at the horizon); the stars dim by 0.2 mag per airmass toward the horizon; and a twilight dome, coloured by the Sun's altitude, fades the stars from sunset to astronomical night. By day only the Sun, the Moon and the brightest planets show. The orbit view's sky is drawn as before (this pull request).
- The Earth's "Stand here" key, or a `?ground=lat,lon` link, flies down to a place and fades into a camera standing 1.7 m above it, with a horizon, N, E, S and W, and a grid switch. A drag or the arrow keys look around, and the wheel or a pinch zooms from 10° to 100°. Choosing anything turns the view to it; Esc, "Fly there", HOME or choosing the Earth leave. A link shows its place for that visit without changing the place you keep (this pull request).
- The satellite plate's passes are timed as they are seen: elevations are apparent, lifted by the air's refraction, so a rise and a set fall on the horizon you see and move by a few seconds (the ISS over Greenwich rises 9.6 s earlier). The observer's sums behind it, refraction, airmass, and rise, transit and set, agree with astronomy-engine within 37″ and 2.3 s (this pull request).

### The chart view
- K, or the view plate's CHART key, turns the sky into a flat chart of the body in view, in the line of USGS's planetary charts and the Apollo-era Lunar Astronautical Charts: shaded relief and elevation tints from each body's own elevation model (MOLA for Mars, LOLA for the Moon, MESSENGER for Mercury, Magellan for Venus, ETOPO 2022 for the Earth), the graticule and the standard sheet grid (Mars's MC-1 to MC-30, Mercury's H-1 to H-15, Venus's V-1 to V-62 and the Moon's 144 LAC, each checked against the quadrangle the Gazetteer files its named features under), the IAU's names sized by the feature, and the landing sites. Layers switch as NASA's Solar System Treks' do; the poles are insets, or a polar stereographic chart of their own. A readout names the point under the pointer with its height, sheet and sources. The 3D sky pauses behind it, so its frame costs nothing more (this pull request).
- On the Earth the chart is a planning map: the ground track of the satellite on the plate by SGP4 with its next pass over the chosen place, the 25 orbital launch pads from GCAT, the night side at the clock's time, and an atlas look with land tinted by height, the sea by its depth and a lettered grid round the border (this pull request).
- A craft flown in the console has its ground track on the chart of the body it orbits, the Earth's or the Moon's or any other's: the point under it along its two-body orbit, in amber as its 3D conic is, one and a half orbits ahead, ending at a cross where that orbit would meet the ground. Following a craft opens the chart on its primary. The satellite's track is now pale amber, as the 3D view draws it (this pull request).
- The chart's elevation tiles and names are a new data set, `charts` (76 MB; about 1 MB for a body's first chart) (this pull request).

### The project
- The MISSION tab sets up and coasts its Earth orbits with the Earth's GM the kernel flies with (`bodyConstants('earth').mu`, DE442's 398600.4355435 km³/s²), where `mission.ts` kept its own 398600.4355: a parking orbit's speed moves by 0.4 µm/s, and the two can no longer differ (this pull request).
- The 2 December clean-up's remainder, and what a review of the whole clean-up found. The speed of light and standard gravity are typed once, in `constants.js` (`C_KM_S`, `G0`), where four plates, `environment.js` and eight other files each kept their own; every number is the same. One hook (`use-layer.ts`) holds each of the rail's layer switches, its state, the scene call that shows it and its replay onto a new scene, which `App.tsx` wrote out three times; the switches come up and toggle exactly as before. A review of the clean-up from end to end found four things it had changed by mistake, now put back: a sky built while its host was hidden lost its eye adaptation to a NaN for good, so its stars stayed dark once shown; `python/textures/sky.py` could not download a missing source, its own step shadowing the shared download; `pipelines/smallbodies.fetch.mjs` no longer tried again an answer that was not whole JSON; and `pipelines/smallbodies.horizons.mjs` stopped at the first body Horizons could not answer, where it had skipped it with a warning (this pull request).
- The checks, docs and diagrams catch up with the code, as the last step of the 2 December clean-up, with no change to what the app does: `npm run knip` now fails on an unused export or exported type, where it warned about 40 (the 24 that nothing outside their own file used are no longer exported, and the 16 that tests load through Vite's module runner are marked `@public`); `satellites.js`'s `apply` and `sunField.js`'s copies of the AU and the Sun's radius are gone, their callers importing `matVec` and the constants from where they live; `npm run bench:frames -- --base-dist` serves both builds at once, which vite 8.4 refused; the [architecture diagrams](docs/architecture.md) point at the code as it is now; every file the docs name by path exists; and [validation](docs/validation.md#the-golden-snapshot-validationgoldenmjs) places the golden snapshot in NASA's guidance on regression testing. `npm run golden` finds every number the same, bit for bit, `npm test` prints all 4,202 lines it did before, and lint, the type check and knip run clean (this pull request).
- The 3D scene's code is tidied, as the next step of the 2 December clean-up, with no change to what the app shows: the scene takes its vector helpers from `vec.js`, the AU and the Sun's radius from `constants.js` and its render unit from one `units.ts`; its layers share one pixel scale, body marker, tag pool, legend and point width; `OrreryScene.ts` (1,993 lines) gives the bodies' states, the orbit lines, the lighting, the pointer gestures and the labels files of their own and runs its frame in stages; `magnetic.ts` (1,389) gives the auroras, the radiation belts, the Sun's field, Mars's crust and its shaders theirs; and `satellites.ts` keeps its data in `satelliteData.ts`. The lighting pass no longer makes about 150 objects a frame. `camera.test.mjs` and `renderScale.test.mjs` check the camera's flight path, the craft's drawn conic and the adaptive render scale's rules (this pull request).
- The app's interface code is tidied, as the 2 December clean-up's next step, with no change to what it shows: `panels.tsx` is split into the header band (`time-band.tsx`), the body rail (`rail.tsx`) and the data plate (`body-plate.tsx`); the ten data plates share one body (`PlateBody`), the rail's switches one `SwitchRow`, the console and plotting table one `fmt`, the guarded keys and launches one Escape that stands them down, and FIND and the source tags one pop-up placer. The app and the chart take `vec.js`'s helpers and the AU from `constants.js`, and the chart's degree and paper colour are written once. The chart's data loaders fetch through `fetchData.js`, so a missing file fails as missing rather than being read. `find-rank.test.mjs` pins FIND's ranking and its one-line designations; `npm run lint` runs clean, each hook's left-out dependency saying why; and `kernelClient.test.mjs`'s shared-budget check holds on a loaded machine (this pull request).
- The offline tools are tidied, as part of the 2 December clean-up, with no change to what the app does or to the data it ships. The fetch pipelines download through one helper, `pipelines/lib/net.mjs`, which keeps an answer in its cache only once it has checked it: five of them cached whatever came back, so a rate-limit page or Horizons' "No ephemeris" reply was read as data by every later run. `net.test.mjs` checks it. The flown-mission scripts take their vector helpers from `vec.js` and their kernel helpers from `flown.lib.mjs`, which Artemis II's library had copied. The CSPICE tools share `c/spice_util.h` and one CMake function, and `de_cheb` and `sb_cheb` also stop on a SPICE error after their checks. The GPU scripts share their option parsing, median and page hooks (`scripts/lib/cli.mjs`, `scripts/lib/page-hooks.mjs`), and the texture fetchers one checked download (`python/textures/net.py`); the unused `python/parameters.py` is gone. Every C tool writes its tables and fixtures byte for byte as before, the mission pipelines run from their caches write the same files, and `npm test` prints every line it did, with the new test's added (this pull request).
- The journey planner and its flight are split by job, as the next step of the 2 December clean-up, with no change to what the app does beyond the missed-waypoint fix under Fixes: `journey.js` gives the planner's names from seven files (the bodies, one leg, the parking orbit's plane over a stay, the delta-v ledger, the journey solved, a leg's options and the drawing), and `journeyFlight.js` flies the plan one event at a time, each kind of event in a function of its own (`journeyEvents.js`) where all of them were one 940-line function. The journey files take `vec.js`'s helpers and the AU from `constants.js`; the burn onto a hyperbola, the parking orbit's RK4 integrator, the pole lookup and `isResonant` are each written once; `transfers.js`, `parkingPlane.js`, `landing.js` and `lunarPlane.js` have tests of their own; and a drawn carry about a planet makes no arrays per step (six hours without the environment 0.6 ms instead of 2.8). `npm run golden` finds every number the same, bit for bit, and `npm test` prints every line it did before, with the new tests' added (this pull request).
- The physics' small helpers each live in one place, as the next step of the 2 December clean-up, with no change to what the app does: `vec.js` holds the vector and 3x3 matrix helpers that about twenty physics files kept their own copies of (`add`, `sub`, `scale`, the fast length `len`, `clampUnit`, `matVec`, `matMul` and the rest), `constants.js` the AU, the Sun's radius and the Earth's spin, and `chebyshev.js` the one evaluator for the DE442, moon and asteroid tables. The two Cowell integrators share their stepping code, and the environment its body-fixed fields. Encke's unused ephemeris form and other dead code are gone, and `sgp4.js` no longer wraps satellite.js, which keeps SDP4's resonance state itself since 7.2.0. A Mars year's start is solved once instead of every frame the dust layer is on (27 µs to 1.2 µs a call). The data plate takes each body's spin rate from the IAU's W1, as the guide plate does, and shows the same figures. `timescale.test.mjs` pins the time scales at the 1972 table start and the 2016 leap second. `npm run golden` finds every number the same, bit for bit, and `npm test` prints every line it did before, with the new test's added (this pull request).
- Stricter checks, as the first step of the 2 December clean-up, with no change to what the app does: TypeScript now treats unused names, unused parameters, implicit returns and switch fall-through as errors; `npm run lint` (oxlint 1.94.0, `.oxlintrc.json`) checks the JavaScript and TypeScript for correctness and React's rules of hooks, since typescript-eslint does not support TypeScript 7; `npm run knip` (knip 6.45.1, `knip.json`) finds unused files, dependencies and exports, and CI runs it; about 210 names that only their own file used are no longer exported, and code nothing used is gone: `solveKepler`, `soiRadius`, `deSpan`, `eopSpan`, four irregular-moon helpers, and the constants in `constants.js` that nothing read. Two click handlers named like hooks (`usePreset`, `useCraft`) are renamed. `lucide-react`, which nothing imported, is no longer a dependency, and `satellite.js` is declared only by the physics package that imports it. CI and Pages share one setup step (`.github/actions/setup-data`), whose data cache now holds all nine data sets: `sky` and `charts` were fetched again on every run. `npm run golden:browser` and `npm run check:remedy` run the browser golden gate and the GO-board remedy check (this pull request).
- The physics is a workspace package, as ADR-0001's phase C: `src/physics/` moves to `packages/physics/src/` as `@digital-orrery/physics` (private, not published, its interface not frozen), and the app imports it by name. The browser side it can't carry (the `fetch` loaders, the kernel's Worker and its client) moves to `src/browser/`. Before the move, the physics loads its data through a loader it is handed (`fetch` in the browser, `fs` under Node), and `npm run golden` records what it gives. After the move, `npm test` prints the same 3,667 lines and the physics the same 4,400 numbers, bit for bit. The flown-mission and NESC validations pass on Node 22 and 26 and in browser engines (`validation/browser/gate.mjs`) (#203, #204, this pull request).
- The app's data (841 files, 564 MB) is out of git: the six set folders in `public/` are ignored and only `public/manifest.json` is committed, so rebuilding a map or table no longer grows the repository. A clone runs `npm run data` to fetch it from the published releases (the dev container does this itself); CI and the Pages build fetch and verify it, cached on the manifest. The older history still holds the data until it is rewritten (this pull request).
- The orrery is live at https://zyzzbarth333.github.io/digital-orrery/, deployed by GitHub Actions on every merge to main, with its data fetched from the six published data releases and verified against the manifest (this pull request).
- The data the app loads is pinned and fetchable, as ADR-0001's phase B begins. `public/manifest.json` lists all 839 files (547 MB) by set, with each file's size and SHA-256 and each set's version (a hash of its files). `npm run data` fetches any set that's missing from the project's GitHub Releases and verifies it; `npm run data:manifest` rebuilds the manifest; and `npm run data:publish` publishes a set's new version, only with `--yes`. CI checks the data matches the manifest; the dev container fetches it; a clone without it is told so in the sky; and the build can be served from `/digital-orrery/`, with a Pages workflow to run by hand. The data stays in git until its releases are published (this pull request).
- `npm run bench:frames` times frames at DPR 2 and at phone size (`--size 390x844 --dpr 2`), where every sample used to be left out: its zoom assumed the page received the wheel delta it was sent, but the browser divides it by the device pixel ratio, so the camera stopped short of the scenario's distance. The zoom now measures its first step and closes to within 0.5 % (this pull request).
- The repository's boundaries are tidied, as ADR-0001's phase A: the 23 offline data scripts move from `src/physics/` to `pipelines/`, and the flown-mission validations and their libraries to `validation/`; the clock and journey view types the scene uses move to `src/types/`, so `src/scene` imports nothing from `src/app`; and Node is pinned to 22 (`.nvmrc`, `engines`, the dev container and CI, which ran 20 and 22). The built app is byte for byte the same (this pull request).
- The scene's data loaders (magnetic fields and auroras, satellites, small bodies, spacecraft, the surface maps and the decode worker) fetch through `getJson`, `getBuffer`, `getText` or `fetchOk` (`src/physics/fetchData.js`), so a missing file fails as `<file>: HTTP 404` and is never read as data. Two had no check at all: the small-body list and the spacecraft's month files (this pull request).
- Six clean-ups from the 19 Nov code audit, with no change to what the app does: the vector helpers copied into about 50 files come from one `src/physics/vec.js` (four files' `norm`, which meant normalise, is now `unit`); `Readout`, `Row`, `HINTS` and the plates' number formats live in `src/app/readout.tsx`, which ends the import cycles between `panels.tsx` and two plates; the scene keeps one `focusTarget` in place of four fields cleared by hand in ten places, which also stops a spacecraft staying marked as focused after a satellite is picked; `src/app/stores.test.mjs` checks the journey and mission stores with a stand-in worker (a stale reply dropped, a 404); the kernel's worker messages are typed, with `// @ts-check` on the five files they cross; and six loaders fetch through one `getJson`/`getBuffer` (this pull request).
- The scene reads its own size once per resize, not about twenty times a frame, and the reduced-motion setting once, not three times a frame: the browser now restyles the page once a frame instead of twice on the Earth view. The saving is under 0.05 ms a frame, and frame times are unchanged within noise on both GPUs (this pull request).
- The 6-DOF craft's frame-cost check in `attitude.test.mjs` no longer fails by chance when `npm test` runs files side by side: it compares the CPU time of each frame with its point-mass twin's, and takes the median ratio (tolerance 1.1), instead of the wall clock's average against a 0.5 ms margin (this pull request).
- One [roadmap](docs/roadmap.md) lists what comes next: the accuracy roadmap from the Physics and accuracy page, merged with the follow-ups each piece of work left, by area (this pull request).
- `npm test` takes 146 s instead of 461 s on a shared machine. It runs the check files four at a time, with the journey and mission validations in parts, and prints each file's output whole and in order. MESSENGER's blind replay stops a day past the Earth flyby, where it is already lost. Every check prints the same tolerance and value as before ([docs/performance.md](docs/performance.md#the-test-suite), this pull request).
- A GPU benchmark or docs-clips run started inside `flock ~/.cache/digital-orrery/gpu-bench.lock …` no longer waits for ever on the lock its own wrapper holds: it sees the holder is its parent and goes on under it (this pull request).
- A git worktree builds and tests without a `node_modules` of its own: `src/physics/sgp4.js` imports satellite.js by name, and a small Vite plugin keeps its WebAssembly build out of the bundles, which come out byte for byte as before (this pull request).
- `npm run bench:frames` times the app's frames on the integrated and the discrete GPU, a build against main, and prints the table a pull request needs (this pull request).
- The README is half as long: what is accurate and what is not, with the roadmap, is now [docs/accuracy.md](docs/accuracy.md), the credits are [docs/credits.md](docs/credits.md), and the project's folders are in [How it fits together](docs/architecture.md). The accuracy page describes the kernel as it is now: error-controlled Dormand–Prince, Encke's method, impacts at the surface (this pull request).
- The clips are filmed again from the app as it is now, with three more: the Earth's satellites, its magnetic field and auroras, and Jupiter's irregular moons (this pull request).
- Clips of the app running in the README and the docs (a flight to the Earth, time warp, Jupiter's moons, the guides, a launch, the plotting table and Artemis II), and `npm run docs:clips` to film them again (#76).
- Screenshots in the README, a glossary, an architecture diagram, and the credits as tables (this pull request).
- CI, a contributing guide, a security policy, this changelog and a citation (#68).
- A think-aloud usability test kit: eight scenarios, a facilitator script, a recording sheet with SEQ and SUS, and a Firefox protocol (#58, `docs/ux/think-aloud/`).

### Planning and flying
- The plotting table has a MAP station: the solar system as a metro map of delta-v, from the ground to low Earth orbit, escape, and each body's transfer, low orbit and surface, every line labelled in km/s. Its reference is worked from the planner's own body data (Hohmann transfers from a 300 km orbit, capture 10 % of the radius up, no losses, aerobraking not counted); "For your dates" prices the lines from the current journey's solution and lists the burns no line holds. A picked station is added as PLOT's next stop ([docs](docs/physics/journey.md#the-delta-v-map), this pull request).
- The GO board says what to change when a row reads NO GO, worked out rather than guessed. A hit names the body even when it is not in the journey, and how the plan meets it: through a planet's well to its moon (the approach's height over the cloud tops), at the stop (how far lower the kernel's flight came in), or in passing (the plan's closest approach and its date). Each row then offers two or three changes, each with the journey's delta-v after it: another departure date that keeps clear, a stop in the planet's orbit before its moon, a higher pass, a flyby skipped, the budget the plan needs. RE-PLAN makes a change in one press, as a click on a date in the timeline does; SET sets the budget. The options are worked out in the profiles' worker ([journey](docs/physics/journey.md#what-to-change), this pull request).
- The plotting table's scope now shows where the planets are and will be. Each visited body has a ghost ring on every date of the journey (L for the launch, then each waypoint's number, amber where the craft meets it), and its path is drawn bright from the departure to the time cursor, so moving the cursor sweeps the planets round with the craft. For the leg under the cursor, the scope draws the phase angle at departure and says why the window opens then: "On 2028-03-25 Venus is 43° behind Earth. A Hohmann transfer (146 d, half an orbit) wants it 54° behind Earth", and how often that line-up comes round (Earth to Mars: 44° ahead, every 780 days) (this pull request).
- The delta-v ledger now says what each burn pays for and lists what costs nothing. A flyby's gravity assist is a credit line: the change it makes to the craft's heliocentric velocity, which an engine would have to burn for, less any burn at the flyby (Galileo's Earth flyby, +7.26 km/s, free). A powered flyby's burn says why it is paid: the pull turns the path but cannot change the speed about the planet. Each landing says how it is paid for: "powered descent 1.63 km/s from 100 km" on an airless body, "entry and parachutes, no propulsive Δv" through an atmosphere. The leg readouts and GO's Flybys and Landings rows show the same (this pull request).
- An orbit at the Moon (or any airless body) followed by a landing there no longer lands for free: the descent is priced at the orbit's speed, 1.63 km/s from 100 km, and the flight now flies it, and the lift-off after. From an Earth orbit, a landing is one deorbit burn and the entry, not a circularising burn; a journey that opens with an orbit change no longer loses the first half of its first burn (this pull request).
- The plan now says when a low lunar orbit falls. The Moon's lumpy field raises a low orbit's eccentricity until its periapsis reaches the ground, quickest near the equator, where journeys from the Earth arrive: 100 km up, within weeks. The planner flies the orbit's mean eccentricity through the stay, averaged over each turn, and a new low-orbit lamp warns when it falls in the stay, how short a stay holds, and how high an orbit does; the leg's panel has an Orbit row. 75 days 100 km up, the plan has it fall on day 29.6 and the kernel's flight hits the Moon on day 29.3; 200 km up it holds (this pull request).
- A flown journey's aims at a planet no longer cancel the planet's own pull. Each aim, flown without the planet, aims where the planned hyperbola would carry the craft by the arrival, not at the B-plane point, and the first measures the planet's pull up to the second with side runs. Corrections fall from 210 to 71 m/s on a year at Mars and home, from 1,131 to 460 on Galileo's route, and from 696 to 634 to Europa and home. Flybys now pass on the planned minute, where they came 40 minutes to an hour early (this pull request).
- A stay of 30 to 120 days in lunar orbit now has its plane priced: the planner flies the orbit's plane through the stay in the Moon's whole gravity field and the Earth's and the Sun's pull, averaged over each turn, prices leaving out of it on the day, and suggests the day near it the plane holds the way out. The trims on the way in put the capture in the plan's plane. Before, the leg said "not priced" and charged the burn in the plane: after 75 days 200 km up, 831 m/s against the 908 flown; now 921, within 1.5 % (this pull request).
- A journey started from a craft's own state now takes a deep-space burn (or a broken plane) on its first leg when that leg runs nearly 180° round the Sun, as legs between bodies do, with the craft's own orbit as the plane. From a craft near the Earth to Mars, leaving on 18 Nov 2026, the leg cost 12.72 km/s direct and now 5.47; flown, its corrections fall from 973 to 86 m/s. The plane lamp and the leg's options show it (this pull request).
- Leaving a moon for another planet, the planner takes the cheaper of the two ways out about the planet, a swing-by of it included, and charges a swing-by that comes within two planet radii a margin that grows to the surface. The price no longer jumps from one day to the next: leaving the Moon for Mars it fell 0.69 km/s between stays of 20 and 21 days, and now moves at most 39 m/s an hour. The flight aims a swing-by that passes close to the planet early, before the pass (this pull request).
- After a long stay in a planet's orbit, a flown journey now leaves for what the plan prices. The trims on the way in aim the parking orbit's node so it turns onto the plan's on the planned day, for under 1 m/s, and the planner prices the orbit's plane at the radius the capture flies, its mean radius. A year at Mars, the departure on the planned day was 3.5 % over the plan and is now 0.4 %; on the day the parking orbit lamp suggests, 4.3 % and now 0.2 %. The plan's estimate of the flight's wait for the plane now searches as the flight does (this pull request).
- A journey's capture now ends in a circular orbit at the planned height. The burn still starts at periapsis, steered in two halves, then a small Hohmann transfer sets the orbit's mean radius. Held retrograde, a 2 km/s capture at Mars left the orbit at e 0.046, and leaving a year later cost 3.8 % more than the plan; now it is e 0.002 and 0.8 %. A departure that waits for its orbit's plane now leaves at the cheapest moment, not the first half-day that saves 2 % (this pull request).
- Craft launched in the app carry an attitude (6-DOF). The MISSION tab
  points them prograde, retrograde, normal, radial, along the next node
  or holds them still, and they turn in the time their thrusters' torque
  allows, under the gravity gradient and, low in the air, the drag's
  torque. Burns fire along the body axis. Within 50,000 km the scene draws
  the craft's attitude at its marker. Real missions and journeys stay
  point masses. A followed craft's marker no longer vanishes when the
  camera is under a kilometre away (this pull request).
- A 6-DOF craft's attitude thrusters burn propellant from its tank, shown
  in the ATTITUDE readout; its inertia falls as the tank empties, so it
  turns faster light; and it turns to each manoeuvre node by itself, in
  time to settle before the node fires (AUTO NODE TURN), saying in the
  log when it can't. The node mode now holds the direction it burned
  along afterwards (this pull request).
- A held attitude costs propellant as a real one does: the thrusters keep
  it within a 0.5° deadband by pulses of their minimum impulse bit, and
  the hold pays that limit cycle (about 0.34 kg a day for the app's
  craft, where it paid almost nothing), or the disturbance it holds
  against when that is larger. The ATTITUDE readout shows what holding
  costs a day (this pull request).
- A craft launched from the ROCKET tab turns as its own stage would: its
  inertia is a cylinder of the stack's diameter round a tank that holds
  its stages' propellant, and its thrusters are sized to turn it as
  briskly as the MISSION tab's craft, instead of both being the 1.5 t
  box's. The MISSION tab's own craft is unchanged (this pull request).
- Plan a journey of any number of legs, compare each leg's transfers, fly
  it in the kernel and size the rocket for it (#41). Shape it by hand with
  burn nodes and flyby aims (#44). Plan it on a full-screen plotting table
  (#51), with STACK and GO stations (#54). Resonant returns to the same
  planet, as Galileo's Earth flybys (#59). Journeys land, stay and lift
  off, and leave a moon for another planet (#65).
- Leaving a moon for another planet is priced by where the moon really is
  on the day, so the planner's price for leaving lunar orbit for Mars is
  within 2 % of the flight's, not 26 % short. The window strips for such
  legs show the month's ripple a day at a time, and the planner suggests
  the best day in the stay: an option, a lamp and a mark on the strip
  (#81).
- A long stay in a planet's orbit turns the orbit's plane (the planet's
  J2 regresses its node, about 9° a day 400 km over Mars), and the planner
  now prices it. The departure is priced out of the plane on the planned
  day, the leg shows how far off the plane is, and the window strip prices
  each date with it. A parking orbit lamp, an option and a mark on the strip give
  the day near the planned one when the plane holds the way out. After a
  year at Mars the plan's price for the departure is within 5 % of the
  flight's, and the flight's wait for the plane within a day. The Moon is
  not priced: J2 alone does not turn a lunar orbit (#94). At Jupiter and
  the other giants the node's rate takes their zonal terms beyond J2 as the
  kernel does (to J12 for Jupiter, 2.5 % faster than J2 alone 1.5 radii
  out); since #98 it had fallen back to J2 alone (this pull request).
- Journeys are flown in the full model, with the Earth's and the Moon's
  gravity fields (mascons included), drag and sunlight, and their craft
  no longer flies bare: a Moon landing comes down on its site. The bare
  model is kept as a fallback where the full model's aims can't converge,
  and the craft's Model row says so (#81).
- A journey from another planet to the Moon is flown to the Moon, not into
  the Earth: its aims are at the Moon itself, and a landing after a long
  capture works its descent out from the orbit it is in (this pull
  request).
- Journeys to and from the planets' major moons (Europa, Ganymede, Titan
  and the rest) are flown with those moons' gravity, as the kernel gives
  it. Earth orbit to Europa orbit is captured 0.1 km off its planned
  periapsis, where it came in 300 km low and hit Europa. A descent lands on
  Europa, Titan is entered at its planned height, a moon flyby is aimed at
  the moon, not its planet, and leaving Europa for Earth is flown within
  1 % of the planner's price. Captures and departures burn near
  impulsively, as the plan prices them (#105). The parking orbit at such a
  moon now holds the way out through its stay: its plane is set by the
  last aim down the planet's well, two days out, allowing for the stay's
  turn of it (ten degrees over six days at Europa), so leaving Europa for
  Earth costs 0.3 % over its price, not 0.9 % (this pull request).
- A leg that runs nearly 180 degrees round the Sun is planned on a broken
  plane: in the departure's orbit plane to about halfway, then a burn that
  turns the plane onto the target. Leaving lunar orbit for Mars after 23
  days costs 4.57 km/s, not 15.69, and the price no longer leaps as the
  stay changes. The flight no longer pays hundreds of metres a second
  chasing a plane that won't hold. A plane lamp says where the plane breaks,
  and the direct arc is listed beside it for comparison (#89).
- Burn nodes on a broken-plane or bi-elliptic leg no longer skip its burn
  at the break: the leg keeps it, priced by what the nodes left it to do,
  and aiming a node before the break aims it at the break point. In
  flight, such a leg's departure, if it waits, is re-aimed at the break
  point, not straight at the target (this pull request).
- Such a leg is now flown with a deep-space burn: the burn near halfway
  can go anywhere, so it reshapes the transfer as well as turning its
  plane. It is the optimum by Lawden's primer vector conditions, never
  dearer than the direct arc or the broken plane, and up to 76 m/s
  cheaper than the broken plane leaving Earth orbit for Mars in November
  2026. Its price still runs smoothly as the dates change. "Broken plane"
  is listed beside it and can be chosen, and the plane lamp says where the
  burn is (this pull request).
- Choosing the direct arc or the broken plane for a leg near 180 degrees
  can be undone: the planner's deep-space burn stays in the leg's options,
  where before only "Lambert, as scheduled" was left, priced as the direct
  arc but giving the deep-space burn. A stay re-timed by an option shows
  to a hundredth of a day, not as a long decimal (this pull request).
- The ROCKET tab offers the journey's own stack, as the plotting table's
  STACK station sizes it, beside the real launchers, and the journey as
  its job: its ascent can be flown and launched from the pad. What sizing
  leaves out (thrust, sea-level Isp, size, drag) are the real launchers'
  medians, shown as estimates (this pull request).
- The ROCKET tab flies OpenRocket designs (#29). It starts from real
  launchers, Saturn V, Falcon 9 and Electron, greyed as published (#35).
- Artemis I and II fly in the app against NASA's trajectories (#19, #21,
  #24), with Orion's mass falling burn by burn (#30). Orion flies its
  entry to splashdown (#26).
- Juno's 2012 deep-space burns and 2013 Earth flyby fly in the app against
  JPL's reconstruction (`?mission=juno2013`), and DART's last five weeks to
  Dimorphos against its navigators' (`?mission=dart`): burns along their
  measured directions about the Sun, aims flown in the craft's own
  sunlight and as they are flown; Juno shows no flyby anomaly, and the
  app's DART strikes 23 m from Dimorphos's centre (#97).
- LRO's capture at the Moon in June 2009 flies in the app against its
  final reconstruction (`?mission=lro`), down to its 30 km commissioning
  orbit in the Moon's GRAIL field, checked degree by degree; burns the
  reconstruction can't resolve are fitted as the engine would fly them
  (#113).
- Voyager 2's Uranus encounter is checked too, past Miranda and Uranus on 24 January 1986 against NAIF's reconstruction: 2.3 km off twelve hours on, and 0.30 km with the reconstruction's thruster firings put back. Craft near Uranus and Neptune now feel the fields those reconstructions were fitted with: Uranus's J2 to J6 and its five moons' GMs from URA182 (Oberon's 214.2 km³/s², not 205.3), Neptune's J2 to J6 and pole from nep097. Neptune's new pole takes Voyager 2 at Triton from 3.2 km off to 2.6 km; the J2 two sigma larger that had brought it to 1.6 km only made up for those firings (this pull request).
- MESSENGER's cruise to Mercury, 2004 to 2011, flies in the app against
  JHU/APL's reconstruction (`?mission=messenger`): six flybys, every burn
  within 1.1 % and 1.7° of APL's record, and the sunlight it steered by
  fitted every 10 days, which brings 49 coast arcs within 5.4 km. A real
  mission's flown path is now interpolated in TT seconds, so a leap
  second no longer puts it 38 km off (this pull request).
- Craft near Mercury and Venus feel their gravity fields, MESSENGER's
  JGMESS160A and Magellan's MGNP180U, to degree 20 by default (`mercury:
  { degree }` and `venus: { degree }`, as the Moon's). MESSENGER's pass
  338 km over Venus now leaves 0.7 mm/s in the reconstruction's 10 s
  steps instead of 105, and ends 0.6 km off half a day later instead of
  4.0 (this pull request).
- Craft feel the planets' major moons near them (#39), with their J2 and
  C22 (#49), the heaviest asteroids (#53), and sunlight pressure with
  Earth and Moon shadows (#22).
- The kernel integrates about the solar system barycentre, with the Sun
  on DE442's path, as DE, GMAT and Orekit do (#64).
- Impacts and touchdowns are found where the craft met the ground, not up
  to a step later and tens of kilometres below it, so a landing's speed is
  its speed at the surface (#77). The moons' pull is checked on Juno's
  pass over Io and Cassini's over Titan too, which measure those moons'
  J2 and C22 (#77).
- At a day a second the kernel stays in its worker through Artemis II's
  entry: each request has a time budget, so the entry is flown in pieces
  rather than in one 4 s request that the page took for a dead worker,
  after which every step ran on the page's thread (#82). On a slow
  connection the worker's tables can take longer to load than that
  timeout; the timeout now waits for them (this pull request).
- The kernel places the moons of Mars, Saturn, Uranus, Neptune and Pluto
  to 10 m instead of 100 m, so a slow pass is followed more closely:
  Cassini's over Titan to 4 m nine hours on, from 93 m (#86).
- Jupiter, Saturn, Uranus and Neptune pull with their J4 as well as their
  J2, from the same published solutions: Juno's pass over Io is followed
  to 40 m an hour on, from 51 m (#93).
- Jupiter pulls with its zonal field to J12, and the kernel places
  Jupiter and its four large moons to 10 m instead of 100 m. Juno is
  followed through its PJ57 perijove, 1.02 Jupiter radii out, to 0.28 km
  there and 0.55 km two hours on; with J2 and J4 alone it was 5 km
  (#98).
- Saturn pulls with its zonal field to J12, Jupiter with the tide its
  moons raise on it, and Enceladus with its J2 and C22; Saturn's moons are
  placed to 16 m. Four more passes check the kernel against the craft's
  own tracks: Juno at Europa, Cassini at Enceladus and between Saturn
  and its rings, and Voyager 2 at Neptune and Triton (this pull request).

### The sky and its bodies
- Mars shows the dust that orbiters measured on the sim date, from 3 March 1999 to 26 December 2022 (MY 24 to MY 36): each sol's column dust optical depth map from the LMD's climatology (Montabone et al.), drawn as a haze over the Viking map. The haze is thickest at the limb, lit by the Sun alone, and thinner over high ground. In the 2018 global storm it hides the surface. Mars's plate has a Dust row with the sol's mean and highest optical depth, its Mars year, sol and Ls. Outside those dates it reads "No observation for this date" and nothing is drawn. The maps come as a new `marsdust` data set (61 MB; one sol is a 7.2 kB range), CC BY-SA 3.0 like their source, baked by `npm run build:marsdust`; Mars's calendar (Ls and the Mars year) is new in the physics, checked against Mars24 and DE442 ([Mars dust](docs/frontend/mars-dust.md), this pull request).
- Close up, the ISS and Hubble are now NASA/JPL-Caltech's models from NASA's Eyes on the Earth, scaled to NASA's 109 m and ESA's 13.2 m. The ISS flies its usual local vertical attitude and turns each pair of wings on its alpha joint and each wing on its beta gimbal to face the Sun, as Eyes does; it is the station of about 2020 (Pirs, no Nauka or roll-out arrays), and its outside payloads come and go with the date. Hubble flies at its nominal roll, its tube kept away from the Sun and its arrays turned square to it. Each model loads only when the camera is on it and close. Tiangong has no free model and stays built in code, and its plate says so ([satellites](docs/frontend/satellites.md#close-up-models), this pull request).
- Close up, twenty of the spacecraft beyond Earth and the MISSION tab's Juno, DART, LRO and MESSENGER are now NASA's own models, not markers: eleven from NASA 3D Resources (JWST, MRO, MAVEN, Juno, LRO, MESSENGER, Mars Odyssey, DSCOVR, Roman, Parker Solar Probe and Voyager) and eleven from NASA's Eyes on the Solar System (DART, Psyche, Lucy, Europa Clipper, New Horizons, JUICE, Euclid, SOHO, Mars Express, Danuri and CAPSTONE), each scaled to a published size. Each loads only when the camera is on its craft and close. The app carries none of their attitudes, so each is drawn with its arrays or shield to the Sun (the Voyagers and New Horizons with their antenna to the Earth), and its plate says so. Juno turns its main engine along each burn. DART releases LICIACube on 11 September 2022, and the CubeSat drifts away at 1.4 m/s ([spacecraft](docs/frontend/spacecraft.md#close-up-models), this pull request).
- Close up, your own craft are drawn as models at their true size: Orion as NASA/JPL's Artemis II model from Eyes on the Solar System (the crew module alone after separation), the MISSION tab's 2 by 2 by 3 m box, the ROCKET tab's Saturn V as NASA's model cut into its stages, and Falcon 9 (with its legs and grid fins), Electron or your own stack built at their published sizes, standing on the pad, climbing nose along its velocity and dropping each stage as it separates. Each is turned by its attitude, lit by the Sun and the Earthshine, dark in eclipse, with a plume while its engine burns; the MISSION tab's CLOSE UP section says what is modelled and what is worked out. The spacecraft beyond Earth stay markers, and their plates say so ([missions](docs/frontend/mission.md#close-up-models), this pull request).
- A solar eclipse now shows from space: the Earth's air was drawn over the Moon's shadow as if the Sun were whole, hiding it; now the air in the shadow darkens too, so the umbra and penumbra of 8 April 2024 and 12 August 2026 cross the ground ([lighting](docs/frontend/lighting.md#every-case), this pull request).
- Moons cast their shadows on Saturn's, Uranus's and Neptune's rings, as long spikes near equinox (Tethys's across Saturn's on 21 April 2025), and Saturn's rings shade its moons: Mimas goes dark in the B ring's shadow (this pull request).
- Satellites, craft and probes are shadowed by true cones with a penumbra, by the Moon as well as the Earth (the satellites had a cylinder of the Earth's radius, craft and probes none): their markers and models dim, and their plates and the mission readout have a Sunlight row (lit, the share of the Sun in a partial eclipse, or in eclipse and whose). A focused asteroid, comet or irregular moon takes any body's shadow that reaches it (this pull request).
- The Earth's shadow on the Moon is its true size: the Earth casts it 87 km larger, the occulting layer Herald and Sinnott fitted to 22,539 crater timings; the 7 September 2025 umbra is 0.739° in radius against EclipseWise's 0.740° (this pull request).
- Landing sites beyond the Moon: 37 more places where spacecraft landed, crashed, struck or went in, on Mars (Vikings to Perseverance and Tianwen-1, with the crashes and the Soviet estimates), Venus (the Veneras, Vegas and Pioneer Venus probes), Mercury (MESSENGER), Titan (Huygens), Jupiter (the Galileo probe), Saturn (Cassini), and Eros, Ryugu and Bennu. Each is placed on its body's reference ellipsoid, turned with its IAU rotation, with its source on its plate: NASA NSSDCA, the PDS, NASA's and ESA's mission pages and papers. The rail's Landings section and FIND reach every one ([landing sites](docs/frontend/landing-sites.md#beyond-the-moon), this pull request).
- Close to the ISS, Tiangong or Hubble, the satellite is drawn as a small model at its published size, in its orbit's local vertical frame with its arrays turned to the Sun, lit by the Sun and the Earthshine and dark in the Earth's shadow; any other satellite as a stand-in, and its plate says so ([satellites](docs/frontend/satellites.md#close-up-models), this pull request).
- The satellite plate gives the speed over the turning Earth and the ground track's speed beside the inertial speed, live as the clock runs (the ISS: 7.67, 7.34 and 6.87 km/s) (this pull request).
- Clicking a guide's tag (a pole, an SOI or Hill sphere, a Lagrange point, a pull, a field's tag) or an orbit line opens a plate: the pole's RA and Dec and the axis's tilt, the sphere's radius, the point's distances and stability, the pull, the orbit's elements, each with its source tag. They had a hover title or nothing ([what a click shows](docs/frontend/scene.md#what-a-click-shows), this pull request).
- The landing-site plate's equations show again: their TeX had lost its backslashes (this pull request).
- Over the Americas and the Pacific the Earth's clouds are those of the sim's minute: GOES-East and GOES-West's GeoColor frames, one every 10 minutes from GIBS, drawn where the Sun was up and the satellite sees the ground well, and blended into the daily pass at their edges. Near now the frame is the newest GIBS has, about an hour old; the Earth's readout names its time ([textures](docs/frontend/textures.md#daily-earth), this pull request).
- The Earth near now shows the real weather everywhere. GIBS fills each day's mosaic in some hours behind the satellites, so "yesterday" covered only the Americas and the Pacific at 10 UTC, and Africa, Europe and Asia had no clouds. Within two days of now the day is drawn over the two before it, each place from the newest pass that has it, and the Earth's readout has a Clouds row naming the days and the share of the globe each gave ([textures](docs/frontend/textures.md#daily-earth), this pull request).
- The Moon in a total lunar eclipse is copper, not black: the sunlight the Earth's air bends into its shadow, reddened and dimmed through the same atmosphere the sky is drawn with, about 1/3,000 of sunlight at the umbra's centre and brighter toward its edge, drawn at a display level so it shows (the 7 September 2025 eclipse; [lighting](docs/frontend/lighting.md#light-in-the-earths-shadow), this pull request).
- Every moon now casts its shadow when it crosses its planet, and moons eclipse each other: each body's four shadow casters are picked each frame from those whose shadow reaches it, not the four largest moons, so Tethys's, Enceladus's and Mimas's shadows cross Saturn and Miranda's crosses Uranus (this pull request).
- The spin axes and their arrows are drawn as an instrument's marks: strokes 1.5 pixels wide at any distance, smoothed, with a filled arrowhead, where they were aliased 1-pixel lines with a hand-drawn V that shimmered as the arrow turned (this pull request).
- Magnetic field lines carry faint pulses: trapped particles bouncing between their mirror points, fast over the magnetic equator and slowing to a stop where they mirror, as a particle that keeps its magnetic moment does. The lines themselves stay still, as a field's lines do. The pulses stop while time is held and are off with reduced motion ([magnetic fields](docs/physics/magnetic-fields.md#field-lines), this pull request).
- Pan across the solar system with a body in focus: right-drag, middle-drag or Shift-drag, or two fingers on touch, which also pinch-zoom (the touch hint promised pinch; nothing handled it). C, a double-click on the sky or the view plate's CENTRE key puts the view back on the body; a panned view rides with the body under time warp ([camera](docs/frontend/camera.md#panning), this pull request).
- A HOME key on the view plate, and H, fly back to the opening view (this pull request).
- A refresh comes back to where you were: the body, the camera and its pan, the clock's time, rate and RUN or HOLD, from this tab's session, and every layer switch in the rail, for this browser. A new tab starts at home, and a URL's `?focus=` or `?t=` still wins ([camera](docs/frontend/camera.md#across-a-refresh), this pull request).
- The Moon's landing sites, as a layer the rail's **Moon landings** section switches on: every soft landing from Luna 9 to Blue Ghost, where Lunokhod 1 and 2 and Yutu stopped, the landers that crashed and were found, and the early craft never found. Each is where the LROC team measured it in its images, to metres, and the rail flies to any one, framing it from low over the ground across the sunlight, the camera's up the site's own vertical. Its plate gives the mission, when it landed, the crew, the coordinates and their source, and the Sun's height there now. The sites are within 85 m of SPICE's MOON_ME (this pull request).
- The planets' and moons' maps load GPU-compressed where the GPU can take
  them (KTX2 with Basis Universal, transcoded to BC7, ASTC or ETC2): a
  quarter of the video memory, so an 8k map takes 45 MB, not 179. Colour
  maps that look the same are ETC1S, about the WebP's size; the rest, and
  the normal maps, are UASTC, 2.5 to 4 times larger to download (the
  Moon's map 25 MB, not 5.5). The sky stays WebP, so the start downloads
  no more than before. Other GPUs, and `?webp`, keep the WebP maps.
  `npm run build:textures` rebuilds them, `npm run bench:textures`
  measures them (this pull request).
- Jupiter, Uranus and Neptune have their rings. Uranus's ten narrow rings run on their measured orbits (French et al. 2024), eccentric, tilted and precessing, with depths and shapes from Voyager's occultations; its dust bands, ν and μ are there too. Neptune's Adams arc sits where it was last measured, with Le Verrier, Lassell and Galle. Jupiter's main ring, halo and gossamer rings are dust: faint, and brightest from Jupiter's shadow. Rings narrower than a pixel stay one steady line. They are as faint as the real ones; `?exposure=N` lengthens the exposure, as ring photographs do ([rings](docs/frontend/rings.md); #110).
- The rings are truer to the measurements: Uranus's rings carry all ten of their measured normal modes; Neptune's Adams ring has the 42 lobes Galatea forces on it, and its arcs are as bright and where they were at each date they were seen, so Liberté and Courage are gone since 2009; the ring particles are as dark as Voyager measured them (#120).
- Jupiter's main ring has its measured shape: brightest over its outer 1,000 km, at 1.7 times its mean, from 16 New Horizons LORRI images reduced to brightness against radius (this pull request).
- Planets and Pluto come from JPL DE442 for 2000–2050 (#48). The moons
  come from JPL's satellite ephemerides to within a kilometre, 76 of them
  (#33, #56). The Earth turns on UT1 with polar motion (#50).
- Jupiter's, Saturn's and Neptune's 381 irregular moons, as a layer the
  rail switches on: points, labels and orbit lines, and each one to fly
  to with a plate of its orbit, sense, size, GM and discovery. From 2000
  to 2049 they come from JPL's satellite kernels for them, within 0.51 km
  (#80). Each has a real size, measured by NEOWISE for 13 and estimated
  from its brightness for the rest, and the 23 whose shape is known are
  drawn as ellipsoids turning at their measured periods (this pull
  request).
- Bodies are drawn as their IAU ellipsoids (#47). Fourteen moons have USGS
  surface maps (#42).
- 135,353 asteroids and comets (#27), the faint main belt as a haze from
  1.45 million orbits (#32). Any of them can be found and flown to (#52,
  #62).
- Every barycentre can be flown to, with orbits about the SSB (#38).
- Earth satellites: the 16,892 active satellites CelesTrak lists, moved by
  SGP4 from their GP element sets and turned from TEME into J2000, dimmer
  in the Earth's shadow. The ISS, Tiangong, Hubble, GPS, Galileo and the
  geostationary weather satellites have their orbits. Any satellite can be
  found by name, NORAD number or designator and flown to, with a data
  plate. A **Latest** key fetches CelesTrak's current elements (#79).
- Tracked debris and spent rocket bodies round the Earth, each on a switch
  of its own in the rail and drawn dimmer, in a colour of its own: the
  2,679 pieces of the three breakups CelesTrak keeps as groups (Fengyun-1C
  in 2007, Cosmos 2251 and Iridium 33 in 2009), 2,194 rocket bodies and 573
  analyst objects. A debris cloud can be flown to from the rail, which
  draws its pieces brighter and gives its breakup and orbits on a plate.
  Search finds any of them (this pull request).
- Spacecraft beyond Earth orbit: the orbiters of Mercury, the Moon, Mars
  and Jupiter, the observatories about the Sun-Earth L1 and L2 points (JWST,
  Roman, Euclid and others) and the probes in cruise, on JPL Horizons'
  trajectories for 2026 and 2027, with their paths, a fly-to list and a data
  plate that says whether the clock is in a reconstruction or a prediction
  (this pull request).
- Guides for spin axes, real gravity fields, spheres of influence,
  Lagrange points and the strongest pulls (#43).
- Magnetic fields and auroras, two new guides. Field lines traced through
  the Earth's (IGRF-14), Jupiter's (JRM33 with its current sheet),
  Saturn's (Cassini) and Uranus's and Neptune's (Voyager) measured fields,
  shaded by strength, with each dipole's tilt and offset. The Earth's
  auroral ovals for the day's Kp, green below red on the night side;
  Jupiter's and Saturn's main ovals and Io's footprint (#84).
- The Earth's aurora comes from NOAA's live OVATION Prime map when the
  clock is near now, Starkov's oval otherwise. Uranus's and Neptune's
  auroral zones and Mercury's field join the guides, and a third guide
  draws the radiation belts of the Earth, Jupiter and Saturn along their
  L-shells, the Earth's inner belt dipping over the South Atlantic (#88).
- Ganymede's own field and auroral ovals, Mars's magnetised crust and its
  aurora, and Europa's, Ganymede's and Enceladus's auroral footprints
  beside Io's, each placed ahead of its field line by the lead angle Juno
  measured. Uranus and Neptune have radiation belts too, and the belts
  cost an integrated GPU about a millisecond at Earth instead of eight
  (#100).
- The Earth's field lines are bent by its magnetosphere for the day's Kp
  (Tsyganenko's T89): squeezed on the day side, drawn into a tail on the
  night side. Saturn's lines stretch through Voyager's ring current,
  Ganymede's close inside Jupiter's field and open into it, and the Sun
  has field lines too, from the Wilcox Solar Observatory's model for the
  date's Carrington rotation: loops over the streamer belt and open lines
  from the polar holes (#118).
- The Earth's magnetopause and bow shock are drawn for the solar wind
  NOAA measured, when the clock is within the last week, and the Earth's
  field lines end at the magnetopause. Jupiter's and Saturn's
  magnetopauses and Jupiter's bow shock are drawn too. With the Sun
  focused, its current sheet and Parker spiral reach out to 6 AU, in
  amber and blue sectors (this pull request).
- The gravity field of every body at once, as field lines flowing toward
  the masses in a plane through the focus: inertial, falling with the
  focus, less its own pull (Jupiter's moons' wells), or in the rotating
  frame of the focus and its parent, with the zero-velocity curves through
  L1–L3. The spin axes show which way each body turns, with Venus, Uranus
  and Pluto marked retrograde. Orbit lines fade where they pass close to
  the camera against their size, so a body's own orbit no longer cuts
  across the view when zoomed in on it (this pull request).
- A sharp Milky Way and a Sun that keeps one size (#34). The belt's haze
  costs a fifth as much on an integrated GPU (#55).
- Stars twinkle when seen through the Earth's lower atmosphere (#61). The
  Sun's corona shows when a body covers its disc (#63). The glare and the
  sky's dimming are checked from other planets and in transits (#67).
- The Earth's sky costs less near the Earth: frames 40 % shorter on an
  integrated GPU with the Earth in view, and 23 % in low orbit at a day a
  second, with the same look (#122).
- The Earth's air now scatters sunlight more than once, from Hillaire's
  multiple-scattering table: the twilight band reaches further past the
  terminator, bluer, the lit edge of a crescent Earth is bluer, and the
  haze over the day side is a little stronger. While the clock is held and
  the camera still (or only turning), the sky's table of view rays is no
  longer marched again every frame (this pull request).
- The faint belt's file is a quarter smaller, 17.4 MB instead of 23.1 MB,
  so the haze loads sooner on a slow link (this pull request).

### The console
- The clock takes a typed date and time. Press its window (or T) and it becomes a field in UTC: `2027-08-02 10:06`, a date alone (midnight) or a time alone (the clock's own day), with a trailing Z or UTC allowed and any other offset, or a day that doesn't exist, refused with a hint. Enter goes there, with BACK in the jump notice as for any set; Esc puts the clock back. The up and down arrows step the part under the cursor (year, month, day, hour, minute or second; with Shift, ten), moving the sky as they go, and BACK returns to where the clock was before the typing began, so creeping up on an eclipse takes a few key presses (`src/app/clock-entry.ts`, 37 checks in `clock-entry.test.mjs`) (this pull request).
- The console meets WCAG 2.2 AA in its first accessibility audit ([docs/ux/accessibility.md](docs/ux/accessibility.md)). The plotting table holds focus while it is open and hands it back when it closes; focus rings read 10.5:1 or better on fields, black strips and the plotting table's panels, where they were 2.5:1 and 1.1:1; the view turns with Shift and the arrows and zooms with [ and ], or from a VIEW key's pad on the view plate, with no drag or pinch; the ? sheet can turn the single-key shortcuts off; Space presses the focused key instead of holding time; radio groups and tabs take the arrow keys; on a phone, focus below the half sheet opens it fully, and at 320 px the clock and the peek's labels no longer clip; the master alarm and FIND's match count are read to screen readers (this pull request).
- The console's default type is larger and easier to reach: labels 13 px and legends 14 px at TYPE 1 (they were 11 and 12), and a screen 1,680 px wide or more starts at TYPE 2 until the reader chooses. + and − step the type from the keyboard, listed under ?; the TYPE keys stay in the rail's foot (this pull request).
- The console's type is sized for reading at a desk, after the flight-panel standards its look comes from (NASA-STD-3001 Vol 2, MIL-STD-1472): values and text 14 px, where most labels, keys, lamps and tags were 10 px. Three TYPE keys in the rail's foot step it up, the third reaching the standard's 18 px legends with the rail, plate and console widened; the choice is kept for the browser. Keys, tabs and lamps take their legends in B612 capitals, narrower than Michroma, which stays for strips and labels ([DESIGN.md](DESIGN.md#hierarchy), this pull request).
- The header keeps one row while its instruments fit and otherwise takes two on purpose: the clock, rate and time keys, then FLIGHT and the lamps under a STATUS label. It used to wrap wherever it broke, the panel code landing on the WARN lamp (this pull request).
- Colours keep one meaning each: HOLD in the clock window is pale amber, not RUN's orange; the delta-v ledger's budget line and the timeline's cursor are white, not green and orange. A key that is unavailable shows a flat, sunk face with its legend at 7.3:1, not a fade to 3.2:1, and an unlit plotting-table lamp's legend reads at 6.5:1, up from 3.3:1 (this pull request).
- The plotting table says what it is waiting for: the scope explains what draws there before there is a journey, the lamps why they are dark, and the porkchop no longer repeats its own title; the rail's AU · SUN key no longer clips (this pull request).
- On a phone the sky fills the screen under a slim band of the clock, RUN and FIND, and one sheet slides up over it with everything else. The sheet stops at peek (the name and two values chosen for the kind of object, each with its source tag: a planet's distance from Earth and light time, a moon's distance from its planet and period, a satellite's height and speed), half and full. It follows a drag, settles by the fling's speed, can be caught mid-flight, and Back or Escape drops it to peek. The camera frames the body in the sky above it. On its side, the sheet runs up the right. The rail's lower sections fold away, each saying what it has on, and hover styles no longer stick after a tap ([docs/frontend/phone.md](docs/frontend/phone.md), this pull request).
- The data plates hold up under the snapshots' worst names and numbers: on a phone the plate no longer scrolls sideways (its black strips ran 4 px past each edge), a designation stays on one line in FIND and in a plate's title ("C/1955 N1", "S/2023 S 38"), a satellite with no drag term reads 0 rather than 0.0000e+0, an asteroid with neither a size nor a magnitude says so instead of "from H null", and a magnetic tag's plate ends its sentence. A dev-only page, `/scripts/plates-worst.html` under `npm run dev`, shows each plate with demo or worst-case data (this pull request).
- The MISSION tab after a launch is a short panel, not a wall: the craft's readout stays on top, ENGINE and MANOEUVRE NODE stay open, and ATTITUDE, TRACKING and the LOG fold, each saying what it holds in its header ("Holding prograde · 0.06°/s", "fix every 24 h", the last log line), as do the engine, the node and the launch sections. The nine attitude keys sit as three opposed pairs (PROGRADE and RETROGRADE, NORMAL and ANTI-NORMAL, RADIAL OUT and RADIAL IN), then NODE, HOLD and FREE. REMOVE CRAFT acts at once again, since the notice at the top restores it (this pull request).
- The console's quick fixes from the second design critique: the GO board leaves a row with nothing to report dark (FLYBYS reads N/A, not a green GO for none) and checks the launch's parking orbit; ARMED is caution yellow with an ink legend, not the dark look of a selected key; removing a ROCKET stage asks to confirm; the focus ring is ink (orange read 2.8:1), FIND's placeholder 8.5:1, and its failure line no longer lingers after a pick; the ? sheet lists FIND's own keys; the ROCKET tab opens with Vehicle folded; "Size for this job" fits its key (this pull request).
- On a phone the header names the app ("digital-orrery: the real solar system, now, from NASA ephemerides"), and a first visit shows one line over the sky on how to touch it ("Tap a body's name to fly there · drag to turn · pinch to zoom"), gone at the first touch and remembered by the browser (this pull request).
- The ROCKET tab's sections say what they hold in their headers (the vehicle's mass and delta-v, the job and what it needs, the flight once flown), so a folded section still reads; the OpenRocket comparison stays folded until a design is open; and Launch from the pad is armed first, as the MISSION tab's launch is (this pull request).
- One FIND field at the top of the body rail reaches everything the app flies to: the planets and major moons, the irregular moons, the 135,353 asteroids and comets, the satellites, the spacecraft beyond Earth and the Moon's landing sites, each kind in a group of its first three matches with a kind tag on each. The `/` key focuses it; the arrow keys move through the matches, Enter flies to the marked one and Esc closes the list. A find whose layer is off switches that layer on first and says so under the field ("Satellites shown"). It replaces the small bodies' and the satellites' search boxes and the irregular moons' 381-entry Fly to list. The `?` key opens a sheet of every keyboard shortcut, and the rail's foot now reads "? keys · / find" (this pull request).
- The MISSION tab's launch is armed, then fired: ARM lights in caution yellow and says what will fly and when, LAUNCH fires it, and DISARM, Esc or any change to the form stands it down (this pull request).
- The console follows real flight panels' rules (now in DESIGN.md, from NASA-STD-3001 and MIL-STD-1472): every label is 6:1 or better against its panel (engraved labels darker, oxblood), a lit RUN key carries a dark legend, unlit lamps' labels read, the plotting table's DELTA-V lamp stays dark until there is a journey, and a flow's commit key (Fly it, Launch, Commit to the orrery) is a taller key outlined in ink, so RUN is the one orange key. STACK's real-launcher verdicts no longer run into their source tags (this pull request).
- The body rail keeps every planet in view at a laptop's height (1440×900, 1366×768): it scrolls as one, so no list in it is squashed to a row and its foot (keys, how it works, credits) is always reachable. On a phone the page no longer slides sideways (the guides row scrolls in its own strip, and opening the console no longer pans the app), and the sky keeps about 180 px when the data or the console is open, where it fell to about 20 px (this pull request).
- The plotting table's GO board names the rocket it checks (STACK's sized stack, the ROCKET tab's "Journey's stack"), and the ROCKET tab says when it shows another vehicle, with a key to fly the journey's stack. The irregular-moon list says "retrograde" in place of "(r)", and the journey's date control reads "When a date slides: later ones follow / later ones stay" (this pull request).
- Source tags open each value's equation and source, set in a bundled
  math font (#31, #36, #37). The app has an icon (#31).
- The console's HDR sky and camera flights (#28).

### Fixes
- A rocket launched from the ROCKET tab starts on its pad. The pads' published latitudes are geodetic, and the ascent read them as geocentric, so straight down from the stack was 28.66° at Kennedy for a pad at 28.5°: 18 km north. `rocket.js` now takes the geocentric latitude (`geocentricLatDeg`) for the ascent's plane and the launch azimuth, so an orbit still has the inclination asked for. A due-east launch from Kennedy now reaches 28.44°, so Falcon 9's 28.5° job is reachable: it was taken as below the pad's latitude, and its ascent flew with none of the Earth's turn (this pull request).
- Every craft is drawn where it is against its planet. The planets were turned into the ecliptic by astronomy-engine's obliquity (84381.406″, IAU 2006), and the craft and the small bodies by 84381.448″, the J2000 one SPICE's ECLIPJ2000 uses and the frames doc names: 0.042″ apart, which put a craft 22 km from the Earth it orbits (116 km at Jupiter). `ephemeris.js` now turns by 84381.448″ itself, and `craftPaths.ts` by the same function ([frames and time](docs/physics/frames-and-time.md#ecliptic-j2000), this pull request).
- "Artemis II · our own plan" is the plan the simulator designs today. The plan and its fixture (`artemis2_design.json`, which `artemis2.validate.mjs` flies) were last made on 13 November, and the kernel's move to TT time and later changes to the physics moved the design by 0.12 s at ignition, up to 12 mm/s in the trial burns and about 2 km at entry interface without a test noticing, because nothing ran the design. Both are made again, and `npm test` now runs `artemis2.design.mjs --check`, which fails if either is not what the design gives (this pull request).
- A craft's UTC clock, which the mission panel reads from its kernel time in TT, shows 00:00:00 for the whole of a leap second, its first instant included. At exactly 23:59:60.000 `utcMsAtTt` went a second back, to 23:59:59.000 (2016-12-31T23:59:59.000Z for the 2016 leap second), while 23:59:60.001 on already gave 00:00:00. Only that first instant of each of the 27 leap seconds since 1972 changes (this pull request).
- The 3D scene frees what it made when it goes, as it does twice in one page in development (React's double mount) and on a hot reload: its bodies' meshes, materials and maps, orbit lines, rings and stars, the maps its loader holds, the sky layer's marks in the overlay and its WebGL context, which it now gives up at once instead of whenever the canvas is collected (a page holds about 16). Data still on its way when it goes (the rings, the stars) is no longer added to it, and a click on a guide's tag no longer reaches it (this pull request).
- The irregular moons' points keep their size on screen when the adaptive render scale steps down. Their size in canvas pixels was set once, when the scene started, so at DPR 2 a step to a ratio of 1 drew them 7 CSS pixels across instead of 4, twice the size of their 2× view, while the stars, small bodies and satellites kept theirs; the scene now sets all four point layers' sizes in one place at every step (this pull request).
- Following a craft, ↑ and ↓ leave it for the body before or after in the rail even where that is the body already in view. With the Sun in view, as after a launch from the URL, ↑ did nothing and the camera stayed on the craft, while from a satellite, a small body or a spacecraft the same key flew to the Sun. `App.tsx` now holds what the camera is on (a craft, a small body, a satellite, a debris cloud or a spacecraft) as one pick, cleared in one call, where eight places cleared five values by hand (this pull request).
- `npm run fetch:moons` reaches its fit again: after writing `moons.data.js` it imported `./moons.js` beside itself, which has been in `packages/physics/src/` since the data scripts moved to `pipelines/` (this pull request).
- `python/requirements.txt` lists Pillow, which six of the texture and chart scripts import: an environment set up from it could not run `npm run build:textures` (this pull request).
- `tools/rocketpy/fly.py`, `pipelines/satellites.horizons.mjs` and `pipelines/spacecraft.fetch.mjs` read and write their fixtures in `packages/physics/src/fixtures/` again. They still named `src/physics/fixtures/`, gone since the physics became a package, so none of them could refresh its fixture (this pull request).
- `c/de_cheb.c` refuses an `N_<id>` coefficient count outside 2 to 32. A larger one wrote past its 32-slot derivative buffers: `N_301=40` stopped it with "stack smashing detected" (this pull request).
- The GO board's Trajectory row and the craft's Model row judge a missed waypoint the same way: more than 50 km or 2 % of the planned periapsis off, whichever is more, and not at a landing, whose approach ends on the ground. The GO board used a flat 50 km over every arrival, landings included, so a Jupiter flyby 60 km off a 500,000 km periapsis, fine in the Model row, lit a miss on the board. `journeyFlight.js arrivalMissed` is now the one rule, and the board's "aim the last burn node" option goes to the leg of the worst waypoint it calls missed (this pull request).
- The landing tag's equation reads Δv_descent = √(μ/rₚ) again, and the staging tag's has its thin space back: their TeX was written with single backslashes, which JavaScript drops or turns into a tab. `tex.test.mjs` now fails on a backslash lost that way (this pull request).
- A capture into an orbit the next leg leaves from (a planet's orbit before one of its moons) comes where and when the plan has it. The flight aimed at the planet's B-plane point and trimmed the periapsis radius alone, so at Jupiter the craft reached its orbit up to a third of a turn from the plan's place and out of its plane, and the departure cost up to 1.9 times the plan's. Two aims at the planned periapsis, with the planet's pull, and a capture burn yawed into the plan's plane now bring it within 11 km and 0.2°. The departure is then within 4 % of its price: 1.63 km/s for 1.57 from Jupiter orbit 344,000 km up, where it cost 2.19 ([journey](docs/physics/journey.md#from-a-planets-orbit-to-its-moon), this pull request).
- A leg from a planet's orbit to its moon leaves from where the craft is on its orbit, not a free point the flight waited up to a turn for. The plan follows the capture through the stay in the planet's zonal field, the leg's porkchop tries a departure every sixth of a turn, and the flight phases the craft to the plan's place over the stay. GO's stop in Jupiter orbit before an Io flyby needed 5.15 km/s of corrections and missed Io by 17,441 km; it now needs 1.02 km/s and reaches Io. It does not fly GO yet: the capture at Jupiter comes hours early and out of the planned plane, and on the short leg to Io the way in falls on to Io's surface ([journey](docs/physics/journey.md#from-a-planets-orbit-to-its-moon), this pull request).
- The kernel's craft no longer falls into a planet on the way to one of its moons because its aims found no burn. Each aim at the moon flies the planet's pull, and a planet takes any straight course within its capture radius, wider than several moons' orbits: Io and Europa at Jupiter, Mimas to Rhea at Saturn, Miranda at Uranus. So when the trial runs fell into it, the aim found no burn, or kept none and came no nearer, every aim after it failed, and the GO board said the craft had drifted in. Such an aim now aims at the planet's B-plane point for the planned way in (inside its sphere, from an arc about it). In sweeps from the pad to every planet's major moons (1,246 flights), the 53 that hit Jupiter or Saturn this way hit nothing now, and flights whose aims worked fly as before ([journey](docs/physics/journey.md#leaving-a-moon-by-where-it-is), this pull request).
- A journey that ends in a flyby of a planet's moon, where the planned way on falls into the planet, is flown on to the planet and reads NO GO. It was flown only an hour past the moon and read GO: Earth to an Io flyby a day late (there 13 Apr 2031) passes Io and hits Jupiter 2.93 h later, and the porkchop's Europa flyby from 1 Jan 2027 falls in the same way, as do flybys of Mimas, Enceladus, Tethys and Rhea that fall into Saturn. Of the GO board's options for it, leaving Earth on 27 Dec 2028 flies GO. A stop in Jupiter orbit first does not yet: the leg from a planet's orbit to its moon isn't timed to where the craft is on its orbit ([journey](docs/physics/journey.md#what-to-change), this pull request).
- A flyby of a planet's moon reached via the planet (Io, Europa) is worked out from the excess velocity about the moon, not the planet's, and its gain is a change about the planet, not heliocentric. Earth to an Io flyby (leaving 30 Nov 2027, there 12 Apr 2031, 400 km up) meets Io at 8.64 km/s, not the 5.81 km/s about Jupiter the record took: it turns 4.0°, not 8.5°, and GO's Flybys row says "Io +0.60 km/s about Jupiter free", not "+0.86 km/s heliocentric". The ledger's credit, the leg's Assist row and its options, a powered flyby's burn, a resonant return's clock angle and the leg after a moon's flyby all use the same excess. The flight already aimed by the excess about the moon, so a moon's flyby at the end of a journey flies as before; one joined to another leg now takes its periapsis from the same excesses the flight aims by ([journey](docs/physics/journey.md#a-moons-flyby-the-excess-about-the-moon), this pull request).
- A flyby of a planet's moon on a leg near 180 degrees round the Sun is aimed at the moon again, not at its planet. Earth to an Io flyby on the plotting table's dates for Io (leaving 30 Nov 2027, there 12 Apr 2031) took a deep-space burn, and that branch of the planner dropped the excess velocity about Io: the kernel aimed at Jupiter with Io's periapsis offset, 69,309 km from Jupiter's centre and so inside it, and the GO board read "The kernel's craft hits Jupiter". It now passes Io 0.2 km off the planned periapsis. The bi-elliptic leg and a craft's own leg to a moon had the same gap ([journey](docs/physics/journey.md#validation-journeytestmjs), this pull request).
- A spacecraft beyond Earth picked from FIND with the spacecraft layer off is flown to, not dropped: the flight waits for the craft's month of data, where before its first frame found no place and handed the camera back. The camera now arrives on a sunlit craft's Sun side, so the probes' models show their arrays lit, and a craft held about the Sun has one "From the Sun" row on its plate, not two ([spacecraft](docs/frontend/spacecraft.md#drawing), this pull request).
- The magnetic fields and auroras load again after a failed load, such as a redeploy under an open tab, instead of staying off until a reload. CelesTrak's live refresh no longer uses up its two-hour allowance when the request never reaches CelesTrak, such as offline. The HDR pipeline frees its quad and materials when the scene goes; an orbit lying exactly in the ecliptic no longer gives a small body NaN elements; `propagate6dof` refuses a zero step instead of hanging; `c/moon_cheb.c` gives up after twelve refits instead of doubling until memory runs out; and the phone layout's media queries no longer resubscribe on every render (this pull request).
- On a phone, the sheet at full no longer drops to half when the view changes without the user choosing in it (a followed craft ending, a flight finishing), and on an iPhone with the keyboard up its foot stays above the keyboard: it is sized to the visual viewport's offset as well as its height, and refits as Safari scrolls it (this pull request).
- On a phone, a press on the sheet that slipped off it before becoming a drag no longer leaves the sheet stuck (it could no longer be dragged, nor follow the keyboard or a rotation, until a reload). Back no longer gains a step that does nothing after the plotting table opens, or after the window leaves the phone layout with the sheet raised; the sheet starts at peek when the phone layout comes back. The peek's source tags follow their rows' detail as well as their values (this pull request).
- A kernel Worker that hangs while working out an aim no longer freezes every craft for good: after 60 s with an aim in its queue (15 s otherwise) the kernel moves to the main thread, and the hung aim answers null so the craft asks again. An aim that throws on the main thread, or waits on a client that has gone, now answers null too. The journey planner asks for the named asteroids and comets again after a failed load, instead of going without them until a reload, and a leg whose launch window search fails now says so in the console (this pull request).
- Switching the irregular moons off, or flying away from their planet, no longer leaves their names on the screen: the names were hidden only while the moons' points were drawn (this pull request).
- Choosing a planet in the rail below an open moon grid no longer makes its row jump from under the pointer (by up to 362 px, leaving a switch there for the next click), on a desktop or a phone ([camera](docs/frontend/camera.md#the-rail-holds-still), this pull request).
- A gravity field asked for past degree 85 no longer comes out wrong. At
  degree 100 it was off by up to 0.07 % (Venus, 300 km up); now it is
  within 7×10⁻¹⁵ of an independent oracle, over the Moon's pole too.
  Mercury's and Venus's fields now go to degree 100, as the Moon's does,
  and each call is 6 to 10 % faster (#140).
- A craft's orbit line and flown trail run up to and through it from any
  distance. Followed from under a kilometre they used to stop a kilometre
  short, and from 10 km the orbit line passed about 500 m beside the craft
  (#96).
- Satellite passes over a place: the satellite plate lists the next
  three days' passes over a latitude, longitude and height (kept in the
  browser; **Locate** asks the browser), each with its rise, peak and set,
  their times, directions and ranges, and whether it can be seen: sunlit
  with the Sun 6° below the horizon. The ground under the satellite can
  be drawn on the Earth, its next pass brighter. The rail's **Passes** key
  shows the ISS's. Checked against Heavens-Above's predictions for the
  same element set: 90 passes over Greenwich and Sydney, within a second
  and their whole degree, each marked visible or not as they mark it
  (this pull request).
- A followed Earth satellite's orbit line runs through it from any
  distance. From closer than a tenth of its distance from the Earth (680
  km for the ISS) the line about it is drawn from SGP4 every frame; before,
  the ISS's line passed 0.5 to 1.4 km beside it (this pull request).
- Artemis II at a day a second reads true: switched there straight from
  real time before the injection, its distance from the flown path no
  longer jumps to tens of thousands of km while the kernel catches up, and
  past separation the capsule waits at the entry interface for the kernel
  instead of being drawn flying off to 100 million km, then lies at its
  splashdown site (this pull request).
- A craft in low orbit at high time warp no longer stalls the frame on an
  integrated GPU: the drawn craft's carry is 2.3–2.7× cheaper (this pull
  request).
- The ground stays drawn near a body: the camera can't go under it, and
  the horizon has no gaps (#66).
- Moons without an IAU model have their axes again, and the scene no
  longer throws every frame (#60).
- A splashdown reads DOWN, not LOST (#45). The focused body's orbit line
  is smooth up close (#40, #46).
- Craft are drawn correctly through big burns and close passes (#25).

### Earlier, 12–13 November 2026
- The verified orbital core and porkchop planner (#2), the n-body kernel
  in a Web Worker (#3, #4), Encke's method (#12, #14), DE442 reference
  data (#6, #8), Earth's and the Moon's J2 (#20), and the true-scale front
  end with real surfaces, rings, stars and atmosphere (#10, #11, #13,
  #15–#18). The physics documentation (#9).
