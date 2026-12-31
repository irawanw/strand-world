/* labPlots.ts - the HABITAT LAB plot PRESETS (docs/G13_HABITAT.md 3b, 4 / H0).
 * Purpose: the plot the lab cuts out of the island is DATA, not a constant. A new
 * terrain type gets its own 10 x 10 m square by adding a preset here - centre,
 * size, fade, camera field of view and the five views - with no code edit, because
 * this meadow slope is one example composition and more will come (3b).
 * Selection: `?habitatLab=1&plot=<name>`; an absent or unknown name falls back to
 * `LAB_PLOT_DEFAULT`.
 *
 * How a preset is measured (do not invent numbers):
 *   node tools/hab_plot.mjs --centre <x>,<z> --size 10 --scan 120 --step 4
 * scores candidate squares on the shipped DEM field (seed 7) for slope, relief,
 * hollow and lip; then re-run tools/demField.mjs at each view's stand to get its
 * `groundY`, and read the curvature grid for the fall direction (the yaw that
 * looks up the slope is the one whose forward = (-sin yaw, -cos yaw) points at
 * the high corner). `tools/lab_cams.mjs` prints the same rows for the flower lab.
 *
 * Invariants:
 * - every field is a named number with a unit in its comment; the lab code holds
 *   no literals except math constants (0, 1, 0.5, pi) - 3b's hard rule;
 * - `groundY` is the measured ground at the stand, `eyeM` is the eye ABOVE it, so
 *   a re-survey changes one field and the camera stays glued to the ground;
 * - `yawRad` 0 looks toward -Z; `pitchRad` is +up;
 * - the fade is a smoothstep from `plotEdgeM` to `plotEdgeM + fadeOutM`, so the
 *   plot never ends on a line (the no-pop rule).
 * How to change safely: copy a preset, re-measure, add it to LAB_PLOT_DEFAULT
 * only if it should be the plot a bare `?habitatLab=1` opens. Every number has a
 * row in docs/TUNING.md. */

/** One lab camera: the stand it sits at, the measured ground there, the eye above
 * it, where it looks, and the vertical field of view it is judged at. */
export interface HabitatLabView {
  /** stand, world metres */
  readonly xM: number;
  readonly zM: number;
  /** ground height at the stand, metres, measured on the same field the mesh bakes */
  readonly groundY: number;
  /** eye height above that ground, metres */
  readonly eyeM: number;
  /** radians, 0 looks toward -Z */
  readonly yawRad: number;
  /** radians, positive looks up */
  readonly pitchRad: number;
  /** vertical field of view this view is judged at, degrees */
  readonly fovDeg: number;
  /** what the view is for, so a sheet can label itself */
  readonly note: string;
}

export interface HabitatLabPlot {
  /** the composition this square was measured with. Defaults to the plot's own
   * name, which is the safe case: a preset wears the habitat it was cut for. Set
   * it when ONE composition is being judged on a second landform, so the numbers
   * stay in one file and the second square brings its own ground. */
  readonly compositionName?: string;
  /** plot centre, world metres */
  readonly centreX: number;
  readonly centreZ: number;
  /** the square is sizeM x sizeM */
  readonly sizeM: number;
  /** half of sizeM, named so the fade code holds no literal */
  readonly halfSizeM: number;
  /** the plot boundary from the centre, metres (= halfSizeM; named for the fade) */
  readonly plotEdgeM: number;
  /** the fade band OUTSIDE the boundary: weight 1 -> 0 across this width, metres */
  readonly fadeOutM: number;
  /** the still day every lab camera shares (fraction of the day, and wind m/s) */
  readonly timeOfDay: number;
  readonly windMps: number;
  /** the view a bare setView()/boot opens */
  readonly defaultView: string;
  /** the vertical fov a boot uses when no view has been picked yet, degrees */
  readonly bootFovDeg: number;
  /** the clamp a URL-provided fov is forced into, degrees */
  readonly fovMinDeg: number;
  readonly fovMaxDeg: number;
  readonly views: Readonly<Record<string, HabitatLabView>>;
}

/** The seed-7 meadow slope: mean slope 15.1 deg (the 10-20 band), moisture 0.72,
 * the CONVEX brow (+0.089 curvature) at the high NW corner and the CONCAVE
 * hollow (-0.186) at the low SE foot, fall line toward +x,+z. Measured on the DEM
 * over the two squares this plot has had: relief 6.66 m and ground 13.21-19.87
 * inside 10 m, relief 19.99 m and ground 5.72-25.71 inside 40 m (mean 16.64
 * either way - the same hillside, four times the ground, so a role can finally
 * be measured on more than one band at a time). Measured again over 80 m: relief
 * 29.91 m, ground 1.46-31.37, and that is the size at which this hillside offers
 * the roles the 40 m square could not - inside 40 m the composition scored 0 of
 * 6400 sample points as rock ground and 6 as shrub ground, because the square sat
 * entirely on one band (moisture 0.62-0.80, slope 13.7-18.3 deg, sun -0.24 to
 * -0.03); over 80 m it offers 769 rock points and 1581 shrub points, both on the
 * high W and SW shoulders. */
const MEADOW_SLOPE: HabitatLabPlot = {
  centreX: -1821,
  centreZ: -4037,
  sizeM: 80,
  halfSizeM: 40,
  plotEdgeM: 40,
  /* about the forb bake's own cell, and long enough that a tuft thins over a
   * metre of ground instead of ending on a line. This is the fade OUTSIDE the
   * edge, so it is a property of the bake, not of the plot's size: 40 m of
   * ground with a 5 m skirt is the same soft boundary the 10 m plot had. */
  fadeOutM: 5,
  timeOfDay: 0.35,
  windMps: 0,
  defaultView: 'm2',
  bootFovDeg: 50,
  fovMinDeg: 4,
  fovMaxDeg: 70,
  views: {
    /* AIMED AT THE 80 m SQUARE (the orders: an overlook over the downhill edge
     * that shows the patches, a contour traverse, and the path from walking
     * height). What the DEM says here, measured at r=40 m from the centre: the
     * land falls to E (3.36) and SE (1.46) and rises to W (28.77) and NW (31.37),
     * so the FALL line runs E-WW and the CONTOUR line runs SSW-NNE - which is the
     * bearing the trail polyline runs on (219 deg): the path is a contour path,
     * and it climbs toward its SSW end (16.68 at the centre, 20.5 40 m up-path).
     * The lab sward now tops out at a knee (see the grass height fracs in
     * config/habitat/compositions/meadowSlope.ts), so each view picks the eye
     * height its judgement needs and the note says what to look for. */
    m1: {
      /* Walking height, standing IN the worn strip and looking ALONG it, uphill:
       * the yaw is the WANDERED path's own tangent at this stand (the polyline runs
       * (-1817.87,-4037.06) -> this point -> (-1825.4,-4032.53), 1.1 m of climb over
       * the 8.8 m ahead), so the strip leaves from the feet through the middle of the
       * frame instead of crossing an edge. The sward of the worn core should read as a
       * corridor between the uncut walls. */
      xM: -1821.12,
      zM: -4035.05,
      groundY: 16.258,
      eyeM: 1,
      yawRad: 2.1321,
      pitchRad: -0.15,
      fovDeg: 55,
      note: '1 m in the worn strip, looking along its own tangent uphill (WSW)'
    },
    m2: {
      /* The overlook, and the view the patches have to read in. Standing at the
       * downhill edge of the 80 m square (r=32 due E, ground 5.18 - r=40 is
       * already in the sea at 3.36), pitched 25 deg down, due W straight up the
       * fall line. The eye height is geometry, not taste: on a slope of ~19 deg
       * the frame's TOP ray (pitch + fov/2 = +2.5 deg) meets the rising ground at
       * eye / tan(19 - 2.5), so 6 m of eye sees 20 m of ground, 12 m sees 40 m,
       * 28 m sees 97 m. 6 m - the height the first aim used - showed 20 m of an
       * 80 m plot, which is why that sheet was only near sward. 28 m puts the
       * whole square in one frame, and that is the only way the W and SW
       * shoulders, the only ground here the composition scores as rock ground or
       * shrub ground, share the picture with the mid-slope. Shot at 28 m it did -
       * and killed the sward: a 0.2-0.5 m blade at 40-90 m is a few pixels, the
       * near-tile budget stops, and the patchwork this view exists to judge went
       * to a flat green wash (bench/golden/pat3). 12 m is the compromise: 0-40 m
       * of slope with the tufts still legible (bench/golden/pat2).
       *
       * RE-AIMED for the visibility pass (planner 18:25 D): `tools/hab_roles.mjs
       * --half 40` puts the rock ground (769 points >= 0.5) and the shrub ground
       * (1581) on the dry convex W/SW shoulder, so standing at the downhill E edge
       * looking due W framed almost none of it. The stand moves mid-plot and the
       * yaw turns WNW into that shoulder; 8 m of eye with pitch -0.30 reaches ~60 m
       * of rising ground, which is where the path crosses (5 of its 14 points), the
       * rocks sit and the shrub drift starts (bench/golden/cd2). */
      xM: -1815,
      zM: -4028,
      groundY: 11.75,
      eyeM: 8,
      yawRad: 2.15,
      pitchRad: -0.3,
      fovDeg: 55,
      note: '8 m mid-plot, 17 deg down, WNW at the rock/shrub shoulder - path across the middle'
    },
    m3: {
      /* 1.7 m standing ON the contour line at the SSW edge of the 80 m square
       * (r=36 on bearing 210, ground 19.50), looking NNE across it: nothing rises
       * or falls along this sightline, so it is the traverse a walker actually
       * takes - the path running out of the bottom of the frame, the plot spread
       * sideways. Pitched -0.35, not level: the land falls to E/SE/S, so the
       * coast is in frame at any pitch and the pitch is what buys ground. */
      xM: -1839,
      zM: -4005.82,
      groundY: 19.496,
      eyeM: 1.7,
      yawRad: 5.6059,
      pitchRad: -0.35,
      fovDeg: 50,
      note: '1.7 m on the contour at the SSW edge, looking NNE across the 80 m plot'
    },
    /* straight down over the centre: at fov 40 the frame's half-height is
     * eye x tan(20 deg), so an 80 m square needs 40 / tan(20) = 109.9 m of eye. */
    top: {
      xM: -1821,
      zM: -4037,
      groundY: 16.683,
      eyeM: 110,
      yawRad: 0,
      pitchRad: -1.5708,
      fovDeg: 40,
      note: 'straight down over the centre, 110 m up: the whole 80 m square in one frame'
    },
    /* H0 STUB: the false-colour habitat record (trail red, skirt blue, dryness
     * yellow, tuft green) arrives in H1 with src/world/habitat/; until then this
     * is the plain top view so the shot tools have all five names today. */
    layers: {
      xM: -1821,
      zM: -4037,
      groundY: 16.683,
      eyeM: 53.8,
      yawRad: 0,
      pitchRad: -1.5708,
      fovDeg: 40,
      note: 'H0 stub = plain top view; the false-colour record lands in H1'
    }
  }
};

/* The seed-7 rocky bench: the square H4 measures the rock skirt on. Mean slope
 * 15.8 deg, 5.4 m of relief inside 10 m (176.81-182.21 m), moisture 0.62, and
 * CONVEX through it (+0.067..+0.253 curvature - a brow, not a hollow), fall line
 * toward +x,-z. What makes it the rock plot: the shipped scatter puts FIVE rocks
 * inside the square (scales 0.35-1.17 m - a group, mixed sizes), 26 % of its 1 m
 * cells stand within 1.5 m of one, and the open-ground forb density there is 0.67
 * with 0 % bare ground, so the ring has flowers to thicken.
 * Measured with tools/hab_rockspot.mjs (the scan that found it), tools/hab_skirt.mjs
 * (rocks and forb density) and tools/hab_plot.mjs (slope, relief, curvature).
 * The meadowSlope plot has NO rock inside it at all, which is why this exists. */
/* The P3a plot (docs/P3_LIVE_PATH.md): the meadow hillside and its cameras with the
 * plot FADE taken away - plotEdgeM sits past the world's half width (terrain.ts
 * worldSizeM 16384), so habitatPlotWeight is 1 wherever the camera can see, nothing
 * outside the path is hidden or thinned, and only the walked strip changes. */
const LIVE_TRAIL_PLOT: HabitatLabPlot = {
  ...MEADOW_SLOPE,
  compositionName: 'liveTrail',
  plotEdgeM: 8192,
  fadeOutM: 0
};

const ROCK_BENCH: HabitatLabPlot = {
  compositionName: 'meadowSlope',
  centreX: 708,
  centreZ: 6008,
  sizeM: 10,
  halfSizeM: 5,
  plotEdgeM: 5,
  fadeOutM: 5,
  timeOfDay: 0.35,
  windMps: 0,
  defaultView: 'r2',
  bootFovDeg: 50,
  fovMinDeg: 4,
  fovMaxDeg: 70,
  views: {
    /* rock1: low eye IN the sward between the stones, looking up the brow. */
    r1: {
      xM: 710.5,
      zM: 6005.5,
      groundY: 178.304,
      eyeM: 0.85,
      yawRad: 2.3562,
      pitchRad: 0.05,
      fovDeg: 55,
      note: 'low eye between the stones looking up the brow'
    },
    /* rock2: the overlook - 6 m down the fall line, eye 2.5 m above its own
     * ground, so the group, its ring and the hill beyond sit in one frame. */
    r2: {
      xM: 713,
      zM: 6003,
      groundY: 176.807,
      eyeM: 2.5,
      yawRad: 2.3562,
      pitchRad: 0.16,
      fovDeg: 50,
      note: 'overlook 6 m down the fall line, eye 2.5 m above ground'
    },
    /* rock3: crouched at 1.2 m on the contour above the group, looking along it
     * straight at the stones - the view the ring is judged in. */
    r3: {
      xM: 713.5,
      zM: 6010.5,
      groundY: 179.056,
      eyeM: 1.2,
      yawRad: 0.906,
      pitchRad: -0.05,
      fovDeg: 55,
      note: '1.2 m eye on the contour, looking at the group'
    },
    /* straight down over the centre, clear of the highest corner (182.21). */
    top: {
      xM: 708,
      zM: 6008,
      groundY: 179.658,
      eyeM: 11.19,
      yawRad: 0,
      pitchRad: -1.5708,
      fovDeg: 40,
      note: 'straight down, 8.6 m over the highest corner (ground 182.210)'
    },
    /* H1 STUB: the false-colour habitat record; same frame as `top` until the
     * record view lands (docs/G13_HABITAT.md 4 H1 leftover). */
    layers: {
      xM: 708,
      zM: 6008,
      groundY: 179.658,
      eyeM: 11.19,
      yawRad: 0,
      pitchRad: -1.5708,
      fovDeg: 40,
      note: 'stub = plain top view; the false-colour record is an H1 leftover'
    }
  }
};

/** The seed-7 dry convex shoulder with its hollow at the foot: the square H5 grows
 * the SHRUB role on. Two scouts put it here. tools/hab_bushspot.mjs scored every
 * square of this part of the island with the composition\'s own `fieldBush` layer and
 * ranked the squares where the role ground RUNS OUT, because a drift that ends is
 * the shape the refs show and the only shape the ">= 2x the open ground" gate can be
 * measured inside: at 20 m the square centred (-1991,-3907) is 64 % role ground and
 * that ground scores 16.7x the rest (meadowSlope is 0.0139 mean - no shrub ground at
 * all there). 20 m and not 10 m because a shrub CELL is 8 m wide. Then
 * tools/hab_drift.mjs ran the real placement over that square and asked where the
 * shrubs actually stand, and the camera plot is that window: 7 shrubs in 10 m, where
 * the centre of the scouted square held 1. hab_plot.mjs surveyed the plot as slope
 * 17-19 deg, 3.1 m of relief (58.42-61.38 at the scouted square), moisture 0.57,
 * curvature +0.014..+0.289 - a brow with the hollow (-0.12) just below it, so the
 * drift has its edge in the frame; fall line toward +x,-z (downhill yaw -1.277). */
const BUSH_BENCH: HabitatLabPlot = {
  compositionName: 'meadowSlope',
  centreX: -2001,
  centreZ: -3904,
  sizeM: 10,
  halfSizeM: 5,
  plotEdgeM: 5,
  fadeOutM: 5,
  timeOfDay: 0.35,
  windMps: 0,
  defaultView: 'b2',
  bootFovDeg: 50,
  fovMinDeg: 4,
  fovMaxDeg: 70,
  views: {
    /* b1: low eye a few metres up the brow, looking DOWN the fall line - the drift
     * lies between the eye and the hollow, the way meadow2 reads in the mid-ground. */
    b1: {
      xM: -2004,
      zM: -3905,
      groundY: 64.546,
      eyeM: 0.85,
      yawRad: -1.2767,
      pitchRad: -0.06,
      fovDeg: 55,
      note: 'low eye up the brow, looking down the fall line'
    },
    /* b2: the overlook - stood out down the fall line, eye 2.5 m above its own
     * ground, looking back UP the brow so the drift and its edge sit in one frame. */
    b2: {
      xM: -1989,
      zM: -3904,
      groundY: 59.376,
      eyeM: 2.5,
      yawRad: 1.8649,
      pitchRad: 0.16,
      fovDeg: 50,
      note: 'overlook down the fall line, looking up the brow'
    },
    /* b3: crouched at 1.2 m in the drift, looking ALONG the contour - the view a
     * ribbon is judged in, because the contour is its axis. */
    b3: {
      xM: -2001,
      zM: -3904,
      groundY: 63.577,
      eyeM: 1.2,
      yawRad: 0.2941,
      pitchRad: -0.02,
      fovDeg: 55,
      note: '1.2 m eye in the drift, looking along the contour'
    },
    /* straight down over the centre, clear of the highest corner (65.833). */
    top: {
      xM: -2001,
      zM: -3904,
      groundY: 63.577,
      eyeM: 10.896,
      yawRad: 0,
      pitchRad: -1.5708,
      fovDeg: 40,
      note: 'straight down, 8.6 m over the highest corner (ground 65.833)'
    }
  }
};

/** Every plot the lab can open, by `?plot=<name>`. */
export const LAB_PLOTS: Readonly<Record<string, HabitatLabPlot>> = {
  meadowSlope: MEADOW_SLOPE,
  rockBench: ROCK_BENCH,
  bushBench: BUSH_BENCH,
  liveTrail: LIVE_TRAIL_PLOT
};

/** The plot a bare `?habitatLab=1` opens, and the name a bad `?plot=` falls back to. */
export const LAB_PLOT_DEFAULT = 'meadowSlope';
