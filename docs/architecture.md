# How it fits together

The app is three layers. The **data** is ephemeris tables, catalogues and
maps, built offline from JPL, NAIF, NASA and USGS sources and shipped in
`public/`. The **physics** is plain JavaScript in the
`@digital-orrery/physics` workspace (`packages/physics/`), with no three.js
in it, so every module also runs in Node and in its tests. The **front
end** is React for the console and three.js for the sky.

**The physics reads its data through a loader it is handed**
(`packages/physics/src/dataLoad.js`). A loader answers a path under the
data root: `fetchLoader` (`fetchData.js`) fetches it under the site's base
URL in the browser, and `fsLoader` (`nodeData.js`) reads it from `public/`
under Node. Either one says to run `npm run data` when a file is missing.
The browser's entry points are `deLoad.js` and `moonLoad.js`, and Node's
are `deNode.js` and `moonNode.js`; all four are one line around the same
code. The app imports the physics by name
(`@digital-orrery/physics/ephemeris.js`); its browser side, which the
package leaves out because it needs a bundler (`import.meta.env`, `new
Worker`), is in `src/browser/`.

![The parts of the app and the calls between them](diagrams/architecture.svg)

Each box is a module, and each arrow a call or import in the code at
the commit the diagram was drawn from. The
[explorable page](diagrams/architecture.html), opened in a browser from a
clone, links every box to its source lines. The legend gives each colour's folder.

**Each frame:**
1. **The clock:** `OrreryScene`'s animation frame ticks `SimClock`
   (`clock.ts`), which gives the sim time.
2. **The craft:** the scene calls `Mission.frame` through `onFrame`.
   Mission moves each craft's clock on and hands the crafts to
   `KernelClient`, which posts one step to the kernel worker. While a step
   is out it sends no other.
3. **The worker:** `kernel.worker.js` passes the step to `kernelHost.js`,
   which steps each craft under every force to that time
   ([the n-body kernel](physics/nbody-kernel.md)). The reply comes back a
   frame or more later and updates each craft.
4. **The bodies:** the scene asks the ephemeris for every body's position
   at that time, and draws them about a camera kept at the render origin
   ([the 3D scene](frontend/scene.md)). Each craft is drawn at its last
   exact state, carried forward to the clock.
5. **The plates:** at most ten times a second the clock tells React. Each
   plate then asks the ephemeris for its own body at the clock's time.

![One frame, from the clock tick to the plates](diagrams/frame.svg)

([explorable page](diagrams/frame.html))

**Off the main thread:**
- **The kernel worker** steps the spacecraft.
- **The journey worker** flies a plan from the planner to check it, with
  its own copy of `kernelHost.js`.
- **The satellites worker** runs SGP4 for every satellite in the catalogue.
- **The belt worker** bins 1.45 million faint asteroids for the haze.
- **The porkchop worker** fills the planner's grid of Lambert arcs.
- **The passes worker** finds a satellite's passes over a place.
- **The gravity field worker** works out a body's gravity anomaly map.
- **The decode worker** fetches and decodes the surface maps.

The page stays responsive while they run. If the kernel worker fails,
`KernelClient` runs `kernelHost.js` on the main thread instead.

**Redrawing the diagrams:** each page is built from its JSON beside it in
`docs/diagrams/` by the [Archify](https://github.com/tt-a1i/archify) skill:
`archify finalize architecture docs/diagrams/architecture.archify.json
docs/diagrams/architecture.html --repo-root .` (and `sequence` for
`frame.archify.json`). The SVGs are the page's **Export → SVG (light)**.
Update the `revision` in each JSON to the commit you drew from. Use
Archify 3.2.0, which drew the current pages: 3.3 adds a code-analysis
button to any architecture page that links its sources.

**The folders:**

```
digital-orrery/
├── src/
│   ├── app/                 # React: the console, panels, planner, rocket, clock, styles
│   ├── scene/               # three.js: bodies, sky, orbits, small bodies, guides, camera
│   ├── browser/             # the physics in the browser: data through fetch, the kernel's
│   │                        #   Worker and its client, and their tests
│   └── types/               # types the scene and the app share (the clock, journey views)
├── packages/
│   └── physics/             # @digital-orrery/physics, an npm workspace (not published)
│       └── src/             # orbital core, n-body kernel, ephemerides, moons, orientation,
│           │                #   environment, rocket, journeys, constants, and their tests
│           └── fixtures/    # reference data the tests check against (CSPICE, Horizons, NASA)
├── pipelines/               # offline scripts that fetch and build the data in public/
│                            #   (*.fetch, *.build, *.export, *.horizons): npm run fetch:*, build:*;
│                            #   lib/net.mjs downloads and caches for them, checking each answer
├── validation/              # the flown-mission checks (Artemis I and II, Juno, DART, LRO,
│                            #   MESSENGER) and their libraries, run by npm test
├── public/                  # surface maps, star map, ephemeris and small-body tables,
│                            #   models: fetched by npm run data, pinned by manifest.json (not in git)
├── c/                       # CSPICE programs that write fixtures, the DE442, moon and
│                            #   asteroid tables, and the Earth orientation samples
├── python/                  # SPICE metakernel, kernels (downloaded, not in git), offline
│                            #   checks, and the texture build (python/textures)
├── tools/                   # outside oracles (OpenRocket, RocketPy)
├── docs/                    # the physics and the front end, with the maths, and validation
└── .github/                 # CI, issue and pull request templates
```

**Where to start reading:**

| To understand | Read |
| --- | --- |
| Frames and time scales | [Frames, units and time](physics/frames-and-time.md) |
| Where positions come from | [Ephemerides, barycentres and GM](physics/ephemerides-and-gm.md) |
| How a craft moves | [The n-body kernel](physics/nbody-kernel.md), [The space environment](physics/environment.md) |
| How a journey is planned | [Journeys](physics/journey.md), [Lambert's problem](physics/lambert.md) |
| How the sky is drawn | [The 3D scene](frontend/scene.md), [Lighting](frontend/lighting.md) |
| What a term means | [Glossary](glossary.md) |
