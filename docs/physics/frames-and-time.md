# Frames, units and time

Every physics module works in one frame and one set of units, and converts
only at the edges (rendering, the UI, external data).

## Units

| Quantity | Unit |
| --- | --- |
| length | km |
| velocity | km/s |
| acceleration | km/s² |
| time | s |
| gravitational parameter $\mu = GM$ | km³/s² |
| mass, thrust (burns only) | kg, N; converted with $1\ \text{m/s}^2 = 10^{-3}\ \text{km/s}^2$ |
| angles | rad |

## Inertial frame: J2000 equatorial (EQJ)

The kernel, the ephemeris adapter (`packages/physics/src/ephemeris.js`) and the SPICE
fixture all use the J2000 mean equator and equinox. That is SPICE's `J2000`
frame [1] and astronomy-engine's `EQJ` [2]; it is the ICRF to within about 0.02
arcseconds (a frame bias that matters only far below the accuracy here).

### Ecliptic J2000

The Lambert solver's "prograde" test looks at the sign of the $z$
component of $\mathbf r_1\times\mathbf r_2$, so it needs a frame whose $z$ axis
is near the orbit normals of the planets: the ecliptic. EQJ and ecliptic
J2000 differ by a rotation about $x$ through the J2000 mean obliquity
$\varepsilon = 84381.448'' = 23.4392911°$, the one SPICE's ECLIPJ2000 is built
with [1] (CSPICE's `pxform_c` from J2000 to ECLIPJ2000 gives 84381.448000'')
and the small bodies' and moons' ecliptic elements are taken in:

$$
\mathbf r_\text{ecl} =
\begin{pmatrix}1 & 0 & 0\\ 0 & \cos\varepsilon & \sin\varepsilon\\ 0 & -\sin\varepsilon & \cos\varepsilon\end{pmatrix}
\mathbf r_\text{EQJ}
$$

and the transpose goes back. `eqjToEcl` and `eclToEqj` in `ephemeris.js`
are this rotation, and `helioStateEcl`, the scene's bodies and its craft
(`craftPaths.ts`) all go through them. astronomy-engine's own
`Rotation_EQJ_ECL` takes 0.40909260059599012 rad, IAU 2006's 84381.406''
[2], which drew the planets 22 km (the Earth) to 116 km (Jupiter) from the
craft and the small bodies until 3 December 2026, so the orrery does not
use it. A craft's
heliocentric orbital elements are taken in the ecliptic, so their
inclinations are measured from it.

### Scene frame (rendering only)

three.js is $y$-up. The scene draws the **ecliptic** frame with ecliptic north
up, in units of 1000 km, relative to the camera (a floating origin):

$$
(x, y, z)_\text{render} = \frac{1}{1000\ \text{km}}\,(x, z, -y)_\text{ecliptic} - \text{camera}.
$$

Velocities use the same axis map without the scaling. Nothing in
`packages/physics/src/` uses scene coordinates; see [the 3D scene](../frontend/scene.md).

## Centre: the Sun for the app, the barycentre for the kernel

The app works **heliocentric**: every position it holds, draws or sends to
the kernel is relative to the Sun's centre.

The kernel integrates about the **solar system barycentre** (SSB), as the
DE ephemerides, GMAT and Orekit do. There the frame is inertial and no
indirect term is needed. The Sun is a moving body there, placed by DE442's
own Sun about the SSB; it wanders more than a solar radius from the SSB,
mostly with Jupiter and Saturn. `advance()` moves the state to the SSB at
the start and back at the end, so its interface stays heliocentric
([n-body kernel](nbody-kernel.md#about-the-solar-system-barycentre)).

Before 17 November 2026 the kernel integrated about the Sun, with an
indirect term for the Sun's acceleration toward the bodies. The two
describe the same motion; they differ only in where the Sun's acceleration
comes from: the kernel's own sum, or DE442.

## Time

| Where | Time scale |
| --- | --- |
| SPICE fixture (`c/orrery_spice_ref.c`) | ephemeris time (TDB seconds past J2000), via `str2et_c` from UTC strings |
| app clock | UTC (Unix milliseconds) |
| kernel | **TT** seconds from `KERNEL_EPOCH_MS` = 2000-01-01 12:00 UTC: `kernelSeconds(date)` and `kernelMs(t)` (`kernelHost.js`), `sys.secondsAt` and `sys.msAt` (`bodies.js`) |
| astronomy-engine | takes UTC dates; TT − UTC is set from the leap-second table (`timescale.js`: 32.184 s + TAI − UTC, 69.184 s since 2017), not the library's extrapolation (75.2 s for 2026) |
| DE442 table | TDB seconds past J2000, from UTC by `timescale.js`: TT − UTC from the leap seconds, then TDB − TT ≈ 0.001657 s sin g + 0.000014 s sin 2g |
| the Earth's turn (`earthRotation.js`) | **UT1** for sidereal time, UTC plus the day's UT1 − UTC from the Earth orientation table (`eop.js`, 2000 to 2126); TT for precession and nutation |

The kernel counts uniform seconds: TT seconds since the TT instant of
`KERNEL_EPOCH_MS`, by the same TT − UTC the ephemerides use (the
leap-second table from 1972, astronomy-engine's Espenak–Meeus ΔT before).
Its bodies are looked up by TT directly (`helioStateEqjAtTt`), so nothing
passes through UTC inside the kernel, and the last UTC second before a leap
second lasts two kernel seconds. Converting back, an instant inside a leap
second (23:59:60, which JavaScript's UTC cannot name) reads as the
following midnight, so the clock stands still for that second.

It used to count UTC seconds. Across a leap second the craft then flew one
second less than the bodies moved, so each body jumped a second of its
motion against it: 30 km for the Earth, 1 km for the Moon. The PFS-2 check
found it on 1 July 1972, where the Moon's jump read as an impact. Leap
seconds in the app's range: 1972 to 1998 (22 of them), 2005, 2008, 2012,
2015 and 2016. None falls during Artemis I or II.

Kernel time is still **not** TDB: it is offset from TDB seconds past J2000
by a constant (TT − UTC at the kernel epoch, 64.184 s, plus TDB − TT's
millisecond wobble), so a state labelled with kernel time is not a TDB
label. Checked (`nbody.test.mjs`, kernel time): UTC to kernel time and back
within 1 µs from 1969 to 2026; 2 s across 23:59:59 to 00:00:00 at three leap
seconds; the Earth's quarter-second steps through the 2016 leap second equal
to 1 part in 10⁶. Earth at MSL's launch, given as a UTC date, is 0.09 m
from SPICE. `timescale.test.mjs` pins the edges themselves: TT − UTC is
42.184 s from 1 January 1972 and none before; it steps from 68.184 s to
69.184 s at the start of 2017; UTC to TT and back gives the same instant
either side of that leap second, and an instant inside it reads as
00:00:00; and the Earth orientation table's UT1 − UTC rises by one second
there.

### UT1

The Earth's rotation keeps its own time, UT1: the angle it has turned.
UTC is held within 0.9 s of it by leap seconds, and 0.9 s of the Earth's
turn is 400 m at the equator. So the Earth's orientation does not use UTC
directly. It adds the day's UT1 − UTC from NAIF's Earth PCKs [1], read into
`public/ephemeris/earth-orientation-2000-2126.bin` with the day's polar
motion ([orientation](orientation.md#earth)). Between days, the table
interpolates UT1 − TAI, which runs smoothly where UT1 − UTC jumps a second
at a leap second. Outside 2000 to 2126 the Earth turns on UTC, 180 m out.
`earthRotation.js` counts its days from J2000 rather than as Julian dates,
since a double holds a Julian date only to 40 µs (2 cm of the Earth's
turn).

## The observer

`observer.js` gives a body's place in the sky of a place on the Earth, for
the [ground view](../frontend/ground-view.md). The place is `site.js`'s,
which the satellite passes share: geodetic latitude, longitude and height
on the WGS-84 ellipsoid, as an Earth-fixed (ITRF) position with east, north
and up axes, up along the ellipsoid's normal.

A body's geocentric position (EQJ, km) is turned into the Earth-fixed frame
by the drawn Earth's own matrix (`earthRotation.js` with the day's Earth
orientation, as in [UT1](#ut1)). The site is subtracted, and azimuth
(clockwise from north) and true altitude are read off the site's axes.
Subtracting the site gives the Moon its parallax, up to 1°, from its true
distance; a star sits $10^{12}$ km out along its catalogue direction. The
direction is geometric. Light-time and aberration are left out, under 30″
for the planets and 20.5″ for the stars.

Refraction is Saemundsson's formula [4], [5], for a true altitude $h$:

$$R = \frac{1.02'}{\tan\left(h + \frac{10.3°}{h + 5.11°}\right)},$$

for air at 1010 hPa and 10 °C (Meeus [6], not opened). It is
astronomy-engine's `Refraction('normal', h)` [2] to the bit, below the
horizon too: under −1°, $R$ keeps its value at −1°, scaled down linearly to
0 at the nadir. The apparent altitude is $h + R$. Going back from it to the
true altitude takes an iteration, to $10^{-12}$°.

Airmass is Kasten and Young's formula [7],
$X = 1 / \left(\cos z + 0.50572\,(96.07995° - z)^{-1.6364}\right)$, with
$z$ the apparent zenith distance in degrees. It is 1.000 at the zenith and
37.9 at the horizon, and infinite below −1°. Extinction is $kX$ magnitudes,
with $k = 0.2$ mag per airmass in V by default (`extinctionMag`; the ground
view's [air](../frontend/ground-view.md#the-air) has its source): 0.2 mag at
the zenith and 7.6 at the horizon.

A body rises or sets when the true altitude of its centre is −0.5667° (34′
of refraction at the horizon) less its semi-diameter, so its upper limb is
on the refracted horizon. It transits when it crosses the meridian on the
zenith's side. Each event is bracketed by sampling every 10 minutes, then
bisected to a second, so a body up or down for under 10 minutes is missed.
About one day a month the Moon has no transit. "Tonight" runs the same
search from astronomical dusk to dawn and keeps what reaches 10° up, with
its rise, set and highest point.

`observer.test.mjs` checks all this against astronomy-engine [2], with
aberration off on both sides. From Brisbane and Greenwich at 11:00 UTC on
10 November 2026, the Sun, the planets and Sirius agree within 37″ in
azimuth and 25″ in altitude, and the Moon within 2.3″. The Sun's and the
Moon's rises, transits and sets that day agree within 2.3 s.

## References

[1] NAIF, "SPICE Required Reading: Frames, Time and PCK (ITRF93)." [Online]. Available: https://naif.jpl.nasa.gov/pub/naif/toolkit_docs/C/req/

[2] D. Cross, "astronomy-engine documentation (EQJ, ECL, rotation functions)." [Online]. Available: https://github.com/cosinekitty/astronomy

[3] International Astronomical Union, "Resolution B2 on the re-definition of the astronomical unit of length," 2012.

[4] T. Saemundsson, "Atmospheric refraction," *Sky and Telescope*, vol. 72, no. 1, p. 70, Jul. 1986 (the Astronomical Computing column). Not opened; its formula is checked in [5].

[5] A. Jenkins, "The Sun's position in the sky," *European Journal of Physics*, vol. 34, no. 3, pp. 633–652, 2013, doi: 10.1088/0143-0807/34/3/633. [Online]. Available: https://arxiv.org/abs/1208.1043. Its eq. (19) is Saemundsson's formula, opened 8 Dec 2026.

[6] J. Meeus, *Astronomical Algorithms*, 2nd ed. Richmond, VA, USA: Willmann-Bell, 1998, ch. 16. Not opened.

[7] F. Kasten and A. T. Young, "Revised optical air mass tables and approximation formula," *Applied Optics*, vol. 28, no. 22, p. 4735, 1989, doi: 10.1364/AO.28.004735. Checked on Crossref, 8 Dec 2026.
