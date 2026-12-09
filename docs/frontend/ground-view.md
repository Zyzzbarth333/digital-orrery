# The ground view (design)

**Status:** Approved by Isaac (3 Dec 2026); the plan follows. Slices 0 to 4 are built: the camera stands on the Earth as [camera.md](camera.md#on-the-ground) describes, the sky it sees is refracted, dimmed and lit as [the air](#the-air) describes, and the band, readouts and "What's up tonight" are as [the interface](#the-interface-srcapp) describes.
**Builds on:** the interactive sky ([interactive-sky.md](interactive-sky.md), whose section 3 names this step), the camera near the ground ([camera.md](camera.md#close-to-the-ground)), and ADR-0002, whose terrain later gives this view its ground ([ADR-0002](../adr/0002-streamed-terrain-and-assembly-bay.md)).

## Intent

Stand at a place on the Earth and see the sky as it is there and then, the way a planetarium app shows it. Stellarium and Night Sky are the reference for what an observer expects to find and do. Their look is not: the view keeps the orrery's 1970s flight-hardware design ([DESIGN.md](../../DESIGN.md)) and its own physics underneath, so the sky from the ground and the system from orbit are one model.

The view serves two people:
- **The visitor, often on a phone:** "what's that bright one?", what's up tonight, and when the ISS goes over.
- **The engineer:** altitude and azimuth with their sources, the refraction and extinction models named, and rise and set times that can be checked.

## Goals (the first version)

1. **Stand on the Earth** at your location, with the browser's permission (as the satellite plate's passes already ask), or at a typed or picked place. The eye is 1.7 m above the WGS-84 ellipsoid until terrain gives a ground.
2. **Look around by dragging,** with a mouse or a finger: azimuth and altitude, and the field of view as the zoom.
3. **The sky as it is there and then:**
   - the stars, constellation lines and names (the interactive sky);
   - the planets, the Sun and the Moon with its phase;
   - satellites crossing, from the pass code that already exists;
   - all at their topocentric directions at the app's clock time, so time warp turns the sky.
4. **The horizon:**
   - a mask at the eye's height on the ellipsoid, with the horizon's dip;
   - the cardinal points;
   - an altitude–azimuth grid, as a switch.
5. **Night first:**
   - dark when the Sun is below −18°;
   - a twilight gradient by the Sun's altitude (civil, nautical, astronomical), with the stars fading as the sky brightens;
   - with the Sun up, a flat pale sky in which only the Sun, the Moon and the brightest planets show.
6. **The air:**
   - refraction (Saemundsson [1]) lifts every drawn direction and the numbers alike;
   - extinction by airmass (Kasten and Young [2]) dims what is low;
   - the stars' twinkle (`scintillation.js`) carries over.
7. **Readouts:** choosing an object gives its apparent and true altitude, azimuth, airmass, and rise, transit and set times, in the plates the app already uses.
8. **What's up tonight:** a list of what can be seen from here through the night:
   - the planets, the Moon, bright stars and the ISS's passes;
   - each with its times and highest altitude;
   - choosing one turns the view to it.
9. **Getting there and back:**
   - "Stand here" on the Earth's plate and on a place picked in the chart view;
   - a URL form, `?ground=lat,lon`, so a view can be shared;
   - Esc returns to the orbit view.
10. **Phones:** the sky full screen under the app's band, and the list and readouts in the sheet.

## Non-goals (later slices)

- **Pointing the phone at the sky** (device orientation and compass). This is the next slice.
- **A full daylight sky** (sky scattering from the ground).
- **A horizon from terrain.** It comes with ADR-0002's phase 1, which replaces the mask with ground.
- **Other bodies.** The Moon's landing sites come first: no air, and the Earth in their sky.
- **Further features:**
  - light pollution;
  - deep-sky objects (the interactive sky's own later steps);
  - telescope control;
  - photographic landscapes;
  - a camera passthrough.

## Anti-goals (a failure even if it works)

- Looking like Stellarium or Night Sky: their layouts, landscapes, icons or styles.
- A second drawing of the planets, Moon or Sun that can disagree with the orbit view.
- Numbers the picture contradicts, such as refraction in a readout but not in what is drawn.
- Asking for the location before the visitor asks for it, or sending it anywhere. It stays on this device, and goes into a URL only when the visitor shares one.
- A phone frame time worse than today's Earth close-up by more than the gate allows.

## Constraints

- **Frames:**
  - the observer's place is geodetic on WGS-84 (the pads' fix, #243);
  - it turns with the Earth by its rotation model and the Earth orientation data (`earthRotation.js`);
  - the sky and the bodies share one ecliptic (#242).
- **Precision:** positions are in 64-bit numbers about a floating origin at the camera ([scene](scene.md#floating-origin)). ADR-0002 asks for the depth in metres before any ground view ships, so it is this view's first slice.
- **The atmosphere shell** takes the ellipsoid as the ground, and seen from inside it at ground level it is opaque fog (ADR-0002's spike). The ground view hides it and draws its own twilight dome.
- **Cost:** the view must hold the phone frame gate.
- **Dependencies:** none new. astronomy-engine, already a dependency, is the cross-check for the numbers.

## Approaches

Three ways of building it were weighed on 3 Dec 2026:
- **A. A camera mode in the existing scene.** It draws what the orbit view draws, from an observer's eye, and terrain later drops into the same scene. Risk: the whole scene's cost on phones.
- **B. A separate planetarium view,** like the chart view, computing topocentric directions itself. It gets clean maths and a cheap phone view, but it is a second drawing of everything, and it makes terrain hard.
- **C. The scene's sky in a fixed planetarium projection,** with a drawn horizon and no Earth. It is simpler than A, but it gives up the terrain and still needs most of A's camera.

**Chosen: A, B and C combined, each for its part.**
- **A draws the view:** the camera mode in the scene.
- **B's maths become a physics module,** `observer.js`. It gives the numbers, drives refraction in the drawing so picture and numbers agree, and fills "What's up tonight".
- **C's horizon mask is the ground** until ADR-0002's terrain replaces it.

## Decided after review (3 Dec 2026)

A builder's read of the first draft asked eight questions.

**Isaac's decisions:**
- **Times.** They are shown in the device's own time zone, with UTC beside them. There is no time-zone map: the usual one is ODbL, a share-alike licence like the one turned down for constellation lines. A shared view of another place therefore shows the viewer's own zone and UTC.
- **The place is kept on this device,** in the browser's storage, as the satellite plate keeps its place, and shared with it. A `?ground=` link from someone else shows their place for that visit without overwriting the saved one.

**Calls made for the plan (Isaac to check):**
- **What ground mode draws:**
  - the sky layer, the Sun, the Moon, the planets and satellites;
  - not the orbit lines, guides, fields, belts, small bodies, trails or the Earth's own mesh, clouds and night lights.

  The horizon mask is the ground. Everything drawn takes refraction, so nothing drawn contradicts the numbers.
- **"Apparent" means the geometric direction plus refraction,** which matches what the orbit view draws. Light-time and aberration are left out: under 30″ for the planets and 20.5″ for the stars, about a pixel at a 10° field. The readouts say "geometric + refraction", and the astronomy-engine check is run with aberration off.
- **Satellite passes take refraction everywhere,** so the drawn ISS rises at the listed time. The satellite plate's rise and set times move by a few seconds, and golden's pass lines are re-recorded in a reviewed diff.
- **Choosing in ground mode** (a body, star, satellite, spacecraft, craft, small body or landing site) turns the view to it and opens its plate, from the rail, FIND or a sky marker alike, and says so if it is below the horizon. The ground is left by Esc, a "Fly there" button, HOME, or choosing the Earth (under the feet), as [camera.md](camera.md#on-the-ground) has it.
- **Getting there is a flight,** as every move in the app is: down to about 1 km over the place, then a fade into the ground view. Leaving is the reverse. This keeps clear of the shell's fog near the ground.
- **The depth in metres comes first** (ADR-0002's decision 7, measured in its spike), as slice 0. It doesn't wait for ADR-0001's hosting decision.

## The design

### `packages/physics/src/observer.js`

The observer's numbers, testable on their own:
- **The site:** geodetic latitude, longitude and height to an Earth-fixed position and its east–north–up frame, through the Earth's rotation at the time. `passes.js` already does this for satellites (`siteOf`, `lookAngles`), and the two should share one implementation.
- **Topocentric direction:** from a body's position (the kernel's ICRF state, minus the site), its azimuth and true altitude, then its apparent altitude by refraction.
- **Refraction:** Saemundsson's formula [1], for the standard air of 1010 hPa and 10 °C by default, and its inverse for drawing.
- **Airmass and extinction:** Kasten and Young [2]. The default coefficient is a stated value in magnitudes per airmass, in the V band.
- **Rise, transit and set:**
  - refraction at the horizon (−34′), with the Sun's and Moon's semi-diameters;
  - the Moon's parallax from its true topocentric distance;
  - the highest altitude.
- **Tonight:** for a site and a night (astronomical dusk to dawn), what rises above a set altitude, with its times.

### The camera mode (`src/scene`)

- **The camera:** at the site on the Earth's body-fixed frame, so it moves with the Earth, 1.7 m along the local up.
  - It is aimed by azimuth and altitude in the local east–north–up frame.
  - The field of view runs from 10° to 100°.
- **Controls:**
  - dragging turns the azimuth and altitude, the altitude held between −5° and 90°;
  - the wheel and a pinch change the field of view;
  - the arrow keys turn it.
- **In ground mode:**
  - the atmosphere shell is off;
  - the horizon mask is drawn;
  - the twilight dome lights the sky (built as light added over it, which for the stars is the same as behind them: [the air](#the-air));
  - the stars' and bodies' drawn directions are lifted by the observer module's refraction, a uniform for the sky layer's shader and a nudge toward the zenith for each body.
- **The sky's brightness:** set from the Sun's altitude, it fades the stars through the visibility the sky layer already takes.
- **Labels:** the cardinal points on the horizon, and the objects as they are labelled today.

### The air

Slice 3, as built: `src/scene/air.ts`, the dome and the sky's dimming in `groundView.ts`.

- **Refraction in the picture:** each drawn direction is turned toward the zenith by `observer.js` `refractionDeg` of its true altitude, its azimuth kept, so the picture shows the readouts' apparent altitude. The lift is 0.48° at the true horizon, 0.09° at 10° up and none at the zenith.
  - The stars, the Milky Way and the constellation lines are lifted in their shaders. `air.ts` `AIR_GLSL` holds the same expressions as `observer.js`, and `air.test.mjs` checks that they agree. The points and lines are lifted, and the Milky Way shows the true direction under each drawn one. That code is compiled in only on the ground: `setAir` adds the define `GROUND_AIR`, so in orbit these shaders are the same text as before the ground view. Behind a uniform switch alone, the Intel GPU here drew the orbit view's faint stars differently (7 % of a Jupiter view's pixels), and one way of writing the lines' switch drew no lines.
  - The Sun, the Moon, the planets and the barycentres are lifted on the CPU (`airLift`) before they are drawn and labelled. So are the picked star's ring and tag and the constellations' names. A pick lowers the pointer's ray to the true sky first.
  - The light stays where it truly is. The bodies are lit by the Sun's true place, and the Moon takes the Earth's shadow where its lift puts it.
  - The satellites' points are lifted in their shader, and the satellites' and spacecraft's markers on the CPU. The markers, which are what is clicked, are hidden under the mask's edge, not behind the Earth. The satellites' orbit lines and the spacecraft's paths are not drawn on the ground, as no orbit line is; they come back on leaving it.
- **Extinction:** `observer.js` `extinctionMag` is k times the Kasten–Young airmass [2] at the apparent altitude, with k = 0.2 mag per airmass in V [4]. That is 0.2 mag at the zenith, 1.1 mag at 10° up and 7.6 mag at the horizon.
  - Each star's magnitude takes it in the point shader, and the Milky Way is dimmed by the same factor, so faint stars thin out toward the horizon.
  - The bodies' discs are not dimmed; extinction only decides which planets show by day.
  - The 0.2 is Green's typical visual value, after Schaefer: an average night on a mountain, or a good night at a dry sea-level site. A humid site runs 0.25 to 0.4 [4], so on an average night Brisbane's low stars are drawn a little bright.
- **The twilight dome:** a sphere about the eye, coloured by the Sun's true altitude in DESIGN.md's colours, mixed linearly between the stages:

  | Sun's altitude | Colour |
  |---|---|
  | −18° and below | `black` `#000000` |
  | −12° | the chart tints' indigo `#24204a` |
  | −6° | their blue `#2c4a7c` |
  | 0° and all day | the sky's names' blue-grey `#8fa9bf` |

  - Low in the sky toward the Sun's azimuth, it shows the stage 6° further on, fading out over the first 15° or so of altitude.
  - Its light is added over the sky after the opaque pass and depth-tested against the mask. For the stars and the Milky Way, which are added light too, that is the same as lying behind them. By day it also gives a crescent Moon's dark side the sky's colour, where it would otherwise stand black.
  - It is not drawn while the Sun is below −24°, where it would add nothing.
- **The stars fade with the sky:** the sky's light dims the stars by 0 mag at −18°, 2 at −12°, 5 at −6° and 12 from sunset on, linear between. It acts through the visibility the stars, the Milky Way, the sky layer and the satellites already take. By day no star is left.
- **By day** (the Sun's true altitude 0° or more), only the Sun, the Moon and the planets brighter than magnitude −1 after extinction show (`DAY_MAG`, with astronomy-engine's `Illumination` magnitudes). The other planets' and the barycentres' markers and names are hidden; their discs, under a pixel, are still drawn.
- The stars' twinkle (`scintillation.js`) is unchanged.

The stages' colours, the fade and the day limit are a stylised model, not a model of the sky's brightness; the daylight sky is a later slice.

### The interface (`src/app`)

- **Entry:** "Stand here" buttons, and the place: your location, typed latitude and longitude, or a pick in the chart view.
- **The band:** the place, the time in the device's zone and in UTC, and the Sun's altitude and twilight stage.
- **Controls and readouts:**
  - the grid switch;
  - the "What's up tonight" plate;
  - the readouts on picking;
  - Esc back.
- **Phones:** the sky full screen; the list and readouts in the sheet.

Slice 4, as built:

- **The place** (`place.ts`) is kept in this browser's storage, under the satellite plate's key, and every plate that shows it reads one copy (`keptPlace`, `onPlace`), so a place set in one shows in the others. It is set three ways:
  - "Use my location" asks the browser only on that click (`requestPlace`), and keeps the fix to 4 decimal places (11 m). A refusal or an error leaves the kept place as it was and says why.
  - Typed latitude and longitude, checked by `validPlace`.
  - A click on the Earth in the chart view, then its "Stand here".

  A `?ground=` link stands at its own place for that visit and leaves the kept one alone. Standing there, the satellite plate's passes are still over the kept place, and the plate says so.
- **The band** (`ground-band.tsx`), across the top of the sky: the place, the date and time in the device's zone, UTC, and the Sun's true altitude with its twilight stage, to the minute. The zone is the browser's (`ground-time.ts` `fmtBoth`, by `Intl.DateTimeFormat`). It is hidden while the chart view is open.
- **The plate's two tabs:** on the ground the plate has "What's up" and the chosen object's data. Standing opens What's up; choosing anything opens its data.
- **What's up tonight** (`whats-up.tsx`):
  - The night is astronomical dusk to dawn (the Sun 18° down), or, where the Sun never sinks that far, the deepest of nautical, civil, or sunset to sunrise, and the plate says which. Where the Sun doesn't set, it says that instead.
  - The list holds the Moon, the planets, and stars brighter than magnitude 1.5 that stand above 10° at some time in the night (`observer.js` `tonight`), in the order of when each is highest. Each row gives the magnitude (astronomy-engine's `Illumination` for the Moon and planets), when it rises or "up at dusk", its highest altitude and when, and when it sets or "up at dawn", in the device's zone with UTC under it. Choosing a row turns the view to it and opens its readouts.
  - The ISS's visible passes from six hours before dusk to six after dawn, so the evening's and the morning's twilight passes too (`passes.js` `findPasses`), each with a Go that sets the clock a minute before it rises and turns the view, once, to where it comes up; the view does not follow it across. With the satellites off, a key switches them on. With no visible pass, it says how many it makes by day or in the Earth's shadow.
  - While the clock runs at 1 d/s or faster, the tab holds the night it shows and says so: the night moves on every second there, and working out its edges, the list and the passes again takes the main thread about a tenth of a second. A new place still gets its own night. `tonight` works out the Earth's turn once for each time it samples, for all the items together, and gives the same numbers as before, bit for bit.
- **The readouts:** a body chosen on the ground shows, under "From here" and "geometric + refraction":
  - the apparent and true altitude, the azimuth with its compass point, and the airmass (Kasten–Young; a dash below the horizon);
  - rise, transit and set in the place's local mean day, each in the device's zone with the date and UTC under it, and the UTC date too where it is another day ("Tue 10 Nov · Mon 9 Nov 14:50 UTC" in Brisbane). A day without one shows a dash; a body that never sets or never rises says "Always up" or "Never rises", and its transit's altitude says when it is below the horizon.

  A status line under FLY THERE says "Below the horizon" while the chosen one is under it, for a screen reader as well.

  The body's usual data follows. A star, satellite, spacecraft or craft shows its altitude, azimuth and airmass. Every readout and row is text, with its source.
- **Phones:** the sky full screen under the band, and the tabs and readouts in the sheet, whose peek gives the night's edges.

## Checks

- **The numbers:** `observer.test.mjs`:
  - apparent altitude and azimuth against astronomy-engine's `Horizon` with its normal refraction, for the planets, the Moon and bright stars, at several sites and times;
  - rise and set against astronomy-engine's `SearchRiseSet`;
  - refraction against Saemundsson's values [1];
  - airmass against Kasten and Young's table [2], and extinction as k times it.
- **Picture against numbers:** the drawn place of Jupiter and of the Moon in a ground view against the observer module's apparent direction, within a pixel at a 45° field.
  - `scripts/ground-check.mjs` does this in headless Chromium on this machine's GPU. It stands at Brisbane (−27.4698°, 153.0251°) on 10 Nov 2026, at 1920 × 1080 CSS px (150″ a pixel). Run it with `npm run build && node scripts/ground-check.mjs`, or with `--url` for a running dev server. If it says memory is short, set `ORRERY_BROWSER_MEMORY=4G`.
  - At the plan's 11:00 UTC, Jupiter is 50.5° below the horizon: placed, but under the mask and off the canvas. So the script also checks Jupiter risen at 16:00 UTC (14.7° up), and the Moon at 08:15 UTC (10.5° up; it sets at 09:13).
  - On 9 Dec 2026 all three were drawn 0.000 px from the numbers' pixel, where refraction moves them 12.6, 1.9 and 1.4 px. With the bodies' lift turned off, the check fails by those amounts.
  - A satellite's marker against `passes.js` `lookAt`: Tiangong low in its first visible pass that day, 15:35:40 UTC, 2.9° up and setting. (The ISS passes there only by day that day.) Its marker was 0.15 px from the numbers' pixel, where refraction moves it 5.3 px; the marker sits on whole pixels, so up to 0.71 px is rounding. With the marker's lift off it fails by 5.1 px.
  - In that check's screenshot, with the marker hidden, the point the shader drew was 0.01 px from the numbers' pixel. With the shader's lift off, it was drawn at the true-altitude pixel, 5.3 px lower. This was measured from the PNG by hand, not by the script.
- **The air in the shaders:** `src/scene/air.test.mjs` checks that the shaders' refraction and airmass are `observer.js`'s, that the CPU lift gives `apparentAltDeg`, that `setAir` adds `GROUND_AIR` only on the ground, and that the dome's colours and the stars' fade are as [the air](#the-air) gives them.
- **Golden:** every API number is unchanged, apart from the satellite passes' refraction, re-recorded in a reviewed diff; the new tests' lines are added.
- **The times and the place:**
  - `src/app/ground-time.test.mjs` checks the device's zone against UTC and the twilight stages. It also checks the night's edges, to a second, against a Sun whose altitude is a sine with known crossings: an astronomical night, one that only reaches nautical twilight, a Sun that never sets and one that never rises above −18°. The night the plate holds while the clock moves (`nightKeeper`) is checked against `nightOf` worked out afresh, with the clock stepped back a day, back to before a dawn, and with dawns coming earlier each day.
  - `src/app/place.test.mjs` checks that a refusal, a browser that can't find you, or one without location leaves the kept place as it was, and that a fix is kept to 4 decimals.
  - The night's edge against astronomy-engine was checked once, by hand: Kennedy's astronomical dusk on 10 Nov 2026 (below).
- **What's up, in the browser:** at Brisbane on 10 Nov 2026 the list names Jupiter and leaves out the Moon, which sets at 09:13 UTC, before dusk at 09:38. The ISS passes there only by day or in shadow that night (four passes), and the plate says so.
- **Screenshots:** two gate views, recorded on 9 Dec 2026 at 1440 × 900 with the clock held, not kept in the repo:
  - Brisbane at 21:00 there on 10 Nov 2026: `?ground=-27.4698,153.0251&t=2026-11-10T11:00Z`.
  - Kennedy at astronomical dusk on 10 Nov 2026 by `observer.js`: `?ground=28.6084,-80.6043&t=2026-11-10T23:52:08Z`. astronomy-engine gives 23:52:07, and the band reads the Sun at −18.0°.
- **Phones:** `npm run bench:frames` at 390 × 844 and DPR 2 for a ground view, within ADR-0002's 2 ms of today's Earth close-up. Its scenario is `ground`: Brisbane at 11:00 UTC on 10 Nov 2026 (21:00 there), the instant of the Brisbane gate view, with What's up open.
- **Access:** the view can be turned from the keyboard, and every readout is text.

## Slices

0. The depth in metres, app-wide (ADR-0002's decision 7).
1. `observer.js` and its tests, and refraction in `passes.js`.
2. The ground camera, the horizon mask, dragging and the URL.
3. Refraction and extinction in the drawing, and the twilight dome.
4. The readouts, "What's up tonight", and the phone layout.

Later:
- pointing the phone;
- the daylight sky;
- the Moon's landing sites;
- the terrain horizon (with ADR-0002 phase 1).

## Left to the builder

- The twilight dome's colours, from DESIGN.md's tokens. Slice 3: black, indigo `#24204a`, blue `#2c4a7c` and blue-grey `#8fa9bf` at −18°, −12°, −6° and 0° ([the air](#the-air)).
- The default extinction coefficient and its source. Slice 3: 0.2 mag per airmass in V [4].
- The list's altitude and brightness limits. Slice 4: 10° up at some time in the night, and stars brighter than magnitude 1.5; the Moon and every planet are listed whatever their brightness.
- The grid's look. Slice 2: thin label-dim lines, circles every 10° up to 80° and meridians every 15° from the horizon's edge to the 80° circle, off by default.
- The label tiers.
- How the atmosphere shell is switched off. Slice 2: hidden with the Earth's mesh at the fade's black, and its view table not drawn while hidden.
- File and function names beyond those above.

## References

[1] T. Saemundsson, "Atmospheric refraction," *Sky and Telescope*, vol. 72, no. 1, p. 70, Jul. 1986. Not opened. Its formula, R = 1.02′ / tan(h + 10.3°/(h + 5.11°)) for a true altitude h, was checked on 8 Dec 2026 in A. Jenkins, "The Sun's position in the sky," *European Journal of Physics*, vol. 34, no. 3, pp. 633–652, 2013, eq. (19), doi: 10.1088/0143-0807/34/3/633 (arXiv:1208.1043), and it is `refractionDeg`'s ([frames and time](../physics/frames-and-time.md#the-observer)). It is also given in J. Meeus, *Astronomical Algorithms*, 2nd ed., Willmann-Bell, 1998, ch. 16 (not opened).

[2] F. Kasten and A. T. Young, "Revised optical air mass tables and approximation formula," *Applied Optics*, vol. 28, no. 22, p. 4735, 1989, doi: 10.1364/AO.28.004735. Title, authors, volume, issue and first page checked on Crossref, 3 Dec 2026.

[3] D. Cross, "astronomy-engine," the `Horizon` and `SearchRiseSet` functions, version 2.1.19. [Online]. Available: https://github.com/cosinekitty/astronomy. Opened 9 Dec 2026.

[4] D. W. E. Green, "Magnitude corrections for atmospheric extinction," *International Comet Quarterly*, vol. 14, pp. 55–59, Jul. 1992. [Online]. Available: http://www.icq.eps.harvard.edu/ICQExtinct.html. Opened 9 Dec 2026, over HTTP (the HTTPS address fails). It gives roughly 0.2 mag per airmass at visual wavelengths, after B. E. Schaefer (1985, not opened), and 0.25 to 0.4 for a humid site.
