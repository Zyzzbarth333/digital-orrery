// src/scene/OrreryScene.ts
//
// The 3D solar system, at true scale and true positions.
//
// Positions: every frame, each body's heliocentric ecliptic J2000 state comes
// from the ephemeris (packages/physics/src/ephemeris.js: DE442's table for 2000-2050,
// astronomy-engine outside it). Orbit lines
// are sampled from the same ephemeris, not drawn as ellipses.
//
// Precision (floating origin): all positions are kept in km as doubles. The
// camera sits at the render origin, and each object is placed at
// (its position - the camera's position) / 1000 km, so the numbers handed to
// the GPU (float32) are always small near the camera. A logarithmic depth
// buffer covers metres to hundreds of AU in one view.
//
// Frame: ecliptic J2000 with ecliptic north up: three.js (x, y, z) =
// (x_ecl, z_ecl, -y_ecl).
//
// Shapes: each body is its IAU triaxial ellipsoid (catalogue.ts, radiiKm),
// turned with its body-fixed frame every frame (orientation.js), so Saturn
// shows its 10 % flattening and Phobos its 26 x 23 x 18 km.
//
// Light: the Sun is the only light, falling off as 1/d^2, with eclipses
// (bodyMaterial.ts) and Earth's atmosphere (atmosphere.ts). The exposure is metered for sunlight at the camera's
// distance from the Sun, like a camera on a spacecraft there. True-scale
// bodies are usually far below a pixel, so each has a constant-size marker
// and label in an HTML overlay.

import * as THREE from 'three';
import { applyMetreDepth } from './depth';
import { eqjToEcl, eclToEqj, ttSeconds } from '@digital-orrery/physics/ephemeris.js';
import { skyOf, starGeo } from './groundAim';
import { bodyAxesEqj } from '@digital-orrery/physics/orientation.js';
import { MOONS_OF } from '@digital-orrery/physics/moons.js';
import { wantMoonTables } from '@digital-orrery/physics/moonTables.js';
import type { SceneClock } from '../types/clock';
import { BODIES, BODY_BY_KEY, BARYS, BARY_BY_KEY, isBary, isPlanetMoon, maxRadiusKm, systemOf, type BaryKey, type BodyKey, type FocusKey } from './catalogue';
import { makeBodyMaterial, applyAtmosphere, applyDust, applyRingShadow, applySurfaceMaps, clearCloud, setUmbraTable } from './bodyMaterial';
import { umbraTable } from '@digital-orrery/physics/umbra.js';
import { makeRings, tauTexture, type RingProfile } from './rings';
import { JupiterRings, makeNeptuneRings, makeUranusRings, type LorriFile, type PpsFile, type RingFrame } from './ringSystems';
import { makeStarPoints, makeStars, resetStars, setStarScale, setStarTwinkle } from './stars';
import { SkyLayer } from './skyLayer';
import { DailyEarth } from './clouds';
import { DUST_COLOUR, MarsDust } from './marsDust';
import { CraftLayer, type CraftView } from './craftLayer';
import { SurfacePatch } from './surfacePatch';
import { clampAboveSurface } from '@digital-orrery/physics/surfaceClamp.js';
import { JourneyLayer } from './journeyLayer';
import type { JourneyView, JourneyHandlers } from '../types/journey';
import { SmallBodyLayer } from './smallBodies';
import { IrregularMoonLayer, type IrregularPlanet } from './irregularMoons';
import { SatelliteLayer } from './satellites';
import { GroundTrack } from './groundTrack';
import { SpacecraftLayer } from './spacecraftLayer';
import { GuideLayer } from './guides';
import { LandingSiteLayer, axesToEcl, siteFrame, type SitePlace } from './landingSites';
import { SITE_BY_KEY, siteBody, onSmallBody } from '@digital-orrery/physics/landingSites.js';
import { MagneticLayer } from './magnetic';
import { EARTH_ATMOSPHERE, makeAtmosphere, renderViewTable, type AtmosphereParams } from './atmosphere';
import { BASE as TEXTURE_BASE, loadBinary, loadJson, loadManifest, SurfaceLoader, TextureUploader, type Manifest } from './surfaces';
import { focusLoads, Rank } from '../browser/loadQueue.js';
import { CameraRig, HOME, type Anchor } from './cameraRig';
import { HdrPipeline } from './post';
import { makeCorona, makeSunMaterial, SunGlare, visibleFraction } from './sun';
import { RenderScale } from './renderScale';
import { baryState, bodyState, ssbForLines, systemStates, SYSTEMS, type BodyState, type Frame } from './bodyState';
import { OrbitLines } from './orbitLines';
import { Lighting } from './lighting';
import { attachPointer, TURN_PER_PX, wheelZoom } from './controls';
import { DAY_MAG, GroundView } from './groundView';
import { airLift, setAir } from './air';
import { extinctionMag } from '@digital-orrery/physics/observer.js';
import { Body as AeBody, Illumination } from 'astronomy-engine';
import type { Place } from '../app/place';
import { BodyLabels } from './labels';
import { UNIT_KM, toRender } from './units';
import { pxPerRad, ViewSize } from './view';
import { add, clampUnit, cross, dot, norm, sub } from '@digital-orrery/physics/vec.js';
import { AU_KM, SUN_RADIUS_KM } from '@digital-orrery/physics/constants.js';

// The depth buffer counts in metres (depth.ts), before any material compiles.
applyMetreDepth();

// The bodies' states and the frame, which the app takes from here (bodyState.ts).
export { baryState, bodyState, type BodyState, type Frame } from './bodyState';

// A landing site is framed from this far, this high above its horizon
// (rad), with the Sun to one side (focusOnSite); the camera keeps at
// least SITE_EL_MIN above it while turned about it.
const SITE_DIST_KM = 140, SITE_EL = 0.35, SITE_EL_MIN = 0.02;
// The near plane (render units): a tenth of the camera's distance from its
// pivot, from 1 m to 1 km (fitNear).
const NEAR_SHARE = 0.1, NEAR_MIN = 1e-6, NEAR_MAX = 1e-3;
// The orbit camera's field of view, deg.
const ORBIT_FOV = 45;
// The ground view (groundView.ts, docs/frontend/camera.md#on-the-ground):
// flown down to this far over the place (km), then faded into, each half
// of the fade this long (s); its near plane, 5 cm (render units), which
// the depth in metres resolves (depth.ts); its anchor's id.
const GROUND_ARRIVE_KM = 1, GROUND_FADE_S = 0.3, GROUND_NEAR = 5e-8, GROUND_ID = 'ground';
// The page's query, read once: ?tone, ?exposure, ?scale=fixed and ?debug.
const QUERY = new URLSearchParams(location.search);

// Exposure for sunlight at 1 AU (sets the overall look; scaled by d^2), and
// the tone curve (docs/frontend/lighting.md#exposure-and-tone-mapping).
const TONE: Record<string, [THREE.ToneMapping, number]> = {
  // Khronos PBR Neutral: below its knee colours change only by a small
  // offset (and a quadratic toe near black; lighting.md), highlights
  // roll off to white. 1.2 matches three's ACES on a lit planet (scene
  // value 0.5 shows as 0.56 in both) without ACES's hue shifts.
  neutral: [THREE.NeutralToneMapping, 1.2],
  agx: [THREE.AgXToneMapping, 1 / 0.6],
  aces: [THREE.ACESFilmicToneMapping, 1.0],   // three's ACES already scales by 1 / 0.6
};
// The star-free Milky Way map is scaled to its own brightest light, so it is
// drawn well below white beside the point stars.
const MILKY_WAY_GAIN = 0.5;
const [TONE_MAPPING, EXPOSURE_1AU] = TONE[QUERY.get('tone') ?? 'neutral'] ?? TONE.neutral;
// ?exposure=N lengthens the exposure N times, as faint rings are imaged
// (docs/frontend/rings.md#seeing-them).
const EXPOSURE_GAIN = Math.max(1e-3, Number(QUERY.get('exposure')) || 1);
// Bodies whose surfaces are bare regolith (Lommel-Seeliger scattering):
// these, and every moon but Titan, which is wrapped in haze.
const AIRLESS: ReadonlySet<BodyKey> = new Set<BodyKey>(['mercury', 'moon', 'pluto',
  ...BODIES.filter((b) => isPlanetMoon(b.key) && b.key !== 'titan').map((b) => b.key)]);
type Vec3 = [number, number, number];
// The planets whose magnitudes decide which show by day on the ground
// (astronomy-engine's Illumination).
const PLANET_BODY: Partial<Record<BodyKey, AeBody>> = {
  mercury: AeBody.Mercury, venus: AeBody.Venus, mars: AeBody.Mars, jupiter: AeBody.Jupiter,
  saturn: AeBody.Saturn, uranus: AeBody.Uranus, neptune: AeBody.Neptune, pluto: AeBody.Pluto,
};

// The unit vector a fraction t of the way from unit a to unit b, on the
// great circle between them.
function slerp(a: Vec3, b: Vec3, t: number): Vec3 {
  const c = clampUnit(dot(a, b));
  const w = Math.acos(c);
  if (w < 1e-6 || Math.PI - w < 1e-6) return t < 0.5 ? a : b;   // the same, or no one great circle
  const s = Math.sin(w), ka = Math.sin((1 - t) * w) / s, kb = Math.sin(t * w) / s;
  return [ka * a[0] + kb * b[0], ka * a[1] + kb * b[1], ka * a[2] + kb * b[2]];
}

// Rotation taking a render-frame direction to J2000 equatorial.
function renderToEqj(): THREE.Matrix3 {
  const cols = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(([x, y, z]) => eclToEqj([x, -z, y]) as Vec3);
  return new THREE.Matrix3().set(
    cols[0][0], cols[1][0], cols[2][0],
    cols[0][1], cols[1][1], cols[2][1],
    cols[0][2], cols[1][2], cols[2][2]);
}

// The moons' tables (moonTables.js) are fetched for a system in view: the
// focused one, and any the camera is within MOON_TABLE_RANGE_KM of. Each
// fetch covers the years its moons' orbit lines span (half the longest
// period either side; Ferdinand's is 7.6 years).
const MOON_TABLE_RANGE_KM = 3e7;
const MOON_LINE_DAYS = Object.fromEntries([...SYSTEMS].map((p) =>
  [p, Math.max(...(MOONS_OF as Record<string, string[]>)[p].map((k) => BODY_BY_KEY[k as BodyKey].periodDays ?? 0)) / 2])) as Record<string, number>;

// What the camera is on besides a body (OrreryScene.focusTarget).
export type FocusTarget =
  | { kind: 'craft'; id: number }
  | { kind: 'small'; id: string }
  | { kind: 'sat'; id: number }
  | { kind: 'probe'; id: string };
// Every geometry, material and texture (a map, or one in a shader's
// uniforms) under an object.
function disposeTree(root: THREE.Object3D): void {
  const done = new Set<{ dispose(): void }>();
  const free = (x: { dispose(): void } | null | undefined) => { if (x && !done.has(x)) { done.add(x); x.dispose(); } };
  root.traverse((o) => {
    const { geometry, material } = o as THREE.Mesh;
    free(geometry);
    for (const m of (Array.isArray(material) ? material : [material]) as THREE.Material[]) {
      if (!m) continue;
      for (const v of Object.values(m)) if ((v as THREE.Texture | null)?.isTexture) free(v as THREE.Texture);
      for (const u of Object.values((m as THREE.ShaderMaterial).uniforms ?? {})) {
        for (const v of Array.isArray(u.value) ? u.value : [u.value]) if ((v as THREE.Texture | null)?.isTexture) free(v as THREE.Texture);
      }
      free(m);
    }
  });
}

// The camera's azimuth and elevation (cameraRig.ts) on the Sun's side of a
// point r (heliocentric ecliptic km): toward the Sun, turned phase rad round
// and lifted lift rad, the elevation kept off the poles.
function sunwardView(r: readonly number[], phase: number, lift: number): { az: number; el: number } {
  const d = norm(r);
  return { az: Math.atan2(-r[1], -r[0]) + phase, el: Math.max(-1.3, Math.min(1.3, Math.asin(-r[2] / d) + lift)) };
}

// One frame's figures, worked out once and handed to the layers.
interface FrameContext {
  now: number; dtReal: number; tMs: number; date: Date; crafts: CraftView[];
  cam: Vec3; offset: Vec3; upGoal: Vec3; pivot: Vec3; dist: number;   // the camera (km), its offset from its pivot, its up's goal
  sunPos: THREE.Vector3;                // the Sun's render position
  inv: number;                          // 1 / the exposure: the display level
  focus: BodyKey | null;                // the body the guides and fields are drawn for (none on a craft or a barycentre)
  system: BodyKey | null;               // the focus's planet's system (none on a craft)
}

export class OrreryScene {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private meshes = new Map<BodyKey, THREE.Mesh>();
  private orbitLines: OrbitLines;
  private labels: BodyLabels;
  private baryPos = new Map<BaryKey, THREE.Vector3>(BARYS.map((b) => [b.key, new THREE.Vector3()]));
  private ssbLinePos = new THREE.Vector3();
  private materials = new Map<BodyKey, THREE.ShaderMaterial>();
  // The bodies' sunlight and shadows (lighting.ts).
  private lighting = new Lighting(this.meshes, this.materials);
  private manifest: Manifest | null = null;
  private surfaces: SurfaceLoader;
  private uploader: TextureUploader;
  private rings: THREE.Mesh | null = null;
  // Jupiter's, Uranus's and Neptune's rings (ringSystems.ts).
  private planetRings: { key: BodyKey; mesh: THREE.Mesh; update: (f: RingFrame) => void }[] = [];
  private stars: THREE.Mesh | null = null;
  private starPoints: THREE.Points | null = null;
  readonly dailyEarth = new DailyEarth();
  private atmospheres = new Map<BodyKey, THREE.Mesh>();
  private unloadedSurfaces = new Set<BodyKey>();
  private earthMapsIn = false;          // the Earth's maps are up (the clouds wait for them)
  readonly marsDust = new MarsDust(import.meta.env.BASE_URL);
  private marsMapsIn = false;           // Mars's maps are up (its dust waits for them)
  private earthResolved = false;
  private glare = new SunGlare();
  private post: HdrPipeline;
  private sunVisible = 1;
  private adapt = 1;              // the eye's adaptation: 1 dark-adapted
  // On the ground, the share of the stars' light the sky's own leaves
  // (groundView.ts setSun); 1 elsewhere.
  private skyLeft = 1;
  // On the ground this frame: the local up (render axes), the Sun where
  // it truly is (its mesh is drawn lifted), the Moon's lift (render
  // units), and what the day hides (updateDaySky).
  private zenith = new THREE.Vector3();
  private sunTrue = new THREE.Vector3();
  private moonLift = new THREE.Vector3();
  private dayHidden = new Set<FocusKey>();
  private planetMags = new Map<BodyKey, number>();
  private planetMagsAt = NaN;
  // Whether a drawn direction is under the ground view's horizon.
  private belowGround = (p: THREE.Vector3): boolean => this.ground?.belowHorizon(p) ?? false;
  private buffer = new THREE.Vector2();
  private scale: RenderScale;
  private states = {} as Record<FocusKey, BodyState>;
  private raf = 0;
  private lastFrame = 0;
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  private resizeObserver: ResizeObserver;
  // Set by dispose(): the data still on its way is not added to the scene.
  private disposed = false;

  // The camera orbits a pivot on the focused body or craft and flies
  // between them (cameraRig.ts). `focus` is the body the panels describe;
  // it changes at the click, while the camera is still on its way.
  focus: FocusKey = 'sun';
  private rig: CameraRig;
  // Zoom the user chose, carried to the next body: in body radii for
  // planets and moons, in km for the Sun's view and for craft.
  private userRadii: number | null = null;
  private sunDist: number | null = null;
  private craftDist: number | null = null;
  private lastCrafts: CraftView[] = [];

  private sunViewPending = false;
  private sunViewPhase = 0.35;

  onFocusChange: (key: FocusKey) => void = () => {};
  // A guide's tag clicked (a pole, a sphere, a Lagrange point, a pull, a
  // field's tag: guides.ts, magnetic.ts), with the body in view; an orbit
  // line clicked, by its body (guide-plate.tsx gives each a plate).
  onGuidePick: (pick: { cls: string; text: string; title: string; focus: FocusKey }) => void = () => {};
  onOrbitPick: (key: BodyKey) => void = () => {};
  // A star clicked (its index in the point layer), or null for a click on empty sky.
  onStarPick: (index: number | null) => void = () => {};
  // Spacecraft: the mission steps on each frame (after the clock), the scene
  // draws what craftSource returns, and the camera can follow one craft.
  onFrame: (timeMs: number, jumps: number) => void = () => {};
  onContextLost: (lost: boolean) => void = () => {};
  onFlight: (flying: boolean) => void = () => {};
  get flying(): boolean { return this.rig.flying; }
  // Pixels of the sky covered on the right (the flight console, or a
  // phone's side sheet) and from the bottom (a phone's sheet, at rest): the
  // view's centre moves left or up by half of it, easing over about 0.2 s.
  private insetGoal = 0;
  private inset = 0;
  private insetBottomGoal = 0;
  private insetBottom = 0;
  setInsetRight(px: number): void { this.insetGoal = px; }
  setInsetBottom(px: number): void { this.insetBottomGoal = px; }
  // The sky's size in CSS pixels, from resize(), shared with the layers
  // that place labels as they are drawn (view.ts). The frame reads it, not
  // the container's clientWidth and clientHeight, which force the browser to
  // lay out again after the label layers have written their styles.
  private view: ViewSize;
  // The sky's size for the scene's own sums. Until a resize finds the host
  // laid out (a sky built while hidden), 1 by 1, as before the layers
  // shared ViewSize: the overlay then measures 0, and the eye's adaptation
  // divided by it went NaN for good.
  private get viewW(): number { return this.view.w || 1; }
  private get viewH(): number { return this.view.h || 1; }
  // Pixels per radian at the view's centre, this frame.
  private pxScale = 1;
  // Read once: a live MediaQueryList follows the setting as it changes.
  private reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  craftSource: () => CraftView[] = () => [];
  onCraftPick: (id: number) => void = () => {};
  // What the camera is on, when not its body: one at a time, set only by
  // setFocusTarget. `focus` keeps the last body meanwhile.
  //   craft: a followed craft, by id;
  //   small: a named asteroid or comet (smallBodies.ts), an irregular moon
  //     as 'irr:<key>' (irregularMoons.ts), or a landing site as
  //     'site:<key>' (landingSites.ts), about whose own vertical the camera
  //     then turns, its up that vertical (the frame loop);
  //   sat: an Earth satellite (satellites.ts), by NORAD id;
  //   probe: a spacecraft beyond Earth orbit (spacecraftLayer.ts).
  private target: FocusTarget | null = null;
  get focusTarget(): FocusTarget | null { return this.target; }
  get focusCraftId(): number | null { return this.target?.kind === 'craft' ? this.target.id : null; }
  get focusSmall(): string | null { return this.target?.kind === 'small' ? this.target.id : null; }
  get focusSat(): number | null { return this.target?.kind === 'sat' ? this.target.id : null; }
  get focusProbe(): string | null { return this.target?.kind === 'probe' ? this.target.id : null; }
  onSmallPick: (pdes: string) => void = () => {};
  onSatPick: (id: number) => void = () => {};
  // A debris cloud picked (satellites.ts): the camera is on the Earth.
  onSatCloudPick: (key: string) => void = () => {};
  private satDist: number | null = null;
  onProbePick: (key: string) => void = () => {};
  private probeDist: number | null = null;
  private craftLayer!: CraftLayer;
  // The ground under a camera close to a body, finely divided (surfacePatch.ts).
  private surfacePatch = new SurfacePatch();
  // The journey being planned (journeyLayer.ts): its arcs and burn nodes.
  journeySource: () => JourneyView | null = () => null;
  // While a full-screen view covers the sky (the plotting table), stop
  // drawing it; the clock and the mission keep running.
  private paused = false;
  setPaused(on: boolean): void {
    if (this.paused === on) return;
    this.paused = on;
    if (!on) this.lastFrame = performance.now();
  }
  // The chart view (src/chart, docs/frontend/chart.md): while it is up the
  // sky is not drawn either, and each frame calls its draw instead, with
  // the maps still uploading; it draws at the screen's full pixel ratio,
  // and the sky gets its own back after.
  private chart: ((now: number) => void) | null = null;
  setChart(draw: ((now: number) => void) | null): void {
    if (this.chart === draw) return;
    this.chart = draw;
    this.renderer.setPixelRatio(draw ? Math.min(window.devicePixelRatio, 2) : this.scale.ratio);
    this.resize();
    if (!draw) this.lastFrame = performance.now();
  }
  // A body's day map as the 3D view draws it (the Earth's for the clock's
  // month), loading it if it is not yet: for the chart's COLOUR layer.
  chartMap(key: BodyKey): Promise<THREE.Texture> | null {
    const e = this.manifest?.bodies[key];
    const path = e?.dayMonthly ? e.dayMonthly[new Date(this.clock.snapshot.timeMs).getUTCMonth()] : e?.day;
    if (!path) return null;
    focusLoads(key);
    return this.surfaces.load(path, true, { label: `${BODY_BY_KEY[key]?.name ?? key} surface`, tag: key });
  }
  hasDayMap(key: BodyKey): boolean { const e = this.manifest?.bodies[key]; return !!(e?.day || e?.dayMonthly); }
  // What dragging its nodes and aims does (the app's JourneyStore).
  journeyHandlers: JourneyHandlers | null = null;
  private journeyLayer!: JourneyLayer;
  private journeyCentral = (key: string): Vec3 | null => (key === 'sun' ? [0, 0, 0] : this.states[key as BodyKey]?.r ?? null);
  // The asteroids and comets (smallBodies.ts), for the rail's toggles.
  smallBodies!: SmallBodyLayer;
  // The irregular moons of Jupiter, Saturn and Neptune (irregularMoons.ts).
  irregulars!: IrregularMoonLayer;
  // The interactive sky: picking stars, constellation lines and names (skyLayer.ts).
  sky!: SkyLayer;
  satellites!: SatelliteLayer;   // Earth satellites, for the rail's switch
  groundTrack!: GroundTrack;     // the plate's satellite's ground track and place (satellite-passes.tsx)
  spacecraft!: SpacecraftLayer;  // spacecraft beyond Earth orbit, from JPL Horizons
  sites!: LandingSiteLayer;      // the Moon's landing sites
  // Flying to a site: the camera's direction from its pivot when the flight
  // began (ecliptic), turned onto the site's framing as the flight goes.
  private siteFrom: Vec3 | null = null;
  // The camera's direction from its pivot last frame (ecliptic, unit), and
  // its up (render frame), which eases to a site's vertical and back.
  private offsetDir: Vec3 = [0, 0, 1];
  private viewUp = new THREE.Vector3(0, 1, 0);
  guides!: GuideLayer;           // spin axes, gravity fields, SOI and Hill spheres, Lagrange points, pulls
  magnetic!: MagneticLayer;      // magnetic field lines and auroras
  // The layers drawn from orbit but not from the ground: the orbit lines
  // and their trails, the guides, the magnetic fields, the small bodies and
  // irregular moons, and the craft's and the journey's lines. They sit in a
  // scene and an overlay of their own, hidden as one on the ground, so each
  // layer's own switch is left as the user set it.
  private orbitOnly = new THREE.Scene();
  private orbitOverlay: HTMLDivElement;

  // The ground view (groundView.ts, standAt): made at the first stand.
  //   descend: flying down to a kilometre over the place;
  //   in: fading to black there, to the ground view;
  //   on: standing on the Earth;
  //   out: fading to black, back to the orbit camera.
  private groundView: GroundView | null = null;
  // The body last chosen on the ground, labelled as the focus until it is left.
  private groundFocus: FocusKey | null = null;
  // What was last chosen on the ground (aimGroundAt), and apart from it a
  // star chosen there (aimStar), whose plate lies over the last choice's
  // without replacing it: a click on empty sky lets the star go, and the
  // readouts and FLY THERE are the last choice's again.
  private groundGoal: { geo: () => Vec3 | null; fly: (() => void) | null } | null = null;
  private groundStar: Vec3 | null = null;
  private groundPhase: 'off' | 'descend' | 'in' | 'on' | 'out' = 'off';
  private groundGrid = false;
  private fade = 0;
  private fadeGoal = 0;
  private fadeEl: HTMLDivElement;
  // Ground mode on (true, as it is drawn) or off; called again when the place changes.
  onGround: (on: boolean) => void = () => {};
  private get groundOn(): boolean { return this.groundPhase === 'on' || this.groundPhase === 'out'; }
  // The camera standing on the Earth, while it does; else null.
  get ground(): GroundView | null { return this.groundOn ? this.groundView : null; }
  // The place on the Earth the rig flies to and waits over: the ground
  // view's eye, carried round by the Earth (heliocentric ecliptic km).
  private groundAnchor: Anchor = {
    id: GROUND_ID, minDist: 1e-3,
    pos: () => (this.groundView ? this.earthFixedKm(this.groundView.eyeSite.r, this.clock.snapshot.timeMs) : null),
  };

  private bodyAnchor(key: FocusKey): Anchor {
    // A barycentre is a point: the camera may close to a kilometre.
    return { id: `body:${key}`, pos: () => this.states[key]?.r ?? (key === 'sun' ? [0, 0, 0] : null), minDist: isBary(key) ? 1 : maxRadiusKm(key) * 1.2 };
  }

  private smallAnchor(pdes: string): Anchor {
    if (pdes.startsWith('site:')) {
      const key = pdes.slice(5), sb = this.siteSmallBody(key);
      // A small body's site is its body: flown to and framed as the body is.
      if (sb) return { id: `small:${pdes}`, pos: () => this.smallBodies.positionKm(sb, this.clock.snapshot.timeMs), minDist: this.smallBodies.radiusKm(sb) * 1.2 };
      return { id: `small:${pdes}`, pos: () => this.sites.positionKm(key, this.sitePlace), minDist: 0.06 };
    }
    const irr = pdes.startsWith('irr:') ? pdes.slice(4) : null;
    return { id: `small:${pdes}`, pos: () => (irr ? this.irregulars.positionKm(irr) : this.smallBodies.positionKm(pdes, this.clock.snapshot.timeMs)), minDist: this.smallRadius(pdes) * 1.2 };
  }
  private smallRadius(pdes: string): number {
    if (pdes.startsWith('site:')) { const sb = this.siteSmallBody(pdes.slice(5)); return sb ? this.smallBodies.radiusKm(sb) : 0.05; }
    return pdes.startsWith('irr:') ? this.irregulars.radiusKm(pdes.slice(4)) : this.smallBodies.radiusKm(pdes);
  }

  // Fly to a named small body or an irregular moon: framed at eight radii,
  // at least 1 km out.
  focusOnSmall(pdes: string): void {
    if (pdes.startsWith('site:')) { this.focusOnSite(pdes.slice(5)); return; }
    const irr = pdes.startsWith('irr:') ? pdes.slice(4) : null;
    if (irr ? !this.irregulars.has(irr) : !this.smallBodies.body(pdes)) return;
    if (this.groundPhase === 'on') { this.aimGroundAt(() => this.geoOf(this.smallAnchor(pdes).pos()), () => this.focusOnSmall(pdes), () => this.onSmallPick(pdes)); return; }
    if (this.rig.flying && this.rig.destination.id === `small:${pdes}`) return;
    this.setFocusTarget({ kind: 'small', id: pdes });
    this.smallBodies.setFocus(irr ? null : pdes);
    this.irregulars.setFocus(irr);
    this.rig.flyTo(this.smallAnchor(pdes), Math.max(this.smallRadius(pdes) * 8, 1));
    this.onFlight(this.rig.flying);
    this.onSmallPick(pdes);
  }
  // Where a site's body is now and how it is turned (ecliptic), for the
  // landing-site layer: its axes worked out once a frame, when asked for.
  private placeCache = new Map<string, { r: Vec3; axes: Vec3[] } | null>();
  private placeAt = NaN;
  private sitePlace: SitePlace = (body) => {
    const t = this.clock.snapshot.timeMs;
    if (t !== this.placeAt) { this.placeCache.clear(); this.placeAt = t; }
    if (!this.placeCache.has(body)) {
      const st = this.states[body as BodyKey];
      this.placeCache.set(body, st ? { r: st.r as Vec3, axes: axesToEcl(bodyAxesEqj(body, new Date(t))) } : null);
    }
    return this.placeCache.get(body)!;
  };
  private siteKey(): string | null { return this.focusSmall?.startsWith('site:') ? this.focusSmall.slice(5) : null; }
  // A site on a small body: the body's designation (it must be among the
  // named ones, smallBodies.ts), else null.
  private siteSmallBody(key: string): string | null {
    const s = SITE_BY_KEY[key];
    return s && onSmallBody(s) ? siteBody(s).slice(3) : null;
  }
  // The site the camera turns about in the site's own frame: one drawn on
  // a planet or moon (a small body's is turned about as the body is).
  private drawnSiteKey(): string | null {
    const k = this.siteKey();
    return k && !this.siteSmallBody(k) ? k : null;
  }

  // Fly to a landing site (landingSites.ts): framed from SITE_DIST_KM,
  // SITE_EL above its horizon, looking across the sunlight so the relief
  // casts its shadows sideways (docs/frontend/landing-sites.md). Its body
  // becomes the focus, so its maps load and its plate's facts apply. A
  // site on a small body is flown to as that body (framed at eight radii),
  // which must be among the named ones.
  focusOnSite(key: string): void {
    const site = SITE_BY_KEY[key];
    if (!site) return;
    const id = `site:${key}`;
    if (this.groundPhase === 'on') { this.aimGroundAt(() => this.geoOf(this.smallAnchor(id).pos()), () => this.focusOnSite(key), () => this.onSmallPick(id)); return; }
    if (this.rig.flying && this.rig.destination.id === `small:${id}`) return;
    const sb = this.siteSmallBody(key);
    if (sb && !this.smallBodies.body(sb)) return;
    this.setFocusTarget({ kind: 'small', id });
    this.sites.setFocus(key);
    if (sb) {
      this.smallBodies.setFocus(sb);
      this.siteFrom = null;
      this.rig.flyTo(this.smallAnchor(id), Math.max(this.smallBodies.radiusKm(sb) * 8, 1));
      this.onFlight(this.rig.flying);
      this.onSmallPick(id);
      return;
    }
    this.smallBodies.setFocus(null);
    const body = siteBody(site) as BodyKey;
    if (this.focus !== body) { this.focus = body; this.onFocusChange(body); }
    this.loadSurfaces(body);
    const at = this.sitePlace(body)!;
    const fr = siteFrame(site, at.r, at.axes);
    const toSun = fr.P.map((x) => -x) as Vec3;
    this.rig.az = Math.atan2(dot(toSun, fr.N), dot(toSun, fr.E)) + Math.PI / 2;
    this.rig.el = SITE_EL;
    this.siteFrom = [...this.offsetDir];
    this.rig.flyTo(this.smallAnchor(id), SITE_DIST_KM);
    if (!this.rig.flying) this.siteFrom = null;      // a cut (reduced motion): straight to the framing
    this.onFlight(this.rig.flying);
    this.onSmallPick(id);
  }
  // Leaving a site: the camera's turn about it, which was in the site's own
  // frame, goes back to the ecliptic one from where the camera is now.
  private leaveSite(): void {
    if (!this.siteKey()) return;
    this.sites.setFocus(null);
    if (!this.drawnSiteKey()) return;
    const d = this.offsetDir;
    this.rig.az = Math.atan2(d[1], d[0]);
    this.rig.el = Math.asin(clampUnit(d[2]));
    this.siteFrom = null;
  }

  // Fly to a named satellite: 200 km out, or the distance last zoomed to.
  focusOnSatellite(id: number): void {
    if (!this.satellites.sat(id)) return;
    if (this.groundPhase === 'on') { this.aimGroundAt(() => this.geoOf(this.satellites.positionKm(id, this.clock.snapshot.timeMs, this.states.earth.r)), () => this.focusOnSatellite(id), () => this.onSatPick(id)); return; }
    if (this.rig.flying && this.rig.destination.id === `sat:${id}`) return;
    this.setFocusTarget({ kind: 'sat', id });
    this.satellites.setFocus(id);
    this.rig.flyTo({ id: `sat:${id}`, pos: () => this.satellites.positionKm(id, this.clock.snapshot.timeMs, this.states.earth.r), minDist: 0.02 }, this.satDist ?? 200);
    this.onFlight(this.rig.flying);
    this.onSatPick(id);
  }
  // Fly to a debris cloud: the Earth, framed at three times the cloud's
  // median orbit radius, with its pieces drawn brighter than the rest.
  focusOnSatCloud(key: string): void {
    const c = this.satellites.cloudView(key);
    if (!c) return;
    // On the ground the view stays: a cloud has no place of its own to turn
    // to (no altitude, so no "below the horizon"), and FLY THERE flies to it.
    if (this.groundPhase === 'on') {
      this.setFocusTarget(null);
      this.groundFocus = null;
      this.groundGoal = { geo: () => null, fly: () => this.focusOnSatCloud(key) };
      this.letStarGo();
      this.satellites.setCloud(key);
      this.onSatCloudPick(key);
      return;
    }
    this.setFocusTarget(null);
    this.focus = 'earth';
    this.loadSurfaces('earth');
    this.satellites.setCloud(key);
    this.rig.flyTo(this.bodyAnchor('earth'), 3 * c.aKm);
    this.onFlight(this.rig.flying);
    this.onFocusChange('earth');
    this.onSatCloudPick(key);
  }
  // The one way the camera's target changes: the last one is no longer
  // drawn as focused in its layer (a site's frame is left, too), and a
  // picked debris cloud is let go. The caller marks the new one.
  private setFocusTarget(next: FocusTarget | null): void {
    this.probeTicket++;                 // a flight waiting on a probe's place is called off
    const was = this.target;
    if (was?.kind === 'small') { this.leaveSite(); this.smallBodies.setFocus(null); this.irregulars.setFocus(null); }
    else if (was?.kind === 'sat') this.satellites.setFocus(null);
    else if (was?.kind === 'probe') this.spacecraft.setFocus(null);
    this.satellites.setCloud(null);
    this.target = next;
  }
  // Fly to a spacecraft beyond Earth orbit: 500 km out, or the distance last
  // zoomed to, arriving on its sunlit side (the probes' models face their
  // arrays to the Sun). A craft whose month of data has not arrived has no
  // place yet, and a flight there would be handed back on its first frame:
  // the flight waits for it, unless another focus is chosen meanwhile.
  // waited: the place has been waited for (a day without data flies, and is
  // handed back, as before).
  private probeTicket = 0;
  focusOnProbe(key: string, waited = false): void {
    if (!this.spacecraft.probe(key)) return;
    if (this.rig.flying && this.rig.destination.id === `probe:${key}`) return;
    const now = () => this.clock.snapshot.timeMs;
    const r = this.spacecraft.positionKm(key, now());
    if (!r && !waited) {
      const ticket = ++this.probeTicket;
      void this.spacecraft.placed(key, now).then(() => { if (ticket === this.probeTicket) this.focusOnProbe(key, true); });
      return;
    }
    if (this.groundPhase === 'on') { this.aimGroundAt(() => this.geoOf(this.spacecraft.positionKm(key, now())), () => this.focusOnProbe(key), () => this.onProbePick(key)); return; }
    // Arriving from elsewhere at a sunlit craft, the camera turns to its
    // Sun side, a little off the line (as viewFromSun's), so the arrays face
    // it lit. Not in a body's shadow (the Sun's side is the planet then),
    // and not when the camera is on this craft already (the angle is the
    // user's).
    const turn = r && this.focusProbe !== key && this.sunlightAt(r).nu > 0 ? sunwardView(r, 0.35, 0.25) : undefined;
    this.setFocusTarget({ kind: 'probe', id: key });
    this.spacecraft.setFocus(key);
    this.rig.flyTo({ id: `probe:${key}`, pos: () => this.spacecraft.positionKm(key, now()), minDist: 0.02 }, this.probeDist ?? 500, turn);
    this.onFlight(this.rig.flying);
    this.onProbePick(key);
  }

  private craftAnchor(id: number): Anchor {
    const find = (list: CraftView[]) => list.find((c) => c.id === id)?.rEcl ?? null;
    return { id: `craft:${id}`, pos: () => find(this.lastCrafts) ?? find(this.craftSource()), minDist: 0.05 };
  }

  // Where a flight to a body ends: the user's zoom in radii if they set
  // one (within reason), else the default framing; the Sun's overview.
  private arrivalDist(key: FocusKey, reframe: boolean): number {
    if (isBary(key)) return BARY_BY_KEY[key].viewKm;     // framing the system about it
    if (key === 'sun') return !reframe && this.sunDist !== null ? this.sunDist : 1.6e9;
    const R = BODY_BY_KEY[key].radiusKm;
    if (!reframe && this.userRadii !== null) return R * Math.max(1.6, Math.min(80, this.userRadii));
    return Math.max(R * 8, 2.0e4);
  }

  // Put the camera at phase angle `phase` (rad) from the Sun as seen from
  // the focused body: about 0.35 shows the day side with a little
  // terminator, pi/2 the terminator edge-on (applied on the next frame).
  viewFromSun(phase = 0.35): void { this.sunViewPending = true; this.sunViewPhase = phase; }

  constructor(private container: HTMLElement, private overlay: HTMLElement, private clock: SceneClock) {
    this.view = new ViewSize(overlay);
    // HDR (post.ts): the scene renders linear light into a half-float
    // target (4x multisampled below 1.5 device pixels per CSS pixel; above
    // that the pixels are small enough), and one final pass mixes in the
    // bloom and the Sun's glare and applies exposure, the tone curve and
    // the sRGB encode. A dual-GPU laptop is asked for its discrete GPU.
    const dpr = Math.min(window.devicePixelRatio, 2);
    this.renderer = new THREE.WebGLRenderer({ antialias: false, logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(dpr);
    this.post = new HdrPipeline(dpr < 1.5, this.glare);
    // ?scale=fixed keeps the full ratio (for measuring the raw cost).
    this.scale = new RenderScale(dpr, QUERY.get('scale') === 'fixed');
    this.renderer.toneMapping = TONE_MAPPING;
    this.renderer.setClearColor(0x000000, 1);
    // A text alternative for the drawing (WCAG 1.1.1): what it is, and where
    // its contents can be read; the view plate says what it is on.
    this.renderer.domElement.setAttribute('role', 'img');
    this.renderer.domElement.setAttribute('aria-label', 'The 3D sky: the Sun, planets, moons and craft at their true places for the clock\'s time. The rail lists them, and the plate reads out the one in view.');
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(ORBIT_FOV, 1, NEAR_MAX, 1e10);
    this.camera.position.set(0, 0, 0);
    this.rig = new CameraRig(this.bodyAnchor('sun'));
    this.rig.onArrive = () => this.onFlight(false);

    // No light objects: each body's material computes its own sunlight.
    // The Sun's disc is drawn at its true surface brightness relative to a
    // white surface lit face-on at 1 AU, (1 AU / R_sun)^2, about 46,000.
    // A unit sphere with its poles on local Z, scaled per body to its
    // ellipsoid along body-fixed X, Y, Z (the mesh turns with the body).
    const sphere = new THREE.SphereGeometry(1, 96, 48).rotateX(Math.PI / 2);
    for (const b of BODIES) {
      let material: THREE.Material;
      if (b.key === 'sun') {
        material = makeSunMaterial();
      } else {
        const m = makeBodyMaterial(b.colour, b.geometricAlbedo ?? 0.3, AIRLESS.has(b.key));
        this.materials.set(b.key, m);
        material = m;
      }
      const mesh = new THREE.Mesh(sphere, material);
      const [ra, rb, rc] = b.radiiKm;
      mesh.scale.set(ra / UNIT_KM, rb / UNIT_KM, rc / UNIT_KM);
      // The corona rides on the Sun (it sizes itself, whatever the scale).
      if (b.key === 'sun') mesh.add(makeCorona(SUN_RADIUS_KM / UNIT_KM));
      this.scene.add(mesh);
      this.meshes.set(b.key, mesh);
    }
    // Each body's marker and name, and the barycentres' (labels.ts).
    this.labels = new BodyLabels(overlay, (key) => this.focusOn(key));

    // Atmospheres: a scattering shell, and the same medium on the surface's
    // sunlight.
    const atmos: Partial<Record<BodyKey, AtmosphereParams>> = { earth: EARTH_ATMOSPHERE };
    for (const [key, a] of Object.entries(atmos) as [BodyKey, AtmosphereParams][]) {
      const R = BODY_BY_KEY[key].radiusKm;
      const shell = makeAtmosphere(a, R, UNIT_KM);
      this.scene.add(shell);
      this.atmospheres.set(key, shell);
      applyAtmosphere(this.materials.get(key)!, a, R);
    }
    // The light the Earth's air bends into its shadow (lunar eclipses).
    setUmbraTable(this.materials.values(), umbraTable(EARTH_ATMOSPHERE, BODY_BY_KEY.earth.radiusKm), BODY_BY_KEY.earth.radiusKm);

    this.scene.add(this.orbitOnly);
    this.orbitLines = new OrbitLines(this.orbitOnly);
    this.uploader = new TextureUploader(this.renderer);
    this.surfaces = new SurfaceLoader(this.uploader);
    this.dailyEarth.uploader = this.uploader;
    this.dailyEarth.onChange = (tex) => {
      const m = this.materials.get('earth')!;
      if (tex) applySurfaceMaps(m, { cloud: tex, cloudWhiteLuminance: this.dailyEarth.whiteLuminance });
      else clearCloud(m);
    };
    this.marsDust.onChange = (tex) => {
      const ix = this.marsDust.index;
      // A texel's centre is at u = (i + 0.5) / nLon, the value at lon0 + i step.
      const g = ix?.grid;
      const shift: [number, number] = g ? [(-180 + g.step / 2 - g.lon0) / 360, (-90 + g.step / 2 - g.lat0) / 180] : [0, 0];
      applyDust(this.materials.get('mars')!, tex, ix ? ix.maxCdod * ix.visible : 0, shift, DUST_COLOUR);
    };
    void loadManifest().then((m) => {
      if (this.disposed) return;
      this.manifest = m;
      if (!m) return;
      // A body's maps load the first time its disc is more than a few pixels
      // across (placeLabels), so GPU memory goes only to what is seen.
      for (const key of Object.keys(m.bodies) as BodyKey[]) this.unloadedSurfaces.add(key);
      const ring = m.rings?.saturn;
      if (ring) {
        void loadJson<RingProfile>(ring.tau).then((profile) => {
          if (this.disposed) return;
          const tex = tauTexture(profile);
          const outerKm = profile.innerKm + profile.stepKm * (profile.tau.length - 1);
          this.rings = makeRings(tex, profile.innerKm, outerKm, UNIT_KM);
          this.scene.add(this.rings);
          // On Saturn, and on its moons when they pass through the rings' shadow.
          for (const b of BODIES) if (b.key === 'saturn' || b.parent === 'saturn') applyRingShadow(this.materials.get(b.key)!, tex, profile.innerKm / UNIT_KM, outerKm / UNIT_KM);
          this.lighting.ringOuterKm.saturn = outerKm;
        });
      }
      const addRings = (key: BodyKey, sys: { mesh: THREE.Mesh; update: (f: RingFrame) => void }) => {
        this.planetRings.push({ key, mesh: sys.mesh, update: (f) => sys.update(f) });
        this.scene.add(sys.mesh);
      };
      const jupiterRings = new JupiterRings(UNIT_KM);
      addRings('jupiter', jupiterRings);
      const lorri = m.rings?.jupiter?.lorri;
      if (lorri) void loadJson<LorriFile>(lorri).then((file) => { if (!this.disposed) jupiterRings.setMeasuredShape(file); });
      addRings('neptune', makeNeptuneRings(UNIT_KM));
      const pps = m.rings?.uranus?.pps;
      if (pps) void loadJson<PpsFile>(pps).then((file) => { if (!this.disposed) addRings('uranus', makeUranusRings(file, UNIT_KM)); });
      const stars = m.stars;
      if (stars) {
        // The light between the stars, then the stars as points over it.
        const gain = (stars.gain ?? 1) * (stars.points ? MILKY_WAY_GAIN : 1);
        // A 2048-wide preview first (0.6 MB, on screen in about a second),
        // then the full map, which takes seconds to decode, in its place:
        // the preview goes ahead of the queue's bulk downloads, the full
        // map after the focused body's maps.
        const show = (tex: THREE.Texture) => {
          if (this.disposed) return;
          if (this.stars) { (this.stars.material as THREE.ShaderMaterial).uniforms.starMap.value = tex; return; }
          this.stars = makeStars(tex, renderToEqj(), stars.raAtLeftDeg, stars.raIncreasesRight, gain,
            stars.detail && { entry: stars.detail, base: TEXTURE_BASE });
          this.scene.add(this.stars);
        };
        let full = false;
        if (stars.preview) void this.surfaces.load(stars.preview, true, { label: 'Sky', lane: 'first', rank: Rank.sky }).then((tex) => { if (!full) show(tex); }).catch(() => {});
        void this.surfaces.load(stars.map, true, { label: 'Sky', rank: Rank.sky }).then((tex) => {
          full = true;
          show(tex);
          if (stars.preview) this.surfaces.drop(stars.preview);
        }).catch(() => {});
        if (stars.points) {
          void loadBinary(stars.points).then((buf) => {
            if (this.disposed) return;
            const data = new Int16Array(buf);
            this.starPoints = makeStarPoints(data, renderToEqj().transpose(), this.scale.max);
            setStarScale(this.starPoints, this.scale.max, this.renderer.getPixelRatio());
            this.scene.add(this.starPoints);
            this.sky.setStars(this.starPoints, data);
          });
        }
      }
    });

    // The orbit-only layers' labels, laid out as if in the overlay itself.
    this.orbitOverlay = document.createElement('div');
    this.orbitOverlay.style.display = 'contents';
    overlay.appendChild(this.orbitOverlay);
    this.craftLayer = new CraftLayer(this.orbitOnly, this.orbitOverlay, (id) => this.onCraftPick(id));
    this.craftLayer.shade = (r) => this.sunlightAt(r);
    this.journeyLayer = new JourneyLayer(this.orbitOnly, this.orbitOverlay, () => this.journeyHandlers);
    this.smallBodies = new SmallBodyLayer(this.orbitOnly, this.orbitOverlay, this.view, import.meta.env.BASE_URL);
    // The Sun's pole, and its body-fixed (Carrington) axes as a render ->
    // body rotation for its field lines (each layer copies them).
    const sunAxes = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], sunToBody = new THREE.Matrix3();
    this.guides = new GuideLayer(this.orbitOnly, this.orbitOverlay, toRender, (date) => this.lighting.bodyAxesRender('sun', date, sunAxes)[2]);
    this.magnetic = new MagneticLayer(this.orbitOnly, this.orbitOverlay, import.meta.env.BASE_URL, (date) => {
      const [X, Y, Z] = this.lighting.bodyAxesRender('sun', date, sunAxes);
      return sunToBody.set(X.x, X.y, X.z, Y.x, Y.y, Y.z, Z.x, Z.y, Z.z);
    });
    this.smallBodies.onPick = (pdes) => this.focusOnSmall(pdes);
    this.irregulars = new IrregularMoonLayer(this.orbitOnly, this.orbitOverlay, this.view);
    const eqjToRender = renderToEqj().transpose();
    this.sky = new SkyLayer(this.scene, this.overlay, import.meta.env.BASE_URL, (d) => this.behindDisc(d));
    this.sky.eqjToRender = (v) => v.applyMatrix3(eqjToRender).normalize();
    this.sky.onPick = (i) => this.pickStar(i);
    this.irregulars.onPick = (key) => this.focusOnSmall(`irr:${key}`);
    this.sites = new LandingSiteLayer(this.overlay);
    this.sites.onPick = (key) => this.focusOnSite(key);
    this.satellites = new SatelliteLayer(this.scene, this.overlay, this.view, import.meta.env.BASE_URL);
    this.satellites.onPick = (id) => this.focusOnSatellite(id);
    this.groundTrack = new GroundTrack(BODY_BY_KEY.earth.radiiKm);
    this.spacecraft = new SpacecraftLayer(this.scene, this.overlay,
      (key) => (key === 'sun' ? [0, 0, 0] : (this.states[key as BodyKey]?.r as Vec3 | undefined) ?? null), import.meta.env.BASE_URL);
    this.spacecraft.onPick = (key) => this.focusOnProbe(key);
    this.spacecraft.shade = (r) => this.sunlightAt(r);
    // The GPU can drop the WebGL context (sleep, driver reset, memory
    // pressure): say so rather than show a black view, and carry on when the
    // browser restores it.
    this.renderer.domElement.addEventListener('webglcontextlost', (e) => { if (this.disposed) return; e.preventDefault(); this.onContextLost(true); });
    this.renderer.domElement.addEventListener('webglcontextrestored', () => { this.reloadMaps(); this.onContextLost(false); });
    // Black over the sky and its labels, between the flight down and the
    // ground view (stepGround).
    this.fadeEl = document.createElement('div');
    this.fadeEl.className = 'scene-fade';
    this.fadeEl.hidden = true;
    overlay.appendChild(this.fadeEl);
    this.attachControls();
    // ?debug exposes the scene as window.orrery, for the frame-time harness
    // (docs/performance.md#measuring) and for poking at it from the console.
    if (QUERY.has('debug')) (window as unknown as { orrery: OrreryScene }).orrery = this;
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.applyScale();
    this.resize();
    this.lastFrame = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  // Maps are uploaded by hand (surfaces.ts), so a restored context needs
  // them loaded again: each body's on its next sighting, the stars now.
  private reloadMaps(): void {
    this.surfaces.reset();
    this.dailyEarth.reset();
    this.marsDust.reset();
    const m = this.manifest;
    if (!m) return;
    for (const key of Object.keys(m.bodies) as BodyKey[]) this.unloadedSurfaces.add(key);
    if (m.stars && this.stars) {
      const mat = this.stars.material as THREE.ShaderMaterial;
      resetStars(this.stars);
      void this.surfaces.load(m.stars.map, true).then((tex) => { mat.uniforms.starMap.value = tex; }).catch(() => {});
    }
  }

  // Follow a craft: fly to it, or (immediate) start there.
  focusOnCraft(id: number, immediate = false): void {
    if (this.groundPhase === 'on' && !immediate) { this.aimGroundAt(() => this.geoOf(this.craftAnchor(id).pos()), () => this.focusOnCraft(id), () => {}); return; }
    this.setFocusTarget({ kind: 'craft', id });
    const d = this.craftDist ?? 2.0e4;
    if (immediate) this.rig.jumpTo(this.craftAnchor(id), d);
    else this.rig.flyTo(this.craftAnchor(id), d);
    this.onFlight(this.rig.flying);
  }

  // Fly to a body. Choosing the body already in view reframes it at the
  // default distance; choosing the body a flight is already heading for
  // changes nothing.
  focusOn(key: FocusKey): void {
    // On the ground a choice turns the view to the body (the Earth, under
    // the feet, leaves instead); "Fly there" (flyThere) is the way off.
    if (this.groundPhase === 'on') {
      if (key === 'earth') this.leaveGround();
      else this.aimGroundAt(() => this.geoOf(this.states[key]?.r ?? (key === 'sun' ? [0, 0, 0] : null)), () => this.flyToBody(key),
        () => { this.groundFocus = key; this.onFocusChange(key); });
      return;
    }
    this.flyToBody(key);
  }

  // Leave the ground, if on it, and fly to what was last chosen on it, by
  // that kind's own flight. Without a flight (a star), only leave.
  flyThere(): void {
    const fly = this.groundStar ? null : this.groundGoal?.fly;
    this.leaveGround();
    fly?.();
  }
  // Whether what was last chosen on the ground can be flown to: not while
  // a star's plate lies over it.
  get groundCanFly(): boolean { return !this.groundStar && !!this.groundGoal?.fly; }

  private flyToBody(key: FocusKey): void {
    if (this.rig.flying && this.rig.destination.id === `body:${key}`) return;
    const reframe = key === this.focus && this.target === null;
    this.setFocusTarget(null);
    this.focus = key;
    if (!isBary(key)) this.loadSurfaces(key);   // start now: the flight hides the upload
    this.rig.flyTo(this.bodyAnchor(key), this.arrivalDist(key, reframe));
    this.onFlight(this.rig.flying);
    this.onFocusChange(key);
  }

  // The body a rail row or a label is pointed at, or null: its label is
  // drawn at full strength, over the rest.
  setHover(key: FocusKey | null): void { this.labels.setHover(key); }

  // Stop a flight where it is (Escape).
  stopFlight(): void { this.rig.interrupt(); }

  // HOME: back to the view a first visit opens on, the Sun from above the
  // inner planets, flown to (turning on the way), with the zoom the user
  // carried from body to body forgotten.
  home(): void {
    this.userRadii = null;
    this.sunDist = null;
    this.setFocusTarget(null);
    this.focus = 'sun';
    this.rig.flyTo(this.bodyAnchor('sun'), HOME.dist, { az: HOME.az, el: HOME.el });
    this.onFlight(this.rig.flying);
    this.onFocusChange('sun');
  }

  // Stand on the Earth at a place (docs/frontend/camera.md#on-the-ground):
  // a flight down to a kilometre over it, as every move in the app is, then
  // a fade into the ground view, which keeps clear of the atmosphere
  // shell's fog near the ground. Before the first frame (a ?ground= link)
  // the flight is a cut and the view starts black. Already on the ground,
  // the view moves to the new place.
  standAt(p: Place): void {
    const g = (this.groundView ??= this.makeGround());
    g.setPlace(p);
    this.groundFocus = null;
    this.groundGoal = null;
    this.groundStar = null;
    if (this.groundOn) {
      this.groundPhase = 'on';
      this.fadeGoal = 0;
      this.onGround(true);
      return;
    }
    // Toward the equator, where the Sun, the Moon and the planets go, a little up.
    g.look = { azDeg: p.lat < 0 ? 0 : 180, altDeg: 10, fovDeg: 60 };
    this.setFocusTarget(null);
    this.focus = 'earth';
    this.loadSurfaces('earth');
    this.onFocusChange('earth');
    // Before the first frame the view starts black, the black shown now:
    // stepGround shows it only as the fade moves, so one frame would flash.
    if (!this.states.earth) {
      this.fade = this.fadeGoal = 1;
      this.fadeEl.style.opacity = '1';
      this.fadeEl.hidden = false;
    } else this.fadeGoal = 0;
    const up = this.earthFixedDir(g.eyeSite.U, this.clock.snapshot.timeMs);
    this.rig.flyTo(this.groundAnchor, GROUND_ARRIVE_KM, { az: Math.atan2(up[1], up[0]), el: Math.asin(clampUnit(up[2])) });
    this.onFlight(this.rig.flying);
    this.groundPhase = 'descend';
  }

  // A place in the scene's frame (heliocentric ecliptic km) as the Earth's
  // centre sees it, or null before there is one.
  private geoOf(r: readonly number[] | null | undefined): Vec3 | null {
    const e = this.states.earth?.r;
    return r && e ? sub(r as Vec3, e) : null;
  }

  // Where what was last chosen on the ground is in its sky now (the star
  // chosen over it while there is one): azimuth, true altitude and
  // apparent altitude (geometric + refraction), deg. Null off the ground.
  groundTargetSky(): { azDeg: number; trueAltDeg: number; apparentAltDeg: number } | null {
    const g = this.ground, geo = this.groundStar ?? this.groundGoal?.geo();
    return g && geo ? skyOf(g.eyeSite, this.clock.snapshot.timeMs, geo) : null;
  }

  // The one way a choice on the ground is taken, whatever its kind but a
  // star's (aimStar): the view turns to the target's apparent azimuth and
  // altitude, the plate opens (pick) and says when it is below the
  // horizon, and fly is how "Fly there" gets to it. A star's plate open
  // over the last choice is closed. geo: its place as the Earth's centre
  // sees it, now.
  private aimGroundAt(geo: () => Vec3 | null, fly: (() => void) | null, pick: () => void): void {
    const g = this.groundView!, p = geo();
    if (!p) return;
    this.setFocusTarget(null);
    this.groundFocus = null;
    this.groundGoal = { geo, fly };
    this.letStarGo();
    const sky = skyOf(g.eyeSite, this.clock.snapshot.timeMs, p);
    g.aimAt(sky.azDeg, sky.apparentAltDeg);
    pick();
  }

  // A click on the sky: a star (its index in the point layer), or null for
  // empty sky, which on the ground lets a chosen star go.
  private pickStar(index: number | null): void {
    if (this.groundPhase === 'on') {
      if (index !== null) this.aimStar(index, false);
      else this.groundStar = null;
    }
    this.onStarPick(index);
  }

  // A star chosen on the ground, by its direction: its plate lies over the
  // last choice's, which is kept. The view turns to it (turn), or stays
  // where it is (a click on it). A star has no flight.
  private aimStar(index: number, turn: boolean): void {
    const d = this.sky.dir(index, new THREE.Vector3()), geo = starGeo([d.x, -d.z, d.y]);
    this.groundStar = geo;
    if (turn) { const g = this.groundView!, sky = skyOf(g.eyeSite, this.clock.snapshot.timeMs, geo); g.aimAt(sky.azDeg, sky.apparentAltDeg); }
  }
  // A choice on the ground while a star is chosen: the star's plate closes.
  private letStarGo(): void {
    if (!this.groundStar) return;
    this.groundStar = null;
    this.onStarPick(null);
  }

  // Leave the ground (Escape): a fade, then a flight from a kilometre over
  // the place out to the Earth's framing. On the way down, the flight stops
  // where it is, as Escape stops any.
  leaveGround(): void {
    if (this.groundPhase === 'on') { this.groundPhase = 'out'; this.fadeGoal = 1; }
    else if (this.groundPhase === 'descend') { this.groundPhase = 'off'; this.fadeGoal = 0; this.rig.interrupt(); }
    else if (this.groundPhase === 'in') { this.groundPhase = 'off'; this.fadeGoal = 0; this.flyOut(); }
  }

  // The ground view's altitude-azimuth grid (the rail's Sky switch).
  setGroundGrid(on: boolean): void {
    this.groundGrid = on;
    this.groundView?.setGrid(on);
  }

  private makeGround(): GroundView {
    const g = new GroundView(this.scene, this.overlay);
    g.setGrid(this.groundGrid);
    return g;
  }

  private flyOut(): void {
    this.rig.flyTo(this.bodyAnchor('earth'), this.arrivalDist('earth', false));
    this.onFlight(this.rig.flying);
  }

  // Each frame, after the rig: the flight down arriving (or stopped, or
  // turned elsewhere), the fade (a cut with reduced motion), and the switch
  // at black. On the ground, a flight or a jump chosen elsewhere (the rail,
  // FIND, HOME) leaves it the same way, and goes on from over the place.
  private stepGround(dt: number): void {
    const rig = this.rig, there = rig.destination.id === GROUND_ID;
    if (this.groundPhase === 'descend') {
      if (!there || (!rig.flying && rig.dist >= 2 * GROUND_ARRIVE_KM)) { this.groundPhase = 'off'; this.fadeGoal = 0; }   // turned elsewhere, or stopped on the way (Escape, a drag)
      else if (!rig.flying) { this.groundPhase = 'in'; this.fadeGoal = 1; }
    } else if (this.groundPhase === 'in' && !there) { this.groundPhase = 'off'; this.fadeGoal = 0; }
    else if (this.groundPhase === 'on' && !there) { this.groundPhase = 'out'; this.fadeGoal = 1; }
    if (this.fade !== this.fadeGoal) {
      const step = this.reduceMotion.matches ? 1 : dt / GROUND_FADE_S;
      this.fade = this.fade < this.fadeGoal ? Math.min(this.fadeGoal, this.fade + step) : Math.max(this.fadeGoal, this.fade - step);
      this.fadeEl.style.opacity = String(this.fade);
      this.fadeEl.hidden = this.fade === 0;
    }
    if (this.fade === 1 && this.groundPhase === 'in') this.groundSwitch(true);
    else if (this.fade === 1 && this.groundPhase === 'out') this.groundSwitch(false);
  }

  // Into or out of ground mode, at black. In it, the orbit-only layers,
  // the Earth's mesh (its clouds and night lights with it) and its
  // atmosphere shell are hidden, each layer's switch kept; the sky, the
  // Sun, the Moon, the planets and the satellites stay. Out of it, with no
  // flight chosen meanwhile, the camera flies out to the Earth's framing.
  private groundSwitch(on: boolean): void {
    this.groundPhase = on ? 'on' : 'off';
    this.fadeGoal = 0;
    this.orbitOnly.visible = !on;
    this.orbitOverlay.style.display = on ? 'none' : 'contents';
    this.meshes.get('earth')!.visible = !on;
    this.atmospheres.get('earth')!.visible = !on;
    this.groundView!.setVisible(on);
    if (!on) {
      this.setFov(ORBIT_FOV);
      this.groundFocus = null;
      this.groundGoal = null;
      this.groundStar = null;
      if (this.rig.destination.id === GROUND_ID) { this.flyOut(); this.onFocusChange('earth'); }   // framing the Earth, whatever was chosen on the ground
    }
    this.onGround(on);
  }

  // The Earth's body-fixed axes in the ecliptic at a time, worked out once
  // a frame: the frame the Earth's mesh turns with (lighting.ts orient).
  private earthAxesAt = NaN;
  private earthAxes: Vec3[] = [];
  private earthAxesEcl(tMs: number): Vec3[] {
    if (tMs !== this.earthAxesAt) {
      this.earthAxes = (bodyAxesEqj('earth', new Date(tMs)) as Vec3[]).map((a) => eqjToEcl(a) as Vec3);
      this.earthAxesAt = tMs;
    }
    return this.earthAxes;
  }
  // An Earth-fixed direction (ITRF) in the ecliptic, and an Earth-fixed
  // point (ITRF km) in the scene's frame (heliocentric ecliptic km), null
  // before the first frame.
  private earthFixedDir(d: readonly number[], tMs: number): Vec3 {
    const [X, Y, Z] = this.earthAxesEcl(tMs);
    return [0, 1, 2].map((i) => d[0] * X[i] + d[1] * Y[i] + d[2] * Z[i]) as Vec3;
  }
  private earthFixedKm(r: readonly number[], tMs: number): Vec3 | null {
    const e = this.states.earth?.r;
    return e ? add(e, this.earthFixedDir(r, tMs)) : null;
  }

  // A drag on the ground, CSS px: the sky follows the pointer.
  private groundDrag(dx: number, dy: number): void {
    const degPerPx = 180 / Math.PI / this.pxScale;
    this.groundView!.turn(-dx * degPerPx, dy * degPerPx);
  }

  private setFov(deg: number): void {
    if (this.camera.fov === deg) return;
    this.camera.fov = deg;
    this.camera.updateProjectionMatrix();
  }

  // What a refresh needs to come back here (App.tsx keeps it, remember.js):
  // the body, what the camera is on if not the body (an irregular moon, a
  // landing site, a named small body), and the camera about it. About a
  // craft, a satellite or a spacecraft the camera is not kept (they need a
  // mission or a catalogue loaded first): a refresh frames the body instead,
  // the Earth for a satellite.
  viewState(): { focus: FocusKey; on: string | null; cam: { az: number; el: number; dist: number; pan: Vec3 } | null } {
    if (this.restoreOn) return { focus: this.focus, on: this.restoreOn.on, cam: this.restoreOn.cam };   // still waiting to go back to it
    if (this.groundPhase !== 'off') return { focus: 'earth', on: null, cam: null };   // the ground: a refresh frames the Earth
    const { az, el, goalDistance: dist, pan } = this.rig;
    const off = this.focusCraftId !== null || this.focusSat !== null || this.focusProbe !== null;
    const to = this.rig.destination.id;
    // Mid-flight, the camera is between two views: the one it is going to is kept, framed afresh.
    const cam = off || this.rig.flying ? null : { az, el, dist, pan: [...pan] as Vec3 };
    const focus = this.focusSat !== null ? 'earth' : this.focus;
    return { focus, on: off ? null : this.focusSmall ?? (to.startsWith('small:') ? to.slice(6) : null), cam };
  }

  // Put a kept view back, as a cut (a refresh): the body, then what the
  // camera was on and where it was. A named small body may not be loaded
  // yet: the camera waits on its body, and goes to it once it is.
  restoreView(v: { focus: FocusKey; on: string | null; cam: { az: number; el: number; dist: number; pan: Vec3 } | null }): void {
    this.focus = v.focus;
    if (!isBary(v.focus)) this.loadSurfaces(v.focus);
    this.onFocusChange(v.focus);
    this.restoreOn = null;
    if (v.on && this.restoreSmall(v.on, v.cam)) return;
    if (v.on && !v.on.startsWith('irr:') && !(v.on.startsWith('site:') && !this.siteSmallBody(v.on.slice(5)))) this.restoreOn = { on: v.on, cam: v.cam, until: performance.now() + 30e3 };
    const a = this.bodyAnchor(v.focus);
    if (v.cam) { this.rig.restore(a, v.cam); this.rememberZoom(v.cam.dist); }
    else this.rig.jumpTo(a, this.arrivalDist(v.focus, false));
  }
  private restoreOn: { on: string; cam: { az: number; el: number; dist: number; pan: Vec3 } | null; until: number } | null = null;
  private restoreSmall(on: string, cam: { az: number; el: number; dist: number; pan: Vec3 } | null): boolean {
    const irr = on.startsWith('irr:') ? on.slice(4) : null, site = on.startsWith('site:') ? on.slice(5) : null;
    if (irr ? !this.irregulars.has(irr) : site ? !SITE_BY_KEY[site] : !this.smallBodies.body(on)) return false;
    this.setFocusTarget({ kind: 'small', id: on });
    const sb = site ? this.siteSmallBody(site) : null;
    if (sb && !this.smallBodies.body(sb)) return false;
    this.smallBodies.setFocus(irr || (site && !sb) ? null : sb ?? on);
    this.irregulars.setFocus(irr);
    this.sites.setFocus(site);
    const body = site && !sb ? siteBody(SITE_BY_KEY[site]) as BodyKey : null;
    if (body && this.focus !== body) { this.focus = body; this.loadSurfaces(body); this.onFocusChange(body); }
    const a = this.smallAnchor(on);
    if (cam) this.rig.restore(a, cam);
    else this.rig.jumpTo(a, body ? SITE_DIST_KM : Math.max(this.smallRadius(on) * 8, 1));
    this.onSmallPick(on);
    return true;
  }

  private loadSurfaces(key: BodyKey): void {
    // The focus's downloads go first in the load queue (src/browser/loadQueue.ts).
    if (key === this.focus) focusLoads(key);
    if (!this.manifest || !this.unloadedSurfaces.has(key)) return;
    this.unloadedSurfaces.delete(key);
    void this.surfaces.apply(key, this.manifest.bodies[key]!, this.materials.get(key)!, new Date(this.clock.snapshot.timeMs))
      .then(() => { if (key === 'earth') this.earthMapsIn = true; if (key === 'mars') this.marsMapsIn = true; })
      .catch(() => this.unloadedSurfaces.add(key));   // a lost context: load again on the next sighting
  }

  stateOf(key: BodyKey): BodyState | undefined {
    return this.states[key];
  }

  // Whether a body's disc covers a direction seen from the camera (render
  // axes): a star or a constellation's name behind a planet cannot be picked.
  private behindDisc(d: THREE.Vector3): boolean {
    if (this.ground?.belowHorizon(d)) return true;      // under the ground view's horizon
    for (const m of this.meshes.values()) {
      if (!m.visible) continue;
      const c = m.position, along = c.x * d.x + c.y * d.y + c.z * d.z;
      if (along <= 0) continue;
      const r = Math.max(m.scale.x, m.scale.y, m.scale.z);
      if (c.lengthSq() - along * along < r * r) return true;
    }
    return false;
  }

  // Turn the view to a star (its index in the point layer), so it sits
  // above the centre, clear of the body the camera is on (turnTo). Not on a
  // landing site, whose view is turned in the site's frame.
  turnToStar(index: number): void {
    if (this.groundPhase === 'on') { this.aimStar(index, true); return; }
    if (this.siteFrom || this.drawnSiteKey()) return;
    const d = this.sky.dir(index, new THREE.Vector3());
    this.turnTo(d);
  }
  // Turn the view to a direction in render axes, offset as turnToStar's.
  turnTo(dRender: THREE.Vector3): void {
    if (this.ground) { this.ground.lookToward(dRender); return; }   // on the ground: straight at it
    const s: Vec3 = [dRender.x, -dRender.z, dRender.y];          // render to ecliptic axes
    // Tilt the view direction away from the star, towards the ecliptic's
    // south, so the star sits above the centre: by a sixth of the field of
    // view, or by the body's own apparent radius and 3 deg more where it
    // looks larger, up to 0.4 of the field.
    const up: Vec3 = Math.abs(s[2]) > 0.99 ? [1, 0, 0] : [0, 0, 1];
    const k = cross(s, up);
    const kn = norm(k);
    const fov = (this.camera.fov * Math.PI) / 180;
    const R = this.focusCraftId === null && !isBary(this.focus) ? BODY_BY_KEY[this.focus as BodyKey]?.radiusKm ?? 0 : 0;
    const body = Math.asin(Math.min(1, R / Math.max(R, this.rig.goalDistance)));
    const a = -Math.min(0.4 * fov, Math.max(fov / 6, body + (3 * Math.PI) / 180));
    const kk: Vec3 = [k[0] / kn, k[1] / kn, k[2] / kn];
    // Rodrigues: s rotated about kk by a.
    const kxs = cross(kk, s);
    const v = [0, 1, 2].map((i) => s[i] * Math.cos(a) + kxs[i] * Math.sin(a)) as Vec3;
    // The camera sits at -v from the pivot: offset = dist (cos el cos az, cos el sin az, sin el).
    const az = Math.atan2(-v[1], -v[0]), el = Math.asin(clampUnit(-v[2]));
    this.rig.flyTo(this.rig.destination, this.rig.goalDistance, { az, el });
  }

  private attachControls(): void {
    this.overlay.addEventListener('click', this.onOverlayClick);
    // On the ground any drag turns the view, the sky following the pointer.
    attachPointer(this.renderer.domElement, {
      turn: (dAz, dEl) => (this.ground ? this.groundDrag(-dAz / TURN_PER_PX, dEl / TURN_PER_PX) : this.rig.rotate(dAz, dEl)),
      pan: (dx, dy) => (this.ground ? this.groundDrag(dx, dy) : this.panPixels(dx, dy)),
      zoom: (factor) => this.zoomBy(factor),
      click: (x, y, touch) => this.pickAt(x, y, touch),
      hover: (at) => this.sky.hover(at),
      recentre: () => this.recentre(),
    });
    this.container.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('keydown', this.onKey);
  }

  // A click on the sky (client px): a journey's burn node under it (or the
  // journey's selection cleared), else an orbit line, else a star or none.
  // On the ground, where neither is drawn, a star or none.
  private pickAt(clientX: number, clientY: number, touch: boolean): void {
    if (!this.ground && this.journeyLayer.click(clientX, clientY)) return;
    const box = this.renderer.domElement.getBoundingClientRect();
    const key = this.ground ? null : this.orbitLines.pick(clientX - box.left, clientY - box.top, box.width, box.height, this.camera);
    if (key) this.onOrbitPick(key);
    else this.sky.onPick(this.sky.pickAt(clientX - box.left, clientY - box.top, this.camera, box.width, box.height, touch));
  }

  // Pan by a drag of (dx, dy) CSS pixels: the sky moves with the pointer,
  // so the point under it stays under it at the pivot's depth.
  private panPixels(dx: number, dy: number): void {
    if (!dx && !dy) return;
    const h = this.viewH;
    const kmPerPx = (this.camDist * 2 * Math.tan((this.camera.fov * Math.PI) / 360)) / h;
    const m = this.camera.matrixWorld.elements;
    // The camera's right and up (render frame) in the ecliptic: render
    // (x, y, z) is ecliptic (x, z, -y).
    const right: Vec3 = [m[0], -m[2], m[1]], up: Vec3 = [m[4], -m[6], m[5]];
    const k = kmPerPx;
    this.rig.panBy([0, 1, 2].map((i) => (-right[i] * dx + up[i] * dy) * k) as Vec3);
    this.notifyPan();
  }
  // The camera's distance from its pivot last frame, km (dist, or more when
  // it was lifted off the ground).
  private camDist = 1.6e9;

  // A step of the view from a key or the view plate's pad, so turning and
  // zooming need no drag, wheel or pinch (WCAG 2.1.1, 2.5.1, 2.5.7):
  // turn by radians (as a drag would), or zoom by a factor (as the wheel).
  // On the ground, LEFT and UP turn the view left and up.
  turn(dAz: number, dEl: number): void {
    if (this.ground) this.ground.turn((-dAz * 180) / Math.PI, (-dEl * 180) / Math.PI);
    else this.rig.rotate(dAz, dEl);
  }
  zoomStep(factor: number): void { this.zoomBy(factor); }

  // Back onto the focus after a pan (a double-click, C, or the view plate's key).
  recentre(): void {
    this.rig.recentre();
    this.notifyPan();
  }
  get panned(): boolean { return this.rig.panned; }
  onPan: (panned: boolean) => void = () => {};
  private wasPanned = false;
  private notifyPan(): void {
    if (this.rig.panned === this.wasPanned) return;
    this.wasPanned = this.rig.panned;
    this.onPan(this.wasPanned);
  }

  // A guide's tag (pooled in the overlay by guides.ts and magnetic.ts):
  // its plate, from what it shows.
  private onOverlayClick = (e: MouseEvent): void => {
    const el = (e.target as HTMLElement).closest('.guide-tag') as HTMLElement | null;
    if (el) this.onGuidePick({ cls: el.className, text: el.textContent ?? '', title: el.title, focus: this.focus });
  };

  // The wheel takes over from a flight and zooms smoothly; the distance it
  // settles on is remembered for the next body (arrivalDist). It is heard on
  // the whole sky, labels included (they sit over the canvas).
  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.zoomBy(wheelZoom(e));
  };

  // Zoom by a factor (the wheel, a pinch), within the target's limits, and
  // remember the distance for the next body (arrivalDist).
  private zoomBy(factor: number): void {
    if (this.ground) { this.ground.zoom(factor); return; }   // the field of view
    this.rig.zoom(factor, this.minZoom(), 2.0e10);
    this.rememberZoom(this.rig.goalDistance);
  }
  private minZoom(): number {
    const craft = this.focusCraftId !== null, focus = this.focus;
    const small = this.focusSmall, sat = this.focusSat !== null || this.focusProbe !== null;
    return craft ? 0.05 : sat ? 0.02 : small ? this.smallRadius(small) * 1.2 : isBary(focus) ? 1 : maxRadiusKm(focus) * 1.2;
  }
  private rememberZoom(goal: number): void {
    const craft = this.focusCraftId !== null, focus = this.focus;
    const small = this.focusSmall, sat = this.focusSat !== null || this.focusProbe !== null;
    if (craft) this.craftDist = goal;
    else if (this.focusProbe !== null) this.probeDist = goal;
    else if (sat) this.satDist = goal;
    else if (small) { /* a small body's zoom is its own */ }
    else if (focus === 'sun') this.sunDist = goal;
    else if (!isBary(focus)) this.userRadii = goal / BODY_BY_KEY[focus].radiusKm;
  }

  private onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape' || !this.rig.flying) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    this.rig.interrupt();
    e.preventDefault();               // handled: the app does not also close the console
  };

  private resize(): void {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    if (!w || !h) return;
    // The overlay fills the sky (inset 0), so its label layers share the size.
    this.view.set(w, h);
    this.labels.measure();
    this.renderer.setSize(w, h, false);
    this.renderer.getDrawingBufferSize(this.buffer);
    this.post.setSize(this.buffer.x, this.buffer.y, this.renderer.getPixelRatio());
    this.applyScale();
    this.camera.aspect = w / h;
    this.applyInset();
  }

  // The point layers' sizes for the renderer's pixel ratio, which the
  // adaptive render scale steps (frame): the stars', small bodies' and
  // satellites' widths stay the same in CSS pixels, and the irregular
  // moons' points are sized in render pixels.
  private applyScale(): void {
    const ratio = this.renderer.getPixelRatio();
    if (this.starPoints) setStarScale(this.starPoints, this.scale.max, ratio);
    this.smallBodies.setScale(this.scale.max, ratio);
    this.satellites.setScale(this.scale.max, ratio);
    this.irregulars.setScale(ratio);
  }

  // The near plane: a tenth of the camera's distance from its pivot,
  // between 1 m and 1 km. Following a craft from 50 m, its lines then run
  // up to and through it rather than stopping a kilometre short. The
  // logarithmic depth buffer writes log2(1 + w) / log2(far + 1), which
  // does not depend on the near plane, so moving it costs no depth
  // precision anywhere: it only decides what is clipped.
  private fitNear(distKm: number): void {
    this.setNear(Math.min(NEAR_MAX, Math.max(NEAR_MIN, (NEAR_SHARE * distKm) / UNIT_KM)));
  }
  private setNear(near: number): void {
    if (near === this.camera.near) return;
    this.camera.near = near;
    this.camera.updateProjectionMatrix();
  }

  // Shift the projection so the pivot sits in the middle of the uncovered
  // part of the sky.
  private applyInset(): void {
    const w = this.viewW, h = this.viewH;
    if (this.inset > 0.5 || this.insetBottom > 0.5) this.camera.setViewOffset(w, h, this.inset / 2, this.insetBottom / 2, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
  }

  // The camera moved out of any body it is inside (surfaceClamp.js), or null.
  private aboveGround(cam: Vec3, date: Date): Vec3 | null {
    for (const b of BODIES) {
      if (b.key === 'sun') continue;
      const st = this.states[b.key];
      if (!st) continue;
      const r = b.radiiKm, d = Math.hypot(cam[0] - st.r[0], cam[1] - st.r[1], cam[2] - st.r[2]);
      if (d > Math.max(r[0], r[1], r[2]) + 0.01) continue;
      const axes = (bodyAxesEqj(b.key, date) as Vec3[]).map((a) => eqjToEcl(a) as Vec3);
      const out = clampAboveSurface(cam, st.r, axes, r, 0.005) as Vec3 | null;
      if (out) return out;
    }
    return null;
  }

  // Give orbits and distances about the Sun's centre or the SSB (orbitLines.ts).
  setFrame(frame: Frame): void { this.orbitLines.setFrame(frame); }
  get refFrame(): Frame { return this.orbitLines.frame; }

  private frame = (now: number): void => {
    this.raf = requestAnimationFrame(this.frame);
    // Paused (the plotting table covers the sky) or charting: the clock and
    // the mission run on, the sky is not drawn, and the render-scale budget
    // sees no frame. The chart draws itself, and the maps keep uploading.
    if (this.paused || this.chart) {
      this.clock.tick((now - this.lastFrame) / 1000);
      this.lastFrame = now;
      this.onFrame(this.clock.snapshot.timeMs, this.clock.snapshot.jumps);
      if (this.chart && !this.paused) { this.uploader.step(); this.chart(now); }
      return;
    }
    this.uploader.step();
    const dtReal = Math.min(0.1, Math.max(0, (now - this.lastFrame) / 1000));
    this.stepView(now, dtReal);
    this.clock.tick((now - this.lastFrame) / 1000);
    this.lastFrame = now;
    const tMs = this.clock.snapshot.timeMs;
    const date = new Date(tMs);
    this.onFrame(tMs, this.clock.snapshot.jumps);
    const crafts = this.craftSource();
    this.lastCrafts = crafts;
    this.updateStates(tMs, date);
    if (!this.ground) this.orbitLines.update(tMs, now, this.focusCraftId === null && !isBary(this.focus) ? this.focus as BodyKey : null);
    const pose = this.cameraPose(dtReal, tMs, date);
    const sunPos = this.positionBodies(pose.cam, tMs, date);
    this.updateLayers({
      ...pose, now, dtReal, tMs, date, crafts, sunPos, inv: 1 / this.renderer.toneMappingExposure,
      // A barycentre has no surface, axis or pulls of its own: no focus for the guides.
      focus: this.focusCraftId === null && !isBary(this.focus) ? this.focus as BodyKey : null,
      system: this.focusCraftId === null ? systemOf(this.focus) : null,
    });
  };

  // The render scale's step (when frames run long or short again) and the
  // view's centre easing towards the panels' insets.
  private stepView(now: number, dtReal: number): void {
    const ratio = this.scale.frame(now, now - this.lastFrame);
    if (ratio !== null) { this.renderer.setPixelRatio(ratio); this.resize(); }
    if (this.inset !== this.insetGoal || this.insetBottom !== this.insetBottomGoal) {
      const reduced = this.reduceMotion.matches;
      const ease = (x: number, goal: number) => reduced || Math.abs(x - goal) < 0.5 ? goal : x + (goal - x) * (1 - Math.exp(-dtReal / 0.08));
      this.inset = ease(this.inset, this.insetGoal);
      this.insetBottom = ease(this.insetBottom, this.insetBottomGoal);
      this.applyInset();
    }
  }

  // Every body's and barycentre's state now (heliocentric ecliptic km),
  // and the Earth's clouds and Mars's dust for the time.
  private updateStates(tMs: number, date: Date): void {
    for (const b of BODIES) {
      if (isPlanetMoon(b.key)) continue;                // with its planet
      if (SYSTEMS.has(b.key)) Object.assign(this.states, systemStates(b.key, date));
      else this.states[b.key] = bodyState(b.key, date);
    }
    // The other barycentres (the planet systems' came with them).
    this.states.ssb = baryState('ssb', date);
    this.states.emb = baryState('emb', date);
    // The day's clouds (16 MB from NASA GIBS) once the Earth's own maps are
    // in: before them, the mosaic took the link from the Earth's maps.
    if (this.earthResolved && this.earthMapsIn) this.dailyEarth.update(tMs, this.clock.snapshot.playing ? this.clock.snapshot.rate : 0);
    // Mars's dust for the sol (7 kB a sol), once its maps are in.
    if (this.marsMapsIn) this.marsDust.update(tMs, this.clock.snapshot.playing ? this.clock.snapshot.rate : 0);
  }

  // The camera now (heliocentric ecliptic km): its pivot (cameraRig.ts),
  // its offset from it (in a landing site's own frame there) and the up it
  // eases to, kept above the ground, or on the ground the ground view's
  // eye; the near plane, and the moons' tables for the systems in view.
  private cameraPose(dtReal: number, tMs: number, date: Date): { cam: Vec3; offset: Vec3; upGoal: Vec3; pivot: Vec3; dist: number } {
    // A kept view on a named small body, once the named ones have loaded
    // (restoreView); given up after 30 s, or when the user has chosen
    // something else meanwhile.
    if (this.restoreOn) {
      const r = this.restoreOn;
      if (performance.now() > r.until || this.rig.target.id !== `body:${this.focus}` || this.rig.flying) this.restoreOn = null;
      else if (this.smallBodies.body(r.on.startsWith('site:') ? this.siteSmallBody(r.on.slice(5)) ?? '' : r.on)) { this.restoreOn = null; this.restoreSmall(r.on, r.cam); }
    }
    if (this.sunViewPending && this.focus !== 'sun') {
      const v = sunwardView(this.states[this.focus].r, this.sunViewPhase, 0.15);
      this.rig.az = v.az; this.rig.el = v.el;
      this.sunViewPending = false;
    }
    // Camera position in km (ecliptic): about the pivot (cameraRig.ts). A
    // followed craft that is gone hands the camera back to the focus body.
    if (!this.rig.update(dtReal)) {
      // A craft gone, or a satellite SGP4 can no longer place; a small body
      // stays the target, as before.
      if (this.target?.kind !== 'small') this.setFocusTarget(null);
      this.onFocusChange(this.focus);   // the app stops showing FOLLOW
      this.rig.flyTo(this.bodyAnchor(this.focus), this.arrivalDist(this.focus, false));
      this.rig.update(0);
    }
    this.notifyPan();                   // a flight clears a pan
    this.stepGround(dtReal);
    const f = this.rig.pivot;
    const ground = this.ground;
    if (ground) {
      // On the ground the eye stands at the place, carried round by the
      // Earth (groundView.ts), and updateLayers aims it. The rig waits a
      // kilometre over the place looking down, so a flight chosen from
      // here starts there.
      const cam = this.earthFixedKm(ground.eyeSite.r, tMs)!;
      const up = this.earthFixedDir(ground.eyeSite.U, tMs);
      this.rig.az = Math.atan2(up[1], up[0]);
      this.rig.el = Math.asin(clampUnit(up[2]));
      this.setNear(GROUND_NEAR);
      this.wantTables(cam, tMs);
      return { cam, offset: [0, 0, 0], upGoal: up, pivot: f, dist: this.rig.dist };
    }
    // About a landing site the camera turns in the site's own frame (east,
    // north, up), so it stays over the ground as the Moon turns; flying
    // there, its direction turns onto that framing as the flight goes.
    const siteKey = this.drawnSiteKey();
    const sitePlace = siteKey ? this.sitePlace(siteBody(SITE_BY_KEY[siteKey])) : null;
    let offset: Vec3, upGoal: Vec3 = [0, 0, 1];
    if (siteKey && sitePlace) {
      const fr = siteFrame(SITE_BY_KEY[siteKey], sitePlace.r, sitePlace.axes);
      // A flight there that ended or was stopped (Escape, a drag): the
      // turn about the site carries on from where the camera is.
      if (this.siteFrom && !this.rig.flying) {
        const o = this.offsetDir;
        this.rig.az = Math.atan2(dot(o, fr.N), dot(o, fr.E));
        this.rig.el = Math.asin(clampUnit(dot(o, fr.U)));
        this.siteFrom = null;
      }
      if (this.rig.el < SITE_EL_MIN) this.rig.el = SITE_EL_MIN;
      const { az, el, dist } = this.rig, ce = Math.cos(el);
      let d = [0, 1, 2].map((i) => ce * Math.cos(az) * fr.E[i] + ce * Math.sin(az) * fr.N[i] + Math.sin(el) * fr.U[i]) as Vec3;
      if (this.siteFrom) d = slerp(this.siteFrom, d, this.rig.progress);
      offset = [dist * d[0], dist * d[1], dist * d[2]];
      upGoal = fr.U;
    } else {
      const { az, el, dist } = this.rig, ce = Math.cos(el);
      offset = [dist * ce * Math.cos(az), dist * ce * Math.sin(az), dist * Math.sin(el)];
    }
    let cam = add(f, offset);
    // Turning about a craft near the ground can take the camera under it:
    // it is kept 5 m above the surface, still looking at the pivot.
    const lifted = this.aboveGround(cam, date);
    if (lifted) { cam = lifted; offset = sub(cam, f); }
    this.camDist = norm(offset);
    this.fitNear(this.camDist);
    this.wantTables(cam, tMs);
    return { cam, offset, upGoal, pivot: f, dist: this.rig.dist };
  }

  // The moons' tables for the focused system and those near the camera.
  private wantTables(cam: Vec3, tMs: number): void {
    const sys = this.focusCraftId === null ? systemOf(this.focus) : null;
    for (const p of SYSTEMS) {
      const r = this.states[p].r;
      if (p === sys || Math.hypot(r[0] - cam[0], r[1] - cam[1], r[2] - cam[2]) < MOON_TABLE_RANGE_KM) {
        wantMoonTables(p, ttSeconds(tMs), MOON_LINE_DAYS[p]);
      }
    }
  }

  // Every body, barycentre and orbit line at its render position about the
  // camera, lit; returns the Sun's.
  private positionBodies(cam: Vec3, tMs: number, date: Date): THREE.Vector3 {
    for (const b of BODIES) {
      toRender(sub(this.states[b.key].r, cam), this.meshes.get(b.key)!.position);
    }
    for (const b of BARYS) toRender(sub(this.states[b.key].r, cam), this.baryPos.get(b.key)!);
    if (this.orbitLines.frame === 'ssb') toRender(sub(ssbForLines(date), cam), this.ssbLinePos);
    const sunPos = this.meshes.get('sun')!.position;
    const ground = this.ground;
    if (!ground) {
      this.updateLighting(sunPos, cam, date);
      this.orbitLines.place(tMs, this.meshes, this.ssbLinePos);
      return sunPos;
    }
    // On the ground each body and barycentre is drawn where the air puts
    // it (air.ts): turned toward the zenith by refraction at its true
    // altitude, the observer's numbers. The light stays where it truly is:
    // the bodies are lit by the Sun's true place, and the Earth (hidden,
    // and the one body not lifted) stands for the lighting where the
    // Moon's lift puts it, so its shadow falls on the drawn Moon as on the
    // true one (a lunar eclipse low in the sky).
    const up = toRender(this.earthFixedDir(ground.eyeSite.U, tMs), this.zenith).normalize();
    this.sunTrue.copy(sunPos);
    const moon = this.meshes.get('moon')!.position, earth = this.meshes.get('earth')!.position;
    this.moonLift.copy(moon).negate();
    for (const [key, m] of this.meshes) if (key !== 'earth') airLift(m.position, up, m.position);
    for (const p of this.baryPos.values()) airLift(p, up, p);
    this.moonLift.add(moon);
    earth.add(this.moonLift);
    this.updateLighting(this.sunTrue, cam, date);
    earth.sub(this.moonLift);
    return sunPos;
  }

  // On the ground with the Sun up (its true altitude 0 or more), only the
  // Sun, the Moon and the planets brighter than DAY_MAG after extinction
  // at their apparent altitude show: the rest's markers and names are
  // hidden. Planets' magnitudes are astronomy-engine's, worked out again
  // after an hour of sim time.
  private updateDaySky(ground: GroundView, tMs: number): void {
    this.dayHidden.clear();
    if (ground.sunAltDeg < 0) return;
    if (!(Math.abs(tMs - this.planetMagsAt) < 3600e3)) {
      const date = new Date(tMs);
      for (const [key, body] of Object.entries(PLANET_BODY) as [BodyKey, AeBody][]) this.planetMags.set(key, Illumination(body, date).mag);
      this.planetMagsAt = tMs;
    }
    for (const b of BODIES) {
      if (b.key === 'sun' || b.key === 'moon') continue;
      const mag = this.planetMags.get(b.key), p = this.meshes.get(b.key)!.position;
      const alt = Math.asin(clampUnit(p.dot(this.zenith) / p.length())) * 180 / Math.PI;
      if (mag === undefined || !(mag + extinctionMag(alt) < DAY_MAG)) this.dayHidden.add(b.key);
    }
    for (const b of BARYS) this.dayHidden.add(b.key);
  }

  // The camera turned, and every layer drawn and labelled for the frame.
  private updateLayers(f: FrameContext): void {
    const { tMs, date, now, dtReal, cam, crafts, sunPos, inv } = f;
    // On the ground the camera takes the ground view's look and field of
    // view, and the orbit-only layers, hidden, are not worked out.
    const ground = this.ground;
    if (ground) {
      this.camera.quaternion.copy(ground.pose(this.meshes.get('earth')!).quaternion);
      this.setFov(ground.look.fovDeg);
    }
    this.pxScale = pxPerRad(this.camera.fov, this.viewH);
    if (ground) {
      this.spacecraft.modelled = false;
      this.camera.updateMatrixWorld();
      // The sky's light by the Sun's true altitude, the stars it leaves,
      // and the air in the sky's layers, the satellites and the craft.
      this.skyLeft = ground.setSun(this.sunTrue);
      this.updateDaySky(ground, tMs);
      this.sky.setAir(this.zenith);
      if (this.stars) setAir(this.stars.material as THREE.ShaderMaterial, this.zenith);
      this.satellites.setAir(this.zenith, this.belowGround);
      this.spacecraft.setAir(this.zenith);
    } else {
      this.skyLeft = 1;
      this.sky.setAir(null);
      if (this.stars) setAir(this.stars.material as THREE.ShaderMaterial, null);
      this.satellites.setAir(null);
      this.spacecraft.setAir(null);
      this.craftLayer.setView(this.pxScale);
      const probe = this.focusProbe !== null ? this.spacecraft.modelPose(tMs) : null;
      this.craftLayer.place(crafts, cam, UNIT_KM, { sunEcl: this.states.sun.r as Vec3, earthEcl: this.states.earth.r as Vec3 }, probe ? [probe] : []);
      this.spacecraft.modelled = probe !== null && this.craftLayer.shownKey(probe.key);
      const journey = this.journeySource();
      this.journeyLayer.place(journey, this.journeyCentral, cam, UNIT_KM, f.dist);

      this.easeUp(f.upGoal, f.offset, dtReal);
      this.camera.up.copy(this.viewUp);
      this.camera.lookAt(toRender([-f.offset[0], -f.offset[1], -f.offset[2]], this.tmp));
      this.camera.updateMatrixWorld();
    }
    this.updateGlare(sunPos, cam, now);
    this.updateAdaptation(dtReal, sunPos);
    // Stars twinkle only seen through the Earth's lower atmosphere.
    if (this.starPoints) {
      // Height above the Earth's ellipsoid under the camera (its radius at
      // the camera's geocentric latitude): the turbulence fades over 10 km,
      // so the mean radius (7 km under the equator) would not do.
      const rel = sub(cam, this.states.earth.r);
      const d = norm(rel), up = toRender(rel, this.tmp2).normalize();
      const te = (this.materials.get('earth')!.uniforms.toBody.value as THREE.Matrix3).elements;
      const sinLat = te[2] * up.x + te[5] * up.y + te[8] * up.z, [a, , c] = BODY_BY_KEY.earth.radiiKm;
      const hKm = d - (a * c) / Math.hypot(c * Math.sqrt(1 - sinLat * sinLat), a * sinLat);
      setStarTwinkle(this.starPoints, hKm < 30 ? hKm : null, hKm < 30 ? up : null,
        now / 1000, this.reduceMotion.matches);
    }
    if (!ground) {
      this.smallBodies.update(tMs, cam, inv, this.adapt);
      this.irregulars.update(tMs, cam, (p: IrregularPlanet) => this.states[p].r, inv, f.system);
      // A focused asteroid, comet or irregular moon in a body's shadow.
      for (const fm of [this.smallBodies.focusSphere, this.irregulars.focusSphere]) {
        if (fm) this.lighting.shadowOn(fm.material as THREE.ShaderMaterial, fm.position, Math.max(fm.scale.x, fm.scale.y, fm.scale.z), this.meshes.get('sun')!.position);
      }
    }
    this.satellites.setView(this.pxScale);
    this.satellites.craftLit = this.craftLayer.modelsLit;
    this.satellites.update(tMs, cam, this.states.earth.r, inv, this.adapt * this.skyLeft, this.states.moon.r);
    this.groundTrack.update(tMs, this.meshes.get('earth'), inv);
    this.spacecraft.update(tMs, cam, inv);
    if (!ground) {
      this.guides.update({ camera: this.camera, states: this.states, cam, meshes: this.meshes, materials: this.materials,
        focus: f.focus, width: this.viewW, height: this.viewH, level: inv, date, pivot: f.pivot });
      this.guides.render(this.renderer);
      this.magnetic.update({ camera: this.camera, meshes: this.meshes, materials: this.materials,
        focus: f.focus, width: this.viewW, height: this.viewH, level: inv, date, running: this.clock.snapshot.playing });
      this.smallBodies.renderHaze(this.renderer, this.camera);
    }
    // Each atmosphere's view table, from where the camera is now.
    for (const shell of this.atmospheres.values()) {
      if (shell.visible) renderViewTable(this.renderer, shell, this.camera, shell.position, shell.userData.sunDir, UNIT_KM);
    }
    this.surfacePatch.update(ground ? null : SurfacePatch.nearest(this.meshes, (k) => k === 'sun'));
    this.sky.update(this.camera, this.viewW, this.viewH, inv, this.adapt * this.skyLeft);
    ground?.draw(this.viewW, inv);
    this.post.render(this.renderer, this.scene, this.camera);
    this.labels.place({ meshes: this.meshes, baryPos: this.baryPos, camera: this.camera, w: this.viewW, h: this.viewH, pxPerRad: this.pxScale, focus: this.groundFocus ?? this.focus, onBody: this.target === null,
      hide: ground ? (p, key) => ground.belowHorizon(p) || this.dayHidden.has(key) : undefined });
    this.requestVisibleSurfaces();
    const { w, h } = this.view;
    if (!ground) this.craftLayer.label(crafts, cam, UNIT_KM, this.camera, w, h);
    this.spacecraft.label(this.camera, w, h, ground ? (p) => ground.belowHorizon(p) : undefined);
    this.sites.update(cam, (b) => (this.states[b as BodyKey]?.r as Vec3 | undefined) ?? null, this.sitePlace, this.camera, w, h);
    if (!ground) this.journeyLayer.label(this.journeyCentral, cam, UNIT_KM, this.camera, w, h);
    ground?.label(this.camera, w, h);
  }

  // Turn the camera's up towards `goal` (ecliptic): at once with reduced
  // motion, else over about a quarter second. Opposite ups (from ecliptic
  // north to a site near the south pole) turn about the line of sight, as
  // a roll. Also keeps offsetDir, the camera's direction from its pivot.
  private easeUp(goal: Vec3, offset: Vec3, dt: number): void {
    const n = norm(offset);
    if (n > 0) this.offsetDir = [offset[0] / n, offset[1] / n, offset[2] / n];
    const g = toRender(goal, this.tmp2).normalize();
    const angle = this.viewUp.angleTo(g);
    if (angle < 1e-6) return;
    const reduced = this.reduceMotion.matches;
    const axis = new THREE.Vector3().crossVectors(this.viewUp, g);
    if (axis.lengthSq() < 1e-12) toRender([-offset[0], -offset[1], -offset[2]], axis);
    this.viewUp.applyAxisAngle(axis.normalize(), reduced ? angle : angle * (1 - Math.exp(-dt / 0.25)));
  }

  // The Sun's glare: its strength follows the sunlight at the camera and
  // the part of the disc that no body hides (the eclipse overlap again).
  private updateGlare(sunPos: THREE.Vector3, cam: Vec3, now: number): void {
    const dSun = sunPos.length();
    const a = Math.asin(Math.min(1, SUN_RADIUS_KM / UNIT_KM / dSun));
    let visible = 1;
    for (const b of BODIES) {
      if (b.key === 'sun' || visible === 0) continue;
      const m = this.meshes.get(b.key)!;
      if (!m.visible) continue;                        // the Earth, under the ground view
      const p = m.position;
      const d = p.length();
      if (d >= dSun || p.dot(sunPos) <= 0) continue;
      const beta = Math.asin(Math.min(1, b.radiusKm / UNIT_KM / d));
      const c = Math.acos(clampUnit(p.dot(sunPos) / (d * dSun)));
      visible *= visibleFraction(a, beta, c);
    }
    // On the ground the horizon hides the Sun's disc as it sets.
    if (this.ground) visible *= this.ground.shareAbove(sunPos, a);
    const dCamAu = norm(cam) / AU_KM;
    this.renderer.getDrawingBufferSize(this.buffer);
    this.glare.update(this.camera, sunPos, SUN_RADIUS_KM / UNIT_KM, 1 / (dCamAu * dCamAu), visible, this.buffer, now / 1000);
    this.sunVisible = visible;
  }

  // The eye's adaptation, the sky's honest motion (docs/frontend/lighting.md#stars):
  // faint stars and the Milky Way fade when bright light is in view (the
  // Sun near the centre, lit discs by their share of the view and phase)
  // and return in the dark: quickly toward light (0.3 s), slowly back (2 s).
  private updateAdaptation(dt: number, sunPos: THREE.Vector3): void {
    const fwd = this.tmp.set(0, 0, -1).transformDirection(this.camera.matrixWorld);
    const cosSun = fwd.dot(sunPos) / sunPos.length();
    const thetaSun = (Math.acos(clampUnit(cosSun)) * 180) / Math.PI;
    // The Sun's disc in frame would blind an eye to faint stars outright;
    // it is tempered to a third so the overview keeps a sky.
    let light = 0.35 * this.sunVisible * Math.max(0, Math.min(1, (35 - thetaSun) / 20));
    const h = this.viewH, w = this.viewW;
    for (const b of BODIES) {
      if (b.key === 'sun') continue;
      const m = this.meshes.get(b.key)!;
      if (!m.visible || this.ground?.belowHorizon(m.position)) continue;
      const p = m.position;
      const d = p.length();
      const ndc = this.tmp2.copy(p).project(this.camera);
      if (ndc.z > 1 || ndc.z < -1 || Math.abs(ndc.x) > 1.5 || Math.abs(ndc.y) > 1.5) continue;
      const rPx = (b.radiusKm / UNIT_KM / d) * this.pxScale;
      const share = Math.min(1, (Math.PI * rPx * rPx) / (w * h));
      if (share < 1e-3) continue;
      const toSun = this.tmp2.copy(sunPos).sub(p).normalize();
      const lit = 0.5 * (1 - toSun.dot(p) / d);             // fraction of the disc lit, seen from here
      light += share * lit * 2;
    }
    const target = 1 / (1 + 4 * light);
    const tau = target < this.adapt ? 0.3 : 2.0;
    this.adapt += (target - this.adapt) * (1 - Math.exp(-dt / tau));
    // On the ground the sky's own light dims them too (skyLeft).
    if (this.starPoints) (this.starPoints.material as THREE.ShaderMaterial).uniforms.visibility.value = this.adapt * this.skyLeft;
    if (this.stars) (this.stars.material as THREE.ShaderMaterial).uniforms.visibility.value = this.adapt * this.skyLeft;
  }

  // Per-body sunlight and shadow casters (lighting.ts), and the camera's exposure.
  private updateLighting(sunPos: THREE.Vector3, cam: Vec3, date: Date): void {
    const L = this.lighting;
    L.orient(date);
    for (const [key, m] of this.materials) {
      const entry = this.manifest?.bodies[key];
      // Earth's month swaps only while Earth is seen and time runs under a
      // week a second: at a year a second the month changed every few
      // frames and the 78 MB maps were fetched and uploaded without end.
      if (entry?.dayMonthly && !this.unloadedSurfaces.has(key) && this.earthResolved && Math.abs(this.clock.snapshot.rate) <= 7 * 86400) {
        void this.surfaces.updateDay(key, entry, m, date).catch(() => {});
      }
    }
    L.light(this.states, sunPos);
    // Meter for sunlight where the camera is (no closer than 0.2 AU, so the
    // view from beside the Sun is not exposed for its photosphere).
    const dCamAu = Math.max(0.2, norm(cam) / AU_KM);
    this.renderer.toneMappingExposure = EXPOSURE_1AU * EXPOSURE_GAIN * dCamAu * dCamAu;
    const inv = 1 / this.renderer.toneMappingExposure;
    for (const m of this.materials.values()) m.uniforms.invExposure.value = inv;
    // Drawings at a display level (orbit lines, craft lines, the star
    // background) are divided by the exposure the output pass applies.
    this.post.exposure = this.renderer.toneMappingExposure;
    this.orbitLines.setLevel(inv);
    this.craftLayer.setLevel(inv);
    this.journeyLayer?.setLevel(inv);
    if (this.stars) (this.stars.material as THREE.ShaderMaterial).uniforms.level.value = inv;
    if (this.starPoints) (this.starPoints.material as THREE.ShaderMaterial).uniforms.level.value = inv;

    for (const [key, shell] of this.atmospheres) L.atmosphere(key, shell, sunPos);
    if (this.rings) L.saturnRings(this.rings, sunPos);
    if (this.planetRings.length) L.planetRings(this.planetRings, sunPos, date, (2 * Math.tan((this.camera.fov * Math.PI) / 360)) / Math.max(1, this.renderer.domElement.height));
  }

  // The Sun seen from a point in the scene's frame (km): lighting.ts.
  sunlightAt(r: readonly number[]): { nu: number; by: string | null; state: 'lit' | 'penumbra' | 'umbra' } { return this.lighting.sunlightAt(this.states, r); }

  // A body's maps load the first time its disc is more than a few pixels
  // across where its label was placed this frame, so GPU memory goes only
  // to what is seen; not for a body only glimpsed in a flight (the Moon,
  // leaving the Earth for Mars: 37 MB): the flight's goal loads from its
  // start. The day's clouds wait for the Earth to be seen.
  private requestVisibleSurfaces(): void {
    for (const [key, radiusPx] of this.labels.seen) {
      if (key === 'earth') this.earthResolved = radiusPx > 3;
      if (radiusPx > 3 && (!this.rig.flying || key === this.focus)) this.loadSurfaces(key);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.probeTicket++;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onKey);
    this.container.removeEventListener('wheel', this.onWheel);
    this.overlay.removeEventListener('click', this.onOverlayClick);
    this.resizeObserver.disconnect();
    this.groundView?.dispose();
    this.fadeEl.remove();
    this.orbitOverlay.remove();
    this.craftLayer.dispose();
    this.surfacePatch.dispose();
    this.journeyLayer.dispose();
    this.smallBodies.dispose();
    this.irregulars.dispose();
    this.sites.dispose();
    this.satellites.dispose();
    this.groundTrack.dispose();
    this.spacecraft.dispose();
    this.guides.dispose();
    this.magnetic.dispose();
    this.sky.dispose();
    this.labels.dispose();
    // What is left in the scene (the bodies, their materials and maps, the
    // orbit lines, rings, stars and atmospheres; a second dispose of what a
    // layer freed is harmless), the maps the loader holds, then the context
    // itself rather than whenever the canvas is collected.
    disposeTree(this.scene);
    this.surfaces.dispose();
    this.post.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}

