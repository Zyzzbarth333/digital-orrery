// src/app/panels.tsx
//
// The instrument panels around the sky, each in a file of its own by job:
// the header band (time-band.tsx), the body rail (rail.tsx) and the data
// plate (body-plate.tsx). App.tsx, the satellite and spacecraft rails and
// scripts/plates-worst.tsx import their names from here, as before the
// split.

export { RATES, TimeBand, TimeControls, craftById } from './time-band';
export { BodyRail, RailGroup, SwitchRow, onNote } from './rail';
export { Plate } from './body-plate';
