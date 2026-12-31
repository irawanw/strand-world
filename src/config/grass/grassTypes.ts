/* grassTypes.ts - the shape of the grass configuration (GRASS_V1).
 * Units: metres, seconds, degrees, linear colour. Field docs are on each member. */
import type { FarShell } from './far';
import type { NearBoost } from './nearBoost';
import type { TonePull } from './tone';
import type { MatId } from '../materials';

/** One LOD tier: patches whose centre is within `distM` draw `blades` blades. */
export interface GrassTier {
  distM: number;
  blades: number;
  /** this tier keeps the CURVED near form (ROWS_CURVE, 3 stem fans)
   * though it is not tier 0; curved tiers must be the leading ones (curveTiers). */
  curve?: boolean;
}

/** One kind of cover drawn by the one grass program (blade, moss tuft). */
export interface GrassKindTuning {
  /** Blade/dome count per patch at this kind's near tier. The blade LATTICE is
   * sqrt(this) x sqrt(this) cells for every tier, so a tier change thins the
   * field instead of moving it. */
  bladesNear: number;
  /** Tiers, near first; the last one must reach `farM`. */
  tiers: readonly GrassTier[];
  /** Draw distance, metres. Past it no patch exists at all. */
  farM: number;
  /** Instance height range in metres, `mix(min, max, hash^heightExp)` - the
   * exponent biases the population toward the short end. */
  heightMinM: number;
  heightMaxM: number;
  heightExp: number;
  /** Width across in metres at the base, drawn from its own hash. */
  widthMinM: number;
  widthMaxM: number;
  /* height + FORM. The field R1c left behind was one
   * even height of short quads - 0.18-0.42 m, every fan the same length, no stem,
   * no seed head, a hard cut at the tip - which read as a lawn of flat ribbons, and
   * at macro range as a wall. These are the shape knobs; the form is in
   * shaders/grass.vert.glsl. */
  /** Height range `mix(x, y, clump)`, clump from a 2.5 m plus a 0.8 m value-noise
   * field: tall drifts and scuffed spots, not one even lawn. */
  clumpRange: readonly [number, number];
  /* Clumps: v1 made "hair plugs on bare dirt" - one tight tuft per slot on a
   * visible grid. TWO populations from the same slots. `tussockShare` of them are
   * TUSSOCKS: pulled toward the jittered centre (`clumpJitter` x the cell, 1.0 = a
   * full cell so no lattice reads at 5-15 m) of their own `clumpCellM` cell (pull
   * `clumpPull`), `clumpEmpty` of the cells carrying none, spread x `clumpSize`,
   * height x `clumpHeight`, a darker root (`tuftRootDark`), a static lean to
   * `clumpLeanRad`, a hue shift to `clumpHue`. The rest are the BASE CARPET: in
   * place, no empty cells, height x `carpetHeight`, so the ground stays covered and
   * bare soil appears only where the 8-20 m `fieldDens` runs low. All-neutral for
   * moss; GPU twin `bladeClump` in shaders/grass/bladePlace.glsl. */
  tussockShare: number;
  clumpCellM: number;
  clumpPull: number;
  /** Centre jitter as a fraction of the cell, 0..1. */
  clumpJitter: number;
  /** Share of TUSSOCK cells that carry no blades, 0..1. */
  clumpEmpty: number;
  /** Per-clump spread multiplier range: how wide the tuft is around its centre. */
  clumpSize: readonly [number, number];
  /** Tuft SHAPE: square->disk 0..1, lobes, the bare-cell fbm field; absent is the
   * square lattice and the per-cell coin flip, which is what ships today. */
  clumpRound?: number;
  clumpLobes?: readonly [number, number];
  clumpEmptyFieldM?: number;
  clumpEmptyCut?: number;
  clumpHeight: readonly [number, number]; // tussock height multiplier
  /** Base-carpet height multiplier range (fraction of the base blade). */
  carpetHeight: readonly [number, number];
  /** The base carpet's blade width (m): short blades may be 25-45 mm without
   * reading as corn, which is what lets them cover the ground. */
  carpetWidth: readonly [number, number];
  /** How far a carpet blade's TIP bends outward, as a fraction of its height:
   * the tips lie over the gaps instead of standing up (G3v2-A). */
  carpetBend: readonly [number, number];
  /** Albedo multiplier at a tussock's root (fake AO), 0..1. */
  tuftRootDark: number;
  /** Root-AO floor for the CARPET population, lighter: a 0.15 m blade is mostly
   * root pixels. */
  carpetRootDark: number;
  /** Max static clump lean, radians. */
  clumpLeanRad: number;
  /** the share of TUSSOCK blades that stand at a FIXED lean out of vertical along their own
   * fan face, so neighbours cross instead of every blade standing plumb.
   * 0 keeps the old upright field. */
  crossShare: number;
  /** Crossing lean range, degrees out of vertical. */
  crossLeanDeg: readonly [number, number];
  /** Max per-clump hue shift, fraction of the per-blade hue swing. */
  clumpHue: number;
  /** 12-27 (user: "grass still too similar each other", "dont make it uniform",
   * "start clump from there" = the 12-21 sward): [scaleM, lo, hi]. The tussock
   * share is multiplied by mix(lo, hi, zone), zone = a smooth rotated value noise
   * of ~scaleM, so some ground is thick with tufts and some is plain carpet.
   * Absent = [1, 1, 1] = the old even share everywhere. */
  clumpZone?: readonly [number, number, number];
  /** 12-27: per-tuft lightness swing (tussock blades only), so each clump reads
   * as its own plant. Absent = 0. */
  clumpLight?: number;
  /** 12-27 plant groups: [scaleM, lightSwing, heightSwing, hueSwing] on a rotated
   * ~scaleM noise (bladeUniforms.glsl grassPatchVar), so neighbouring groups of
   * blades differ in tone and height. No dryness term (that turned it yellow).
   * Absent = no swing. */
  patchVar?: readonly [number, number, number, number];
  /** Cell size of the low-frequency density/height field, metres. */
  fieldScaleM: number;
  fieldDens: readonly [number, number];
  /** -A: the CARPET keeps at least this share of the
   * ground's own density rule where the `fieldDens` drift dips - the drift
   * thins TUSSOCKS only, so a dry patch turns straw-green, not bald. 1 = the
   * drift never thins the carpet (moss domes: no carpet population). */
  carpetDensFloor: number;
  fieldHeight: readonly [number, number];
  /** `tallStemShare` of the blades grow `tallStemGain` x taller: the few stems that
   * poke out of the mat, which is what breaks an even silhouette. */
  tallStemShare: number;
  tallStemGain: number;
  /** `seedStemShare` of the TUFTS carry a seed stem: fan 0 at `seedStemHeight` x
   * the height, `seedStemWidth` x as wide, straw from `seedTipFrom` (in `up`) up. */
  seedStemShare: number;
  seedStemHeight: number;
  seedStemWidth: number;
  seedTipFrom: number;
  /** Tier 0's 4th fan is not a fourth blade but a LEAF on fan 0's stem: rooted
   * `leafRootFrac` up that stem, leaning `leafLeanDeg` out of vertical along its own
   * face (so the tip stays ABOVE its root) and `leafLength` x the stem's length, drawn
   * per blade from that [min,max]: a fixed 0.5 x a 0.9 m stem is a 45 cm hair, and
   * 45-60 deg plus a heavy droop made near-horizontal wires. `leafWidth` is a fraction
   * of the blade width and stays >= 0.6 (below that a leaf is a line, not a leaf);
   * `leafDroop` is the tip's drop below the straight lean line as a fraction of the
   * leaf's own length, small enough that the tip never reaches the root's height. The
   * leaf inherits the blade's `taper`, so it narrows to the tip. */
  leafRootFrac: readonly [number, number];
  leafLeanDeg: readonly [number, number];
  leafLength: readonly [number, number];
  leafWidth: number;
  leafDroop: number;
  /** The cap on the FIELD-driven straw fraction: dry ground biases a blade toward
   * straw, but at the field's own dry value every blade came out full tan and the
   * canopy read as a wheat field. */
  dryFieldMax: number;
  /** The soft tip (review: the macro shot was "a wall of pale blades with
   * hard silhouette edges and no soft tip fade"): the last band of `up` dissolves on
   * the same 4x4 dither as the far edge, so a tip ends in noise, not in a cut. In
   * `up` units, where 1 is the tip row and 1.25 the point. */
  tipFade: readonly [number, number];
  /** The ceiling on the PRODUCT of the height gains (base x clump x tall stem x seed
   * stem), metres. Without it an 8% tall stem inside a 1.6x clump is a 1.9 m reed. */
  heightCeilM: number;
  /** A blade narrows as it grows: `mix(1, widthTallScale, smoothstep(widthTallFromM,
   * 2*widthTallFromM, height))`. The PV-b2 widths hide the ground on a 0.3 m blade and
   * are corn leaves on a 0.9 m one. */
  widthTallFromM: number;
  widthTallScale: number;
  /** Density = sum of (splat weight x this kind's grassiness per layer). */
  densityByLayer: Partial<Record<MatId, number>>;
  /** extra blade slots on stone for its ledges and cracks. Placement only: the ground
   * tables tint soil green by `densityByLayer`, and rock must stay rock there. The GPU
   * clears the stone itself per blade (shaders/ground/groundLedge.wgsl). */
  ledgeByLayer?: Partial<Record<MatId, number>>;
  /** Patch quality: a patch is drawn at
   * `quality = clamp(patchMaxDensity / qualityAtDensity, qualityFloor, 1)`, where
   * patchMaxDensity is the brightest density sample in its own grid. The shader
   * multiplies that by the continuous distance share (render/grass/grassLayout.ts),
   * so a thin patch loses blades UNIFORMLY and grows its survivors, instead of
   * drawing the same slot count at minimum height - which read as spikes standing
   * on bare soil. */
  qualityAtDensity: number;
  qualityFloor: number;
  /** How far a thin field's survivors grow taller:
   * `mix(1, min(1/sqrt(share), widthBoostMax), sparseHeightGain)`. 0 keeps height
   * independent of density. */
  sparseHeightGain: number;
  /** Nothing on ground steeper than `slopeMaxDeg`, ramping down from `slopeRampDeg`.
   * The sea/beach gate is deliberately NOT here: it is the shared shore ramp in
   * config/water.ts, so grass, tufts and rocks stop at one waterline. */
  slopeRampDeg: number;
  slopeMaxDeg: number;
  widthBoostMax: number;
  /** Screen-door dissolve over the last `fadeM` metres before `farM`, so the
   * field ends in noise instead of a ring edge. */
  fadeM: number;
  /** Root->tip albedo ramp and the contact AO at the root (y = 0). */
  rootShade: number;
  tipShade: number;
  /* the across-width shading of a blade card: albedo *= mix(midribGain,
   * bladeEdgeShade, |vAcross|) - lit midrib, darker folded edges. 1/1 = off. */
  midribGain: number;
  bladeEdgeShade: number;
  rootAo: number;
  /** The plant palette, LINEAR albedo, PER KIND: grass wears an
   * olive meadow lush and a bleached straw, moss a darker, wetter cushion. The
   * ground's under-tint (lib/ground.glsl, SPLAT_V1.render.grassGroundTint) mixes
   * THIS kind's pair, so a blade and the gap under it cannot drift apart. */
  lushColour: readonly [number, number, number];
  strawColour: readonly [number, number, number];
  /** the UPPER blade colour - the plant is two-tone, deep
   * blue-green at the root (lushColour) fading to this light yellow-green by
   * the tip. Applied inside `#ifndef MOSS` in grass.vert (the moss dome stays
   * one colour), so moss ships its own lush here (a no-op pair). */
  tipColour: readonly [number, number, number];
  /** How far the colour goes to the ground albedo sampled under the blade's own
   * base, so a tuft takes the colour of its soil instead of floating on it. */
  groundPull: number;
  /** This kind's gain on the palette: moss runs 10 % brighter than the ground it
   * hugs, grass takes it as is. */
  colourGain: number;
  /** The ground slice whose GRAIN this kind borrows: the
   * `asset` name from config/materialVariants (the pack's slice `v_<asset>`) and
   * the tile size in metres. A tuft keeps its palette colour and takes only the
   * texture's DETAIL (`texel / slice mean`), so it reads as the ground it sits on
   * instead of a faceted green stone. Empty `grainAsset` = no borrowed grain,
   * which is what the blades do: for a blade the plant palette IS the colour. */
  grainAsset: string;
  grainTileM: number;
  /** Fraction of blades drawn in straw ON TOP of the share (the straw
   * COLOUR now comes from `strawShare` below; this draw only thins the blade
   * (width) and feeds the straw TIP term - the stragglers that make a lush
   * patch read as individual plants). */
  dryMix: number;
  /** the dry field may tint the GREEN blades yellower
   * without turning them straw: `mix(colour, strawColour, dryT * this)`.
   * 0 = dryness never tints green blades; moss keeps 0. */
  dryYellowTint: number;
  /** Tip translucency: `translucency * keyColor * max(0, dot(-V, keyDir)) * y`. */
  translucency: number;
  /** low specular sheen on the blade face, Blinn
   * `specular * key * pow(max(dot(n,h),0),22)`. Roughness ~0.6 - a blade is a
   * waxy tube, not a mirror; moss keeps 0 (a shiny tuft reads as plastic). */
  specular: number;
  /** the tip DROOPS under its own weight - the tip
   * lands (lo..hi) x the blade height below the straight line, up^3 weighted.
   * The straight-ribbon complaint: real blades arc over. */
  droop: readonly [number, number];
  /** how far (0..1) a blade's face yaws toward the
   * viewer when it is edge-on, so thin blades keep ~1.5 px at every angle.
   * 0 for moss (a dome has no edge-on side). */
  faceYawBlend: number;
  /** `up` where the width starts collapsing to a point (1 = the tip
   * is a point; the last 30 % is the taper). */
  tipTaperFrom: number;
  /** the patch hue from the PATCH's own curvature
   * (Laplacian of the atlas height grid, 1/m) scaled to +-1 by this gain:
   * hollows go darker blue-green, convex ground lighter yellow, +-15 % value. */
  hueCurvGain: number;
  /** How far the blade's own normal blends toward the GROUND normal (1 = the
   * ground's own shading, 0 = 10 000 little mirrors). */
  groundNormalMix: number;
  /** Wind: the sinusoid amplitude (radians of lean per m/s of wind), the gust
   * amplitude (radians at a full gust), and the per-blade phase jitter as a
   * fraction of a cycle. 0 turns the kind into static geometry (moss). */
  windSin: number;
  windGust: number;
  phaseJitter: number;
  /** The blade's own flutter frequency, rad/s: ~0.35 Hz is what a grass blade
   * does in a light wind. The amplitude still comes from the wind, so the GUI's
   * wind slider changes the grass with everything else. */
  swayRateRadPerS: number;
  /** Extra static curl as a fraction of the blade height, so a still field is
   * not a comb of straight lines. */
  curl: number;
  /** Blade width floor in SCREEN PIXELS: a 2 cm blade at 45 m is under a pixel
   * and shimmers; below this floor it widens instead (the count is already
   * thinned, so this costs coverage in the far field, not fill rate). */
  minPxWidth: number;
}

export interface GrassTuning {
  /** Debug: bump to drop every cached patch and re-sample (density edits). */
  resampleGen: number;
  /** Master switch (the GUI's off button). */
  enabled: boolean;
  /** Patch grid edge, metres. Also the atlas block's world size. */
  patchM: number;
  /** Samples per patch edge (1 m spacing at patchM 8): the cut/density grid the
   * vertex shader bilinear-samples for the ground under each blade. */
  gridN: number;
  atlasBlocks: number;
  /** New patches built per rebuild no matter what the clock says (the progress
   * floor, PV-a's rule: a time budget alone cannot make progress when the CPU is
   * saturated) and the millisecond cap once the floor is met.  the 3060 spent
   * 4 rebuilt patches and ~940 atlas rows a second at a stopped camera: with `farM`
   * 200 m the disc is pi*200^2/64 = 1 963 patches, so a floor of 4 at ~50 fps fills
   * it in ~10 s - longer than any measurement window. The floor is now 8 with a 3 ms
   * cap (a rebuild of 4 costs 3.1 ms on the 3060, so ~8 land in ~4 ms): the fill ends
   * in about 4 s and `info().grass.done` says when. Steady state is not the builds -
   * at 1 629 cached patches a rebuild spends ~3 ms on the eviction scan, the ring
   * walk and the sort, which is why grassSystem.ts stops rebuilding once the walk is
   * complete. */
  patchesPerFrame: number;
  patchBudgetMs: number;
  /** Rebuild the patch list when the camera has moved this far (m) or turned
   * this many degrees since the last rebuild. */
  rebuildDistM: number;
  rebuildTurnDeg: number;
  /** Staleness beyond `rebuildDistM` while a rebuild bakes (camera walk or
   * gate teleport); the tier margin adds it, or a stale bucket under-submits. */
  bakeWalkM: number;
  /** The dry-tip band [pale fraction of the blade, per-blade spread of where it starts]: the shipped [0.25, 0.07] IS the literal band the blade shader used before the habitat bridge (tips from `up` 0.68-0.82), so the live grass is unchanged. `uDryTip` in grass/bladeColour.glsl, docs/G13_HABITAT.md 4 H3. */
  dryTip: readonly [number, number];
  /** Tone patchwork wavelength in m, `uTonePatchM` in grass/bladeColour.glsl: sward light/dark patches at the scale a composition names. 0 = off, the shipped value, docs/G13_HABITAT.md 4 H3. */
  tonePatchM: number;
  /** The tone patchwork's SHAPE, read only while tonePatchM > 0, so the shipped
   * field never sees them: `toneWarpFrac` pushes the lattice off its own grid (a
   * domain warp - at 0 the plateaus meet in STRAIGHT lines and read as rectangles),
   * `toneFeatherScale` (tone-field cells) and `toneFeatherGain` feather the value so
   * no edge stays a line. `toneStraw` is the linear colour a dry sward turns toward
   * where the patch says WARM, `toneStrawK` how hard (a composition names it). */
  toneWarpFrac: number;
  toneFeatherScale: number;
  toneFeatherGain: number;
  toneStraw: readonly [number, number, number];
  toneStrawK: number;
  /** Moisture -> blade height, `mix(x, y, moisture)` of the baked field: wet ground grows the sward tall, dry ground short. `uMoistHeight` in grass.vert; [1, 1] = off, the shipped value, and a composition raises it through config/habitatLab.ts `habitatGrass()` (docs/G13_HABITAT.md 4 H3). */
  moistHeight: readonly [number, number];
  /** Grass height multiplier inside the forb rosette mask (`uForbTuck` in
   * grass.vert): the turf under a flower draws at this fraction of its height,
   * so the head clears the sward at eye level. 1 = no tuck. */
  forbTuckFrac: number;
  /** The radius the shot harness waits for: every patch inside it is built, so
   * the frame's near ground is complete while the far field still streams. */
  settleM: number;
  /** `?veg=test`: patches within this radius of the frozen pose only. */
  testPatchM: number;
  /** Blade-count multiplier per quality preset (SwiftShader shots and laptops). */
  qualityScale: Record<'low' | 'medium' | 'high', number>;
  /** Master density multiplier over both kinds (the GUI's grass slider). It
   * scales the shader's density test, so a lower value thins the field in place
   * rather than moving blades. */
  /** Dry-ground thinning (ground request 12-30, "not full grass"): every grass and
   * moss density is multiplied by floor + (1 - floor) x smoothstep(lo, hi, moisture),
   * on the CPU (world/scatter/grassPatch densityAtQuery) and in the terrain's cover
   * term (render/tsl/terrainShadeTsl grassCoverTsl) alike, so the soil the ground
   * shows between tufts is where the blades actually thin. */
  dryThin: { readonly lo: number; readonly hi: number; readonly floor: number };
  densityScale: number;
  /** (lo, hi) in dry-field units (-0.5..0.5): where the palette goes lush->straw.
   * Shared with the ground's under-tint for the same reason. */
  dryRamp: readonly [number, number];
  /* straw is a per-blade SHARE, never the
   * whole population. (base, dryMax) fraction of blades drawn straw: the dry
   * field raises the share from `base` (lush ground) to at most `dryMax`
   * (genuinely dry ground) - a dry patch may NEVER turn every blade gold
   * (the worm-cam failure, docs/G5C_NO_COLOUR_BAND.md §7). The same share
   * drives the floor colour (bladeMeanCol, lib/meadow.glsl): the floor is the
   * coverage-weighted blade mean, so one number, one colour per xz. */
  strawShare: readonly [number, number];
  /** the floor:blade calibration factor (calibrate ONCE at
   * hill_near 70-80 m, then verify, never re-tune per pose). The under-grass
   * floor is `bladeMeanCol x this` - it folds the mean root-AO / tip-shade /
   * ground-pull of the rendered blades into the floor albedo. */
  floorBladeGain: number;
  /** the live blade ambient up-bias `k`; real mode replaces it (REAL_V1.sward.ambientUpBias). */
  bladeAmbientUp: number;
  /** the ONE meadow-base palette - the under-grass floor in lib/ground.glsl and the
   * blade soil in grass.vert.glsl both call `meadowBase()` (lib/meadow.glsl)
   * with these values, so ground and blades can never disagree again.
   * Linear-light colours; the target floor with `?blades=0` at the user cam is
   * sRGB ~(60,69,38), G/R 1.15-1.25, B/R 0.55-0.65. */
  meadow: {
    /** Yellow-green body of the sward floor. */
    lushColour: readonly [number, number, number];
    /** Dry straw end of the mix (cap = strawCap, was a hard 0.18). */
    strawColour: readonly [number, number, number];
    /** Dead thatch brown, ref 01's gap colour ~sRGB (95,80,50). */
    thatchColour: readonly [number, number, number];
    /** Max straw share in the floor (raised 0.18 -> 0.30). */
    strawCap: number;
    /** +-swing the 4-12 m patch field puts on the straw/thatch mix weights. */
    patchGain: number;
    /** Base thatch share (~20-30 %). */
    thatchMix: number;
    /** Value scalar replacing the old `* 0.65` floor darkening. */
    value: number;
  };
  /** The tuft fan: how far each fan blade stands off the slot centre
   * (m), and the height scale of fan blade 0/1/2. */
  tuftBladeR: number;
  tuftHeights: readonly [number, number, number];
  /** The two kinds drawn by the one program. */
  grass: GrassKindTuning;
  moss: GrassKindTuning;
  /** the INNERMOST ring, 0-8 m - a short thin turf
   * that fills the gaps the blade carpet leaves at reading distance. Same
   * density field, same rules; 3 fans, 3 segments, 4-15 cm, dissolves out by
   * 8 m into the normal carpet. */
  turf: GrassKindTuning;
  /** the WRAPPED NEAR LATTICE kind - the innermost population, 0..farM, the
   * turf's shape on a fixed-world lattice wrapped into a camera-centred window
   * (nearWrap.ts): `farM` MUST stay <= `nearWindow.windowM / 2` (tested). */
  near: GrassKindTuning;
  /** The window/tile the near lattice lives in. */
  nearWindow: NearWindow;
  /** Far shell `?gFar=1`: tip-stroke field + the blade cut (far.ts). */
  far: FarShell;
  /** Near boost `?gNear=1`: vertex-taper taller/wider near blades + straw kill (nearBoost.ts). */
  nearBoost: NearBoost;
  /** Palette pull `?gTone=1`: deeper shell gaps, darker tips, greener blades (tone.ts). */
  tone: TonePull;
}

/** the wrapped near-lattice window + its height/density tile (nearGrassSystem.ts). */
export interface NearWindow {
  /** `?near=0` / GUI kill switch. */
  enabled: boolean;
  /** Window edge, metres; `slots` points over windowM^2, wrapping at +-windowM/2. */
  windowM: number;
  /** Slot count; the lattice is sqrt(slots) per edge, so a perfect square. */
  slots: number;
  /** Jitter half-range, metres, added to the wrapped lattice point (world). */
  jitterM: number;
  /** Height/normal/density tile edge, metres, camera-centred; windowM + margin
   * <= tileM keeps the window inside. */
  tileM: number;
  /** Texels per tile edge (RGBA16F: r height-baseY, gb normal.xz, a density). */
  tileN: number;
  /** Bake wall-clock budget per frame, ms (rows are baked until it expires). */
  bakeBudgetMs: number;
  /** Hide the lattice when the eye is higher than this above its ground (m):
   * above eye-height+jump the blades are sub-pixel, the draw is waste (+0.8 ms). */
  maxAglM: number;
}
