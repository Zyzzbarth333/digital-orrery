// packages/physics/src/sgp4.js
//
// The two parts of satellite.js (MIT, pinned at 7.2.0 in package.json) that
// satellites.js uses: the OMM reader and SGP4/SDP4 itself.
//
// Imported by the package's name, so it resolves from any checkout (a git
// worktree has no node_modules of its own; Node and Vite find the
// repository's by walking up). The package's index also exports a
// WebAssembly build whose top-level await the workers' bundle can't hold,
// and which the app has no use for: in Node (the tests) that costs nothing,
// and in the app's bundles vite.config.js's satelliteLite plugin serves this
// specifier as just the two files these come from (dist/io.js and
// dist/propagation/sgp4.js, as in 7.2.0: check them when the version
// changes).
//
// From 7.2.0 satellite.js's sgp4 keeps a deep-space orbit's resonance
// integrator (atime, xli, xni) on the record between calls, as Vallado's
// code does, so a call years from the epoch carries on from the last one
// rather than stepping from the epoch again (satellites.test.mjs checks
// both the bits and the cost). Before, this module wrapped sgp4 to do that.

export { json2satrec, sgp4 } from 'satellite.js';
