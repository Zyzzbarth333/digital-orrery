// src/app/ground-band.tsx
//
// The ground view's band, across the top of the sky (docs/frontend/ground-view.md):
// the place, the time in this device's zone and in UTC (ground-time.ts),
// and the Sun's true altitude with the stage of twilight it gives. It is
// text over the canvas, not drawn into it, and takes no presses, so the
// sky under it still turns.

import { useClockValue, type SimClock } from './clock';
import { fmtBoth, localDay, twilightStage } from './ground-time';
import { placeLabel, type Place } from './place';
import { sunAltAt } from './whats-up';
import type { siteOf } from '@digital-orrery/physics/site.js';

export function GroundBand({ clock, place, site }: { clock: SimClock; place: Place; site: ReturnType<typeof siteOf> }) {
  // To the minute: the Sun moves a quarter of a degree in one.
  const now = useClockValue(clock, (s) => Math.floor(s.timeMs / 60e3)) * 60e3;
  const t = fmtBoth(now), sun = sunAltAt(site)(now);
  return (
    <section className="ground-band" aria-label="Where and when">
      <dl>
        <div><dt className="engraved">Place</dt><dd>{placeLabel(place)}</dd></div>
        <div><dt className="engraved">{localDay(now)}</dt><dd>{t.local} <span className="unit">{t.zone}</span></dd></div>
        <div><dt className="engraved">UTC</dt><dd>{t.utc}</dd></div>
        <div><dt className="engraved">Sun</dt><dd>{sun < 0 ? `−${(-sun).toFixed(1)}` : sun.toFixed(1)}° <span className="stage">{twilightStage(sun)}</span></dd></div>
      </dl>
    </section>
  );
}
