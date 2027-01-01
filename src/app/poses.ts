/* poses.ts - the named camera poses (`?pose=<name>`) and `?cam=` parsing.
 *
 * A pose describes a whole frame: camera, time of day, weather, sea state.
 * `?t=`, `?rain=`, `?wind=`, `?winddir=` override every pose (App.applyPose).
 * Numbers are measured against seed 7 + the public/dem Isafjordur window.
 * How to change safely: harnesses and docs refer to poses by NAME; add a pose,
 * never rename one. Yaw is around +Y (0 = facing -Z), pitch in radians. */
import type { CamSpec } from '../core/config';
import { PLAYER_V1 } from '../config/player';
import { WIND_V1 } from '../config/wind';
import { FLOWER_LAB_V1 } from '../config/flowerLab';
import { habitatLabPoses } from '../config/habitatLab';

/** A shot camera plus the weather it wants: `rain` is the rain intensity 0..1
 * absent = dry; `windMps`/`windDirDeg` are the mean sea-state wind,
 * absent = the value in `config/wind.ts`. `timeOfDay` works the same way - a pose
 * describes a whole frame, and `?t=` / `?rain=` / `?wind=` override every pose. */
export type Pose = {
  x: number;
  z: number;
  yaw: number;
  pitch: number;
  timeOfDay: number;
  y?: number;
  /** eye height above the ground for this pose; default PLAYER_V1.eyeM (1.7 m).
   * Section 12's walk_ground uses 0.8 m to look at the 0.3-1 m grain. */
  eyeM?: number;
  rain?: number;
  /** Mean wind (m/s, compass heading it blows TOWARD) the FFT sea spectrum is baked
   * from. The wind is the sea state, so a pose that wants a gale sets it here. */
  windMps?: number;
  windDirDeg?: number;
};

/** The wind as `config/wind.ts` ships it: the pose table resolves against this, so a
 * pose with no wind field restores the default sea state instead of keeping the
 * previous pose's. Read once at module load, before any GUI edit can touch it. */
export const WIND_BOOT = { speedMps: WIND_V1.speedMps, dirDeg: WIND_V1.dirDeg };
/** The still day the flower-lab cameras share (config/flowerLab.ts): wind 0, pinned time. */
const LAB = { timeOfDay: FLOWER_LAB_V1.timeOfDay, windMps: FLOWER_LAB_V1.windMps };
export const EYE = PLAYER_V1.eyeM; // metres, standing eye height (player convention)

// Preview poses: foothills/plains viewpoints aimed at the seed-7
// peak (664,-136 h767); the terrain system clamps y to ground+2. Replaced
// with player-driven camera poses in P1.6.
export const POSES: Record<string, Pose> = {
  // the DEM re-site (10-30): every camera below moved, because the macro field is now
  // the surveyed Isafjordur elevation and the old synthetic landform is gone. Numbers
  // are measured against the same field the mesh bakes (seed 7 + public/dem).
  // Establishing view, re-sited 10-30. The old
  // site sat at 715 m, INSIDE the low cloud bank (CLOUD_V1.lowBaseYm 570 m, 160 m
  // deep), so the bank fog (0.012 1/m at cover 1, ~100 m of view) whited out the
  // frame. Now: ground 152 m, eye 207 m - 360 m under the bank - yaw 3.14 (+Z) over
  // water from 1.2 km, and a 647 m fjord wall behind it whose crest stands 5.7 deg
  // above the eye, so the frame is shore + water + wall rather than haze.
  default: { x: -2000, z: -4400, y: 207, yaw: 3.14, pitch: 0.02, timeOfDay: 0.35 },
  // side view toward the summit. Ground 617 m on the shoulder, eye 30 m up, yaw 0
  // (north) at the 862 m high point 800 m away; the centre ray meets the flank at
  // 120 m, so the frame is wall + summit, not sky.
  side: { x: -3000, z: 6700, y: 647, yaw: 0, pitch: 0.12, timeOfDay: 0.35 },
  // fjord + plateau + coast (the T1 gate): ground 459 m, eye 60 m up, yaw 1.57 (west)
  // runs 484 m of shelf, then water at 1.5-3 km, then a 436 m far shore at 6 km.
  wide: { x: 5000, z: 5900, y: 519, yaw: 1.57, pitch: 0.06, timeOfDay: 0.35 },
  // LOD-seam test: the view crosses the 64/128/256/512 m node rings over the
  // flattest dry country the DEM has (233 m of height spread over the 1.5 km ring,
  // 13 deg at the camera); eye 40 m up, pitched -15 deg, first terrain at 70 m.
  // info().nodes in report.json lists the visible levels. (The DEM has no plains, so
  // the old "< 10 m relief over 1.5 km" is no longer reachable on seed 7.)
  terrain_edge: { x: -6100, z: 1500, y: 419, yaw: 3.93, pitch: -0.26, timeOfDay: 0.5 },
  // ridge-aliasing regression (P2.0b2b): the eye sits on a 436 m shelf (11 deg) at the
  // FOOT of a wall that gains 246 m within 300 m and crests at 786 m, pitched +10 deg
  // so the flank fills the frame and the crest reads against the sky with the LOD rings
  // stacked behind it.
  ridge: { x: -2650, z: 3150, y: 461, yaw: 3.93, pitch: 0.18, timeOfDay: 0.35 },
  // terrace test: the ported strata transform only shapes country its area noise
  // opens AND that is steeper than STRATA_V1.slopeLow, so the pose needs a high, steep
  // face. Ground 643 m below the 862 m summit, eye 12 m up, yaw pi (north) into a wall
  // that gains 162 m within 200 m and crests at 842 m, pitched +24 deg: the risers read
  // against both ground and sky. (Whether the area mask opens here is a T3 question -
  // the shot shows the steepest sustained high flank the DEM has either way.)
  strata: { x: -3050, z: 5400, y: 655, yaw: 3.1416, pitch: 0.42, timeOfDay: 0.35 },
  // aerial-layering test: ground 460 m, eye 130 m up, yaw 3.93 (south-east, into
  // the world); the centre ray first meets ground at 3.5 km and the skyline scores 5
  // stacked range bands (scan: bands at 0.3/0.7/1.5/3/6 km each rise above the
  // running-max angle), i.e. five ridge layers.
  vista: { x: -6500, z: 2300, y: 590, yaw: 3.93, pitch: -0.05, timeOfDay: 0.28 },
  // scripted walk: the T1 gate wants the walk poses ON LAND. Start (-4300,-5650)
  // heading yaw 0.79 on the valley floor: route ground 29..37 m, max slope 16.5 deg
  // (under the rig's 38 deg slide limit), and 681 m of relief within 300 m - the fjord
  // wall ahead - with the 12-point ring 300 m around the start dry (lowest point 16 m
  // above sea), so the frames show ground within 50 m: the pose TERRAIN_GUIDE R4 needs
  // to judge the textures at walking height.
  walk_path: { x: -4300, z: -5650, yaw: 0.79, pitch: 0.06, timeOfDay: 0.35 },
  // walk INTO cloud . The rig walks about 63 m by step 680 - it slows on the
  // climb, so the sampled milestones (steps 240/420/520/600/680) land at 27/38/48/56/63
  // m, not the 94 m a constant-speed timeline gives. The start sits where those
  // milestones put the eye: route ground 571..574 m, so the eye (ground + 1.7) stays
  // inside CLOUD_V1.lowBaseYm (570 m) for the whole walk, on a shelf whose worst slope
  // over 70 m is 9.3 deg. Re-sited for the DEM: the synthetic flank this sat on is gone.
  // The bank tiles every 2.4 km, so a 63 m walk samples one line of it.
  cloud_walk: { x: 700, z: 3700, yaw: 2.36, pitch: 0.02, timeOfDay: 0.35 },
  // cull regression: flying 60 m above a high flank, looking LEVEL. The old
  // frustum sphere sat at y = 0 and its radius was the node's own size, so a level view
  // lost every near node: the horizon stayed, the ground below the horizon line vanished
  // leaving hanging skirts; shots.mjs fails the pose if its bottom is sky. Ground
  // 638 m, eye 698 m, yaw 0.79: the ground drops 536 m within 600 m (into the fjord)
  // and nothing in the view sector rises above the eye for 4 km.
  fly_level: { x: -1800, z: -200, y: 698, yaw: 0.79, pitch: 0, timeOfDay: 0.35 },
  // normal-continuity test: eye 300 m above ground 511 m, pitched -80 deg so
  // the frame is all ground and the 64/128/256 m node rings cross it in depth - the
  // geometry where a per-node shading seam would show as a line. 332 m of relief within
  // 220 m. info().seam reports the worst normal angle across shared edges (target < 2).
  top: { x: -3550, z: -3100, y: 811, yaw: -1.0, pitch: -1.396, timeOfDay: 0.35 },
  // sky / time-of-day shots: the vista spot (-6500, 2300, eye 590 m) at four hours,
  // each turned toward the light so the disc and the scattering are in frame. Azimuths
  // from skyModel at latitude 45 N, declination +10: dawn sun 10 deg up due east
  // (yaw -pi/2), noon sun 55 deg up due SOUTH (yaw pi, so the frame is the blue sky over
  // the ridge layers), and at 22 h the moon sits 29 deg up toward azimuth 146 deg
  // (yaw 3.74). sky_golden moved to the sea basin (see sea_level) because its sun sits
  // 5 deg up toward azimuth 279 deg (yaw 1.538) - low enough that extinction reddens it
  // and the glitter path lies out on the water, which needs water WEST of the camera and
  // the vista spot has only mountains that way. timeOfDay is a fraction of the solar
  // day; ?t=<hours> overrides it for every pose.
  sky_dawn: { x: -6500, z: 2300, y: 590, yaw: -1.5708, pitch: 0.02, timeOfDay: 0.2625 },
  sky_noon: { x: -6500, z: 2300, y: 590, yaw: 3.1416, pitch: 0.2, timeOfDay: 0.5 },
  sky_golden: { x: 6750, z: -6000, y: 40, yaw: 1.538, pitch: 0.02, timeOfDay: 0.7582 },
  sky_night: { x: -6500, z: 2300, y: 590, yaw: 3.74, pitch: 0.15, timeOfDay: 0.9167 },
  // cloud sheet + ground shadow: the vista spot 130 m higher and pitched 3.4 deg
  // down, so one frame carries open ground, the stacked ridge layers and a slice of sky
  // with the sheet in it. Mid-morning: the sun is ~25 deg up, so a cloud's ground shadow
  // lands ~1.3 km sunward of the blob that casts it and drifts at the wind speed;
  // report.json's cloudShadow is the shade sampled at the eye, which is what proves the
  // two sides agree.
  cloud_shadow: { x: -6500, z: 2300, y: 720, yaw: 5.11, pitch: -0.06, timeOfDay: 0.38 },
  // sea surface: the basin mouth at (6750,-6000), where the surveyed bed is
  // -54 m, so the frame carries 54 m of depth - enough for the bed tint to shade from a
  // pale shelf to a dark basin - and 3 km of unbroken water (bed -43 m at 3 km, still
  // water at 5 km). Eye 4 m above the water line, looking into the golden-hour sun at
  // yaw 1.538, so the Fresnel mirror and the glitter path are both in frame - the shot
  // where a wrong sky reflection or a swimming wave phase would show. No groundBelow
  // gate: the water mirrors the sky by design.
  sea_level: { x: 6750, z: -6000, y: 4, yaw: 1.538, pitch: -0.04, timeOfDay: 0.7582 },
  // shoreline gate: the flat sand at (-2950,-700) (0.95 m, slope 0.01) meets the
  // sea 68 m ahead at yaw 1.178, with the golden-hour sun 21 deg to the right, so the
  // frame holds beach, water line, 100 m of chop and the glitter path at once - the
  // only pose here where a swimming water line or far-shore moire is unmissable.
  // Picked by tools/scout_shore.mjs on the SHIPPED field (seed 7 + public/dem); eye
  // 1.7 m above the sand.
  sea_shore: { x: -2950, z: -700, y: 2.65, yaw: 1.178, pitch: -0.05, timeOfDay: 0.7582 },
  // square-artifact repro: the same shoreline seen from 20 m up, pitched 29 deg
  // down, so one frame holds the water line, ~150 m of both sides of the coast and
  // the quadtree rings that cross it. The artifact the user saw is a square STEP in
  // the shoreline, which only an overhead view shows: at eye level a 20 m error is
  // below the horizon line.
  shore_fly: { x: -2950, z: -700, y: 21, yaw: 1.178, pitch: -0.5, timeOfDay: 0.7582 },
  // swash gate: the sea_shore coast 11 m nearer the water, standing on dry sand
  // 0.42 m over the sea line (tools/probe_swash.mjs profile), so the damp band the
  // run-up paints (ceiling R = 0.55 * amplitude = 0.30 m, the ~7 m of beach between
  // d = 44 m and the waterline) and its foam edge land in the LOWER THIRD of the frame,
  // where `crop: 2` cuts, with the incoming set and the coast above them. Pitch is only
  // -1 deg because the eye sits 1.7 m over the sand: pitched further down, the water
  // line leaves the crop and the shot says nothing about the shore.
  shore_wet: { x: -2987, z: -715.2, y: 2.12, yaw: 1.178, pitch: -0.02, timeOfDay: 0.7582 },
  // breakers gate: 1.7 m of water, 35 m seaward of the waterline, looking ALONG the
  // fitted coast tangent (tools/probe_swash.mjs), so the surf zone shoals from 1.5 m to
  // 0.7 m across the frame and the sets run diagonally through it. Two frames 30 apart
  // feed tools/sea_motion.mjs: a crest that does not travel is a static texture, and the
  // eikonal phase is the only thing that can make it travel.
  breakers: { x: -3029.9, z: -733.1, y: 2.6, yaw: 1.702, pitch: -0.05, timeOfDay: 0.7582 },
  // PF1b mirror gate (: "mirror content must still read - hills +
  // palms"). Everything here is measured, not framed by eye: the shore of this bay runs
  // NNE-SSW with the sea to the WEST (depth -1 m at x -3030, sand east of it), and the
  // palm stand closest to the water line is at (-3020.5, -688.2) with h = 0.54 m - the
  // CPU scatter, run on the same DEM the app loads, so the number is the same one the
  // renderer draws. The camera stands in the bay 110 m due west of that palm, 3.5 m over
  // the sea, looking east, so the palms and the ridge behind them sit above the near
  // water. A planar mirror puts the image of a 6 m palm at eye*d/(eye+6) = 40 m out, i.e.
  // in the lower third of the frame, where the mirror is not crushed by the grazing angle
  // - which is why a high or grazing camera would show hills only and never test the
  // scatter. The A/B is `?seapass=opaqueOnly` (mirrors the palms) against `?seapass=bare`
  // (terrain only) - not `full`, which also puts the sky dome back and so changes the sky
  // in the same pixels. It is a 3060 pose, not a matrix one: the `low` preset that
  // `tools/poses.json` shoots turns the reflection pass off, where the mirror is the point.
  sea_mirror: { x: -3130, z: -690, y: 3.5, yaw: 1.59, pitch: -0.06, timeOfDay: 0.7582 },
  // caustics gate: the eye stands waist-deep on the sand shelf 12 m seaward of the
  // sea_shore waterline (tools/probe_caustics_pose.mjs: depth 0.16 m at the shore, 1.04 m
  // here, 1.5 m by 20 m out), 1.3 m above the sea line - 1.8 m over the bed - pitched
  // 60 deg down. Both numbers are the point. From eye level the surface is a Fresnel
  // MIRROR (17 deg incidence reflects ~90 %) and the bed never shows at all, so no net
  // could be judged; near normal incidence the frame is bed through 0.3-1.5 m of water,
  // which is the only geometry the wave net (render/water/caustics.ts + lib/caustics.glsl)
  // paints. And a low sun lays its specular band right across that view, so the sun is
  // high (0.45, ~55 deg): the band moves off to the mirror angle and the frame reads as
  // sand with light on it. windMps 2 keeps the refraction from scrambling the net.
  sea_bed: { x: -3008.7, z: -724.3, y: 1.3, yaw: 4.32, pitch: -1.05, timeOfDay: 0.45, windMps: 2 },
  // 's second gate pose (PLAN 789): the ref's golden-hour frame - a low camera on the
  // beach looking DOWN the coast and into the low sun, so the same frame carries the wet
  // sand, the filmed strip, the foam edge and the glitter path. 7 m keeps the whole surf
  // zone in one frame; yaw 0.95 turns ~17 deg into the sun (azimuth ~0.88 rad at this
  // timeOfDay), which is what makes the ref's golden-hour shots read.
  golden_hour: { x: -2975, z: -712, y: 7, yaw: 0.95, pitch: -0.1, timeOfDay: 0.7582 },
  // wind A/B: the `sea_level` frame (54 m of water, looking into the low sun) with
  // a 15 m/s gale toward 200 deg instead of the 6 m/s default. Against `sea_level`
  // this is the visible proof the sea state follows the wind: JONSWAP puts more energy
  // into a shorter, steeper sea, so the chop is coarser, the crests slew across the
  // frame and the glint spreads wider. `?wind=`/`?winddir=` override it like `?rain=`.
  sea_windy: {
    x: 6750,
    z: -6000,
    y: 4,
    yaw: 1.538,
    pitch: -0.04,
    timeOfDay: 0.7582,
    windMps: 15,
    windDirDeg: 200
  },
  // open-water gate: the same basin, eye 9 m above the water line, pitched 7 deg
  // down so the frame is water from 15 m to the horizon and the wave SHAPE (not just
  // the glint) is resolvable in the near half. Morning light (sun ~30 deg up) from the
  // left, so a crest is bright on one face and dark on the other; 10 m/s of wind puts
  // a real wind sea on top of the swell. This is the pose that shows whether the mesh
  // displacement is metres of water or a painted normal map.
  open_ocean: {
    x: 6750,
    z: -6000,
    y: 9,
    yaw: 2.3562,
    pitch: -0.12,
    timeOfDay: 0.35,
    windMps: 10
  },
  // motion gate: the `sea_level` frame with 10 m/s of wind, captured at two sim
  // milestones 0.5 s apart (poses.json "frames": [240, 270]). The camera does not move,
  // so any pixel difference between sea_waves_0 and sea_waves_1 is the sea's own motion:
  // the harness pair the > 2 % sea-pixel diff is measured on.
  sea_waves: { x: 6750, z: -6000, y: 4, yaw: 1.538, pitch: -0.04, timeOfDay: 0.7582, windMps: 10 },
  // rain . Both step to 600 sim steps (10 s) before the shutter, because the
  // two things worth checking are STATE and not a pose: the ground has to have been
  // raining on long enough to be fully wet (RAIN_V1.wetRiseS = 4 s), and the drops
  // have to have fallen to a mid-box position rather than their seed row at t = 0.
  // rain_sea: the same basin as sea_level, so the rings, the streaks and the golden
  // glitter path are all in one frame and comparable with the dry shot.
  rain_sea: { x: 6750, z: -6000, y: 4, yaw: 1.538, pitch: -0.04, timeOfDay: 0.7582, rain: 0.85 },
  // rain_ground: the cloud_shadow vista pitched 14 deg down, so the frame is mostly
  // ground - this is the shot where the wet darkening (flat ground only) either reads or
  // does not, with streaks crossing the ridge layers behind it.
  rain_ground: { x: -6500, z: 2300, y: 720, yaw: 5.11, pitch: -0.25, timeOfDay: 0.38, rain: 0.85 },
  // / TERRAIN_GUIDE section 12 ground-detail gate: the "Roblox" look and the "dull
  // soft terrain" complaint are both NEAR problems, and every other pose here samples
  // the ground at 100 m+ and cannot see them.
  // walk_close is the gate camera - eye 1.7 m, 30 deg down, three milestones of the
  // scripted walk so the frames cross material boundaries instead of staring at one
  // tile; the frame is ground from ~2 m to ~40 m, the band where hex-tiling and the
  // micro scale are resolvable and a repeated 2 m tile reads as carpet.
  walk_close: { x: -4300, z: -5650, yaw: 0.79, pitch: -0.524, timeOfDay: 0.35 },
  // walk_ground: 0.8 m eye, 60 deg down, so a pixel is a couple of centimetres - the
  // only view that says whether the micro grain is grain or mush.
  walk_ground: { x: -4300, z: -5650, yaw: 0.79, pitch: -1.047, eyeM: 0.8, timeOfDay: 0.35 },
  // ground cover (TERRAIN_GUIDE 16 item 7): eye 1.7 m, 15 deg down, on an
  // 8 deg bench at 768 m. The rules put 26 rocks within 45 m in front of this
  // ray (scan_veg.mjs), the biggest at scale 2.19 (a ~3 m boulder), and a 41 deg
  // scree wall stands 180 m behind them, so one frame carries near grain, the
  // groups and the slope they grew out of. Above the cloud bank (570 m), so the
  // far rocks are not fogged out.
  //
  // `y` is mandatory here and in veg_slope below: a pose with no `frames` is
  // applied once at boot, before the rig has ever walked the player onto the
  // ground, so it would sit at eye height above SEA level - 768 m underground.
  // Both numbers come from `node tools/scan_veg.mjs --at=x,z`.
  veg_walk: { x: -2000, z: 5250, y: 769.7, yaw: 3.14, pitch: -0.26, timeOfDay: 0.35 },
  // the close-up camera for the grass (PV-b gate: the ground texture is mostly
  // hidden within 20 m): crouched to 0.8 m and pitched 43 deg down, so the
  // frame is the ground from half a metre to about six, which is the only
  // distance at which a 0.3 m blade can be judged at all. At veg_walk's own
  // pitch the bottom of the frame is already 20 m away, where the tier is the
  // sparse one and the dissolve band has started.
  veg_near: { x: -2000, z: 5250, y: 768.9, yaw: 3.14, pitch: -0.75, eyeM: 0.8, timeOfDay: 0.35 },
  // the slope camera: the foot of a scree flank at 386 m, pitched 22 deg UP the
  // slope (the ground gains 25 m over the 60 m ahead, 38 deg at 100 m), with 105
  // instances in front within 80 m. This is the shot where a rock floating off a
  // wall, or a boulder buried to its crown, is obvious.
  veg_slope: { x: -4000, z: -4250, y: 388.1, yaw: 1.57, pitch: 0.39, timeOfDay: 0.35 },
  /* The "golf land" cameras: 40 m above
   * veg_slope and veg_walk, pitched 26-29 deg down, which is the altitude where the
   * ground reads as flat lobed camouflage patches instead of terrain. The agreed
   * own numbers; `?dbg=1..3` (core/config.ts) draws the splat rules on top of them. */
  golf1: { x: -4000, z: -4250, y: 430, yaw: 1.57, pitch: -0.45, timeOfDay: 0.35 },
  golf2: { x: -2000, z: 5250, y: 810, yaw: 3.14, pitch: -0.5, timeOfDay: 0.35 },
  // the moss camera: the best forest_floor ground within 400 m of
  // veg_walk. Measured on the real DEM field with
  // `node tools/probe_moss.mjs 7 -2327 5205`: forest_floor 0.51, grass_ground
  // 0.49 at 9 deg, which gives the patch the eye stands in a moss density of
  // 0.80 (13 tufts/m^2, cover 3.5) against 0.00 at veg_walk, which is pure
  // grass_ground. The moss ring shares the grass 60 m, so without its own
  // camera the tufts are in no shot. y = ground 555.75 + the 1.6 m eye the other
  // veg poses use.
  veg_moss: { x: -2327, z: 5205, y: 557.35, yaw: 3.14, pitch: -0.22, timeOfDay: 0.35 },
  /* The flower lab (docs/G10_FLOWERS.md): the formation of config/flowerLab.ts at
   * cell centre (-1837,-4069). Rows come from `node tools/lab_cams.mjs`. */
  lab_top: { x: -1835.8, z: -4066.8, y: 28.138, yaw: 0.5, pitch: -0.4, eyeM: 1.6, ...LAB },
  lab_eye: { x: -1837.0, z: -4066.6, y: 27.298, yaw: 0.0, pitch: -0.3, eyeM: 0.7, ...LAB },
  lab_daisy: { x: -1837.0, z: -4068.63, y: 28.252, yaw: 0.0, pitch: -0.7854, eyeM: 1.6, ...LAB },
  lab_yarrow: { x: -1836.58, z: -4068.63, y: 28.332, yaw: 0.0, pitch: -0.7854, eyeM: 1.68, ...LAB },
  lab_dandelion: { x: -1837.42, z: -4068.63, y: 28.069, yaw: 0.0, pitch: -0.7854, eyeM: 1.42, ...LAB },
  /* The habitat lab (docs/G13_HABITAT.md): one pose per config view. */
  ...habitatLabPoses(),
  // the moss SHAPE camera: `veg_moss`' ground crouched to 0.45 m and pitched 62 deg
  // down, so a 0.15-0.4 m cushion is 100-300 px wide instead of 10 - the only frame
  // where the dome's bands and grain can be judged at all. 
  veg_moss_near: { x: -2327, z: 5205, y: 556.2, yaw: 3.14, pitch: -1.08, eyeM: 0.45, timeOfDay: 0.35 },
  // the BLADE shape camera: the same meadow as `veg_walk`, crouched to 0.3 m and
  // pitched 54 deg down, so a 0.12-0.95 m blade is 200-600 px tall. This is the only
  // frame where the R1e form can be judged at all - the curved tier-0 rows, the leaf
  // growing out of fan 0's stem, the narrow straw-tipped seed stem, and the soft tip
  // dissolve - because at the walk pose a blade is four pixels wide.
  veg_leaf: { x: -2000, z: 5250, y: 768.4, yaw: 3.14, pitch: -0.95, eyeM: 0.3, timeOfDay: 0.35 },
  /* -0 gate pose: the grass_ground hillside where the
   * "bald when we walk through it" complaint lives - slope 21 deg, grass
   * splat 0.93, eye 1.7 m, pitch -25 deg so the centre ray hits the ground
   * at 1.7/tan 25 deg = 3.6 m (the 3-5 m band at frame centre). 100 m from
   * veg_walk; measured with `node tools/probe_hill_near.mjs 7` (x -2000
   * z 5150, ground 761.37, yaw -1.269 down the fall line). */
  hill_near: { x: -2000, z: 5150, y: 763.07, yaw: -1.269, pitch: -0.436, timeOfDay: 0.35 },
  /* -A2 gate pose: the FOREST FLOOR camera - under the
   * conifer stand the veg_grove trunk camera already stands in (202 trees in
   * the 240 m window, 81 of them pine; treeline is 400 m, so every high
   * meadow pose including veg_moss at 556 m can NEVER show trees). Ground
   * forest_floor splat 0.51 = the same moss density the veg_moss camera
   * shows (0.80), slope 4.4 deg. Eye 1.6 m, pitch -35 deg puts the centre
   * ray on the mossy floor at 1.6/tan 35 deg = 2.3 m. Measured with
   * tools/scan_tree.mjs 7 --at=850,480 --r=120 and tools/wip/probe_g4a2.mjs
   * (ground 167.32 + 1.6 m eye; yaw 5.5 = veg_grove's densest corner). */
  forest_floor: { x: 850, z: 480, y: 168.92, yaw: 5.5, pitch: -0.611, eyeM: 1.6, timeOfDay: 0.35 },
  /* Flower gate pose: >= 6 heads within 2-8 m, eye 3 m from a clump centre,
   * rosette leaves visible on the ground.
   * Seat from the CPU clump scan (tools/wip/find_clump, seed 7 + public/dem,
   * same bake math as forbSystem): nearest clump centre (-1995.69, 5194.45),
   * 5 plants; eye = clump + 3 m along -yaw (yaw 0 = -Z, away from the forest
   * edge at z > 5230), ground there 763.847, y = ground + eyeM 1.45 = 765.30.
   * pitch -0.35 rad puts the frame centre on the ground at 1.45/tan(.35) =
   * 3.97 m - the rosette (3 m) sits low-centre, its leaves in frame. */
  flower_close: { x: -1995.69, z: 5197.45, y: 765.3, yaw: 0, pitch: -0.35, eyeM: 1.45, timeOfDay: 0.35 },
  // The SHRUB camera (PLAN V1a): walk height on a group edge, so the frame shows
  // bushes in front AND the open ground they stop at - the only way to judge both
  // the shrub's own shape and whether the clump rule reads as groups. Measured with
  // `node tools/scan_bush.mjs --r=900`: 49 shrubs within 40 m here, 6 sixty metres
  // north, nearest 6.6 m, clump mask 0.78. y = ground 559.75 + the 1.6 m eye.
  veg_bush: { x: -1700, z: 6130, y: 561.35, yaw: 3.14, pitch: -0.18, timeOfDay: 0.35 },
  // The SHRUB close-up: veg_bush's
  // own yaw (+Z) leaves its nearest bush 62 deg off-frame, so no shot has ever shown
  // one whole. This camera stands 2.4 m from the largest bush beside that pose - the
  // doubled density puts it at x -1696.6 z 6131.8, base 559.24, scale 1.65, i.e. a
  // 1.9 m crown - pitched -0.12 so the crown, the stems and the sward behind it share
  // one frame. y = ground 559.25 + the 1.2 m eye (eyeM), yaw 4.22 = (-sin, -cos) =
  // (+0.88, +0.48) toward the bush. Measured with tools/wip/probe_bush_near.mjs.
  veg_bush_at: { x: -1698.75, z: 6130.67, y: 560.45, yaw: 4.22, pitch: -0.12, eyeM: 1.2, timeOfDay: 0.35 },
  // The GROVE camera (PLAN V1b): walk height INSIDE a mixed stand, so the frame
  // carries trunks at 6 m, the sward under them and the stand behind - the only way
  // to judge the mesh LOD, the trunk bend and whether a tree reads as a tree.
  // Measured with `node tools/scan_tree.mjs 7 --at=850,480 --r=9000 --step=250`:
  // 61 trees within 120 m here, mix 24 birch / 16 pine / 21 broadleaf (the only
  // three-species ground this side of the treeline - broadleaf stops 140 m below
  // it, so the high meadow of veg_walk can never show it), nearest trunk 6.6 m,
  // slope 3 deg. y = ground 167.3 + the 1.6 m eye; yaw 5.5 = (+0.71, -0.71) into
  // the densest corner (69 trees/120 m at +50,-50).
  veg_grove: { x: 850, z: 480, y: 168.9, yaw: 5.5, pitch: -0.1, timeOfDay: 0.35 },
  // The GROVE silhouette camera: the same stand seen from 495 m away and 134 m
  // above, i.e. past `lodM`, where every tree is an impostor. This is the frame that
  // shows the mesh->billboard crossfade, the far density and whether the stand's
  // edge reads as a treeline or as a picket fence. y = ground 301 + the 1.6 m eye.
  veg_grove_far: { x: 500, z: 130, y: 302.6, yaw: 3.93, pitch: -0.2, timeOfDay: 0.35 },
  /* a HIGH camera looking DOWN at the
   * open sea - the configuration where their ANGLE-OpenGL Chrome showed black
   * "broken TV" patches on the water and where a still camera costs the GPU
   * process 100 % of one core. Scouted with `node tools/scout_hill_ocean.mjs 7`:
   * (10250,-4750) is a 595 m shoulder with the waterline 2.0 km away toward
   * yaw 3.927 and nothing taller than the sight line in between. Pitch -0.26 puts
   * the horizon near the middle of a 1080-tall frame, so the water fills the
   * lower half at a grazing angle - the worst case for the wave normal and for
   * any float-target that LINEAR-filters badly on GL. */
  hill_ocean: { x: 10250, z: -4750, y: 596.7, yaw: 3.927, pitch: -0.26, timeOfDay: 0.35 },
  /* The /x10sea/ start pose: 15 m seaward of the `lab=fw` spawn
   * (-1815.3,-4043.3), standing on the ground at the 1.7 m eye. Yaw 2.963 looks
   * ALONG the coast, so the sea fills the left third and the oak stand the right;
   * pitch -0.05 keeps the horizon level and the 08:24 sun is behind the right
   * shoulder, not in the lens. No y: the pose stands on the CPU height field. */
  coast_forest: { x: -1800.5, z: -4040.6, yaw: 2.963, pitch: -0.05, timeOfDay: 0.35 },
  /* POC (`docs/G6_GRASS_POC.md`): the reference-01 view - eye 1.7 m on the
   * seed-7 grass slope the user's worm cam stands on (-1861.5,-4315, h 63.5),
   * yaw 1.34 down the slope, pitch -0.10 so the frame is grass to the horizon
   * like `reference/fab_mountain_meadow_01.jpg`. `ref01_45` is the same spot
   * at pitch -0.7854: the 45-degree close crop that separates blade SHAPE
   * from ground cover. */
  ref01: { x: -1861.5, z: -4315.0, y: 63.5, yaw: 1.34, pitch: -0.1, timeOfDay: 0.35 },
  ref01_45: { x: -1861.5, z: -4315.0, y: 63.5, yaw: 1.34, pitch: -0.7854, timeOfDay: 0.35 },
};

/** `?cam=x,z,y,yaw,pitch,tHours` becomes a Pose so it travels the
 * SAME `applyPose` path as every named pose — world clamp, time/wind resolution, the
 * harness `info().pose` record — instead of a second camera code path that could
 * drift from the pose one. The hour becomes the pose's fraction-of-solar-day. */
export function poseFromCam(c: CamSpec): Pose {
  return { x: c.x, z: c.z, y: c.y, yaw: c.yaw, pitch: c.pitch, timeOfDay: c.tHours / 24 };
}

export { placePose } from './placePose';
