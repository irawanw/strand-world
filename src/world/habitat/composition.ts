/* world/habitat/composition.ts - the SHAPE of a composition, plus the check
 * every composition file must pass (docs/G13_HABITAT.md 3b: "a composition is a
 * list of layers", "a unit test loads every composition file").
 * Purpose: the meadow slope is one example of a composition; the engine is this
 * file plus habitat.ts and record.ts. Config files under
 * src/config/habitat/compositions/ are data typed by these interfaces, so a new
 * terrain type is a new file, not a new code path.
 * Inputs: a HabitatComposition and the asset registry it names slots in.
 * Outputs: `validateComposition` (a list of problems, empty = ship),
 * `habitatScore` (bands x co-location for one layer), `applyGrassOverride`.
 * Invariants: pure, no three.js, no config import (the registry is a parameter,
 * so this module cannot pull the config graph into world/). NO numeric literal
 * except 0, 1, 0.5.
 * How to change safely: a new ground rule needs a field here, the validator
 * line for it, and the config row - the test fails until all three exist, which
 * is the point of validating rather than trusting. */
import { bandIsOrdered, type Band } from './band';
import { HABITAT_BANDS, habitatAt, type HabitatBands, type HabitatFrame } from './habitat';
import { colocateGain, type CoLocationRule, type HabitatRecord } from './record';

/** Scales 2 and 3 of the placement model: the ribbon a layer grows in, and the
 * holes and dense spots inside it. The forb field's SpeciesComposition extends
 * this same list, so a layer and a species cannot mean different things by the
 * same word (and the dupBlocks rule keeps it that way). */
export interface DriftPatchRules {
  /** Noise period ACROSS the drift's long axis, metres. Bigger = longer,
   * straighter ribbons. Unit: metres. Safe 10-120. Read by flowerField. */
  readonly driftLongM: number;
  /** Height window that sets the ribbon's WIDTH across the slope: the band
   * half-width in metres is about driftBandHM / tan(slope). Smaller = a
   * tighter ribbon on the same slope. Unit: metres. Safe 0.5-6. Read by
   * flowerField. */
  readonly driftBandHM: number;
  /** Share of the drift noise (0..1 after the remap) that must be exceeded to
   * be inside a drift. HIGHER = RARER, more empty meadow. Unit: 0..1 noise.
   * Safe 0.4-0.9. Read by flowerField. */
  readonly driftCover: number;
  /** Noise width of the drift's soft edge. Bigger = a feathered border (more
   * cells at partial weight, fewer hard ribbons). Unit: 0..1 noise. Safe
   * 0.02-0.3. Read by flowerField. */
  readonly driftEdge: number;
  /** Noise period of the inside-of-drift holes, metres. Bigger = bigger bare
   * spots. Unit: metres. Safe 2-20. Read by flowerField. */
  readonly patchM: number;
  /** Same meaning as driftCover, for the patch noise. HIGHER = sparser. Unit:
   * 0..1 noise. Safe 0.3-0.8. Read by flowerField. */
  readonly patchCover: number;
  /** Chance a cell outside every drift still hosts a lone plant. Bigger = a
   * looser, noisier edge; 0 = a bare border (pops). Unit: probability. Safe
   * 0-0.05. Read by flowerField. */
  readonly stragglerRate: number;
}

/** What a layer may be drawn by: an asset slot, never a model object. */
export interface HabitatLayer extends DriftPatchRules {
  /** a key of the asset registry (config/habitat/assets.ts) */
  readonly slot: string;
  readonly bands: HabitatBands;
  /** nothing stands on ground steeper than this, degrees; absent = 38 */
  readonly steepDeg?: number;
  /** where a map knows the land: 'brush' = only among scrub and trees, 'open' = only on open grass; absent = everywhere */
  readonly land?: 'brush' | 'open';
  readonly colocate?: readonly CoLocationRule[];
  readonly density: number;
  readonly clumpPlants: readonly [number, number];
  readonly clumpSigmaM: number;
  /** For a layer drawn by a SCATTER kind (the shrub, docs/G13_HABITAT.md 5 H5c):
   * the chance a candidate on ground this layer scores 1.0 becomes a plant. The
   * forb field bakes its own per-cell count, so `density` is enough there; a
   * scatter kind draws candidates on its own lattice and needs the absolute
   * number. ABSENT means the lab has no opinion and the kind's shipped density
   * rule stays - which is every layer today except the one being tuned.
   * Unit: probability per candidate. Safe 0.02-0.4.
   * Read by config/habitat/labLayerScore.ts, nowhere else. */
  readonly plantRate?: number;
  /** R1 (planner 23:57): where THIS composition wants this forb species' HEAD TOP
   * to sit, in metres ABOVE the blade top of the cell it grows in, and what share
   * of the heads sit at the BOTTOM of that band (partly hidden, as in
   * reference/daisy). The stem is SOLVED from it by config/habitat/forbHeads.ts -
   * the review's complaint was that a head floats (7.8x, 9.8x, 10.5x over the
   * sward the frame draws, 0 % hidden), and the answer is a target the composition
   * owns, not a multiplier picked by hand. Read only while the habitat lab is
   * armed (`habitatForbHeads`), so the live field's flowers never see it. */
  /** R4 (executor 11-09 04:05): a layer may PLANT a species the shipped table
   * parks. `planted` in config/flowerComposition.ts is a parking switch and the
   * forb bake skips an unplanted row (`world/scatter/flowerField.ts`), so before
   * this a composition could reshape a species already in the field but never
   * introduce one - which is what "the composition says what the plot grows" has
   * been missing. Absent = the row's own switch, i.e. every layer written before
   * R4 and the whole shipped world: the bridge runs only while the lab is armed.
   * Read by config/habitat/flowerBridge.ts, nowhere else. */
  readonly planted?: boolean;
  readonly headAboveM?: readonly [number, number];
  readonly hiddenFrac?: number;
  /** R2 (planner 00:16): how much of THIS rock is below the ground it stands in,
   * as a fraction of its OWN height - the scatter multiplies it by the instance's
   * height, so a fist-sized stone is buried by the same share as a boulder.
   * Absent = the scatter kind's own `sinkFrac`, which is the shipped world. */
  readonly sinkFrac?: number;
  /** R2: the ring of trodden ground at the stone's foot, metres, and how far it
   * reads as the trail's dirt rather than meadow (`footDirtFrac`, 0 = off). The
   * ring is what replaces the hard line where the rock model meets the terrain:
   * ground, rock and sward all change across it, none of them on an edge. */
  readonly footRingM?: number;
  readonly footDirtFrac?: number;
  /** R2: that dirt's colour - the ground's own brightness times this, so a
   * composition with a warm foot says so here and nowhere in the shader. */
  readonly footTint?: readonly [number, number, number];
  /** R2: how far the sward DIPS right against the stone (`grassTuckFrac`, 0 =
   * off), so the blades tuck under its foot instead of poking through the base. */
  readonly grassTuckFrac?: number;
  /** R2b (planner 01:17): how far the FOOT ring's outer border is ragged, as a
   * fraction of its own radius (+- half of it, hashed per mask texel). A trodden
   * foot is not a compass stroke: 0 is a circle, which reads as a decal. */
  readonly footJitterFrac?: number;
  /** R2e (planner 02:56): how much of the foot the SWARD grows back into - 0 is a
   * solid band of bare ground (the oil-spill read), 1 is no foot at all. */
  readonly footBreakFrac?: number;
  /** R2e: how far the blades nearest the stone are DARKENED (the stone's own
   * occlusion) instead of the ground being painted. 0 = off. */
  readonly footShadeFrac?: number;
  /** R2b: how far the sward at the stone's foot LEANS against it, radians of tip
   * lean at full ring weight. The direction is the foot ring's own gradient. */
  readonly grassLeanFrac?: number;
  /** For a layer drawn by a SCATTER kind: the floor that kind's cluster field may
   * not go below ON THIS LAYER'S GROUND. The shipped floor belongs to the shipped
   * density rule's idea of where the kind grows; on ground only the composition
   * names, the cluster noise sits at that floor and strangles the drift before it
   * starts. Absent = the kind's own floor (identity). Bigger = a thicker, more
   * even drift; the cluster field still makes the thin parts.
   * Unit: a density multiplier, like the kind's `clusterFloor`. Safe 0.2-0.8.
   * Read by config/habitat/labLayerScore.ts, nowhere else. */
  readonly clusterFloor?: number;
}

export interface TrailRules {
  readonly dirtSlot: string;
  readonly pebbleSlot: string;
  /** the centreline, flat world metres [x0, z0, x1, z1, ...]. A POLYLINE, not a
   * baked mask, so H6 can hand it a whole path network (docs/G13_HABITAT.md 4
   * H2). Laid along the contour by tools/trail_path.mjs, which measures the
   * ground the path crosses; the numbers here are that measurement's output. */
  readonly path: readonly number[];
  /** metres; the path wobbles between these two widths along its length */
  readonly widthMinM: number;
  readonly widthMaxM: number;
  readonly wobbleM: number;
  /** F0: the cell of that wobble's noise, metres. Read once per sample it is white
   * noise, and a border that steps between neighbouring samples cannot join round. */
  readonly wobbleCellM?: number;
  /** grass is zeroed in the core, shortened at the edge (docs/G13_HABITAT.md 4 H2) */
  readonly coreGrassZero: boolean;
  /** R3b: what share of the core influence is BARE ground rather than merely
   * trodden. `core` saturates only on the axis, so `1 - core` killed grass in a
   * quarter-metre line down a 0.6-1.8 m path (`tools/hab_width.mjs` measured
   * 0.25 m of bare ground at the standing cam). 0.5 = the path's own nominal
   * width. Absent = 1, which is the old axis-only kill. */
  readonly coreKillFrac?: number;
  /** F3b: metres by which the forb kill is dilated off the walked core (0 = the
   * old point test). The strip the GPU draws wanders with its bay noise, so a
   * head judged just off the core can still land on visible dirt. */
  readonly forbKillMarginM?: number;
  readonly edgeWidthM: number;
  readonly edgeShortFrac: number;
  /** forbs like the worn edge; the gain is what H5 tunes against the refs */
  readonly forbEdgeGain: number;
  /** linear multiplier on the trail dirt's look tint, LAB-ONLY: the shared dirt row
   * in config/materials.ts paints every drainage line in the live world, so the
   * worn path's colour has to be the composition's own. Applied in the terrain
   * shader (`trailDirtLook` x `uTrailDirtTint`) and weighted by the trail's edge -
   * never swapped onto the row, which is encoded once and used over the map. */
  readonly dirtTint?: readonly [number, number, number];
  /** metres of lateral swing the contour-walked centreline was given, and the
   * arc-length wavelength of that swing: how far off the measured contour the path
   * wanders and how often it crosses back. Recorded here because it is the law the
   * polyline was laid with - the ground reads the POLYLINE, not these two numbers,
   * so changing them means re-laying the path, not rebuilding. */
  readonly wanderM?: number;
  readonly wanderWavelengthM?: number;
  /** the polylines that FOLLOW `path` in the walk order. The scan reads one flat
   * chain of consecutive pairs, so polyline N+1 must START at polyline N's last
   * point: the join is then a zero-length segment and draws nothing. A polyline that
   * starts anywhere else grows a phantom strip across the plot, which is the V the
   * review called out. A fork is therefore four polylines - up to the fork, out
   * along the fork, straight back along it, on up the trunk - and the walk back is
   * the fork's own ground, not a chord. `fadeOutM` tapers a polyline's last metres
   * to nothing, so a side track runs out instead of stopping on a line. */
  readonly chain?: readonly {
    readonly path: readonly number[];
    readonly fadeOutM?: number;
    /** P3k: the FIRST metres over which this polyline runs in from nothing (the CPU twin
     * `trailShapeOf` reads it; without it the start cap of a link paints a bare disc). */
    readonly fadeInM?: number;
  }[];
  readonly widthWaveM?: number;
  /** metres over which the trunk's FIRST point runs in from nothing (the same taper
   * a branch's `fadeOutM` gives its end). The rule the review set: a track never ends
   * in a turn or a cut, it ends by fading. */
  readonly fadeInM?: number;
}

export interface RockSkirtRules {
  readonly rockSlot: string;
  readonly ringMinM: number;
  readonly ringMaxM: number;
  readonly grassRaiseFrac: number;
  readonly flowerGain: number;
  readonly soilDarken: number;
}

export interface GrassStructure {
  readonly grassSlot: string;
  readonly tuftMinM: number;
  readonly tuftMaxM: number;
  /** blade height at dry / at moist, as a multiple of the base sward */
  readonly heightDryFrac: number;
  readonly heightMoistFrac: number;
  /** 0..1 of the blade length that turns pale at the tip */
  readonly dryTipFrac: number;
  readonly tonePatchM: number;
  /** how hard this composition pulls its sward toward the grass config's straw colour
   * where the tone field says it is warm. 0 = the tone patch only shifts lightness,
   * which is what made the lab meadow read DARKER than the world around it. */
  readonly toneStrawFrac: number;
  /** The tuft's SHAPE, none of which the shipped sward names: 0..1 how far the
   * square clump cell maps onto its inscribed disk, (amplitude, count) of the
   * lobes on that outline, the cell size of the fbm field that names the BARE
   * cells and the 0..1 cut under which a cell is bare. */
  readonly clumpRound?: number;
  readonly clumpLobes?: readonly [number, number];
  readonly clumpEmptyFieldM?: number;
  readonly clumpEmptyCut?: number;
  /** Multiplier on the base carpet's height, which is what keeps the ground
   * covered between tufts. */
  readonly carpetHeightUp?: number;
}

/** A composition's opinion about the live grass config. Deliberately a flat
 * number/array record instead of `Partial<GrassTuning>`: world/ must not import
 * the grass config graph, and the composition test checks these keys against
 * the real GRASS_V1 object, which is where the type is actually known. */
export type GrassOverride = Readonly<Record<string, number | readonly number[]>>;

/** How the LAB softens the ground the sward stands on: a gap becomes a darker
 * shade of the LIVE lush blade colour instead of soil. `softenK` is the mix
 * weight at the FINAL albedo (scaled by the grass cover, and by 1 - the trail's
 * edge weight so the worn strip is never touched); `bladeShade` darkens the lush
 * colour so a gap still reads as a gap. Absent = the shader's (off) behaviour,
 * so the live field is byte-identical. */
export interface GroundSoften {
  readonly softenK: number;
  readonly bladeShade: number;
}

/** The six blade-detail switches of docs/R1_GRASS.md R1a, one per feature, each 0 or 1. They are
 * switches and not amounts: the shipped number behind each one lives in config/grass/bladeDetail.ts
 * (`BLADE_LOOK_V1`), and a plot that leaves the block out - or a page with the lab closed - gets
 * zeros, which is the look the live page renders today. */
export interface BladeDetailArms {
  readonly crease: number;
  readonly spread: number;
  readonly back: number;
  readonly vein: number;
  readonly kink: number;
  readonly hair: number;
}

export interface HabitatComposition {
  readonly name: string;
  readonly sunFacingRad: number;
  readonly layers: readonly HabitatLayer[];
  readonly trail: TrailRules;
  readonly rockSkirt: RockSkirtRules;
  readonly grass: GrassStructure;
  readonly grassOverride: GrassOverride;
  readonly groundSoften?: GroundSoften;
  readonly grassLook?: BladeDetailArms;
}

/** The registry, in whatever shape the config file declares it. Taken as a
 * parameter so world/ never imports config/ (the dependency direction the
 * architecture rule asks for). */
export interface AssetRegistry {
  readonly [slot: string]: { readonly kind: string; readonly model: string };
}

export function habitatScore(
  rec: HabitatRecord,
  layer: HabitatLayer,
  frame: HabitatFrame
): number {
  return habitatAt(rec, layer.bands, frame) * colocateGain(rec, layer.colocate ?? []);
}

/** A NEW grass tuning with this composition's overrides on top. `base` is never
 * touched - the live grass must keep its own numbers while the lab runs a
 * different set (docs/G13_HABITAT.md 3b), and the test proves it. */
export function applyGrassOverride<T extends object>(base: T, override: GrassOverride): T {
  return { ...base, ...override } as T;
}

/** Every problem with a composition, as human-readable strings; empty means
 * the file is loadable. Called by the test, and by anything that ships a new
 * composition file (a lab `?comp=` load should refuse a bad file out loud). */
export function validateComposition(comp: HabitatComposition, assets: AssetRegistry): string[] {
  const bad: string[] = [];
  const ok = (yes: boolean, what: string) => {
    if (!yes) bad.push(what);
  };
  ok(comp.name.length > 0, 'composition has no name');
  ok(comp.grass.tuftMinM > 0 && comp.grass.tuftMinM <= comp.grass.tuftMaxM, `${comp.name}: grass tuft range must be positive and min <= max`);
  ok(comp.grass.heightDryFrac > 0 && comp.grass.heightDryFrac <= comp.grass.heightMoistFrac, `${comp.name}: grass heightDryFrac must be positive and <= heightMoistFrac`);
  ok(comp.grass.dryTipFrac >= 0 && comp.grass.dryTipFrac <= 1 && comp.grass.tonePatchM >= 0, `${comp.name}: dryTipFrac must be 0..1 and tonePatchM positive`);
  ok(Number.isFinite(comp.sunFacingRad), `${comp.name}: sunFacingRad is not finite`);
  for (const l of comp.layers) {
    const at = assets[l.slot];
    ok(!!at, `layer "${l.slot}" names a slot that is not in the asset registry`);
    for (const name of HABITAT_BANDS) {
      const b = l.bands[name] as Band | undefined;
      if (b) ok(bandIsOrdered(b), `layer "${l.slot}" band ${name} is not a <= b <= c <= d`);
    }
    ok(l.driftLongM > 0 && l.driftBandHM > 0, `layer "${l.slot}" drift scales must be positive`);
    ok(l.patchM > 0, `layer "${l.slot}" patchM must be positive`);
    ok(inRange(l.driftCover) && inRange(l.patchCover), `layer "${l.slot}" cover thresholds must be 0..1`);
    ok(l.driftEdge > 0 && inRange(l.stragglerRate), `layer "${l.slot}" driftEdge / stragglerRate out of range`);
    ok(l.clumpPlants[0] <= l.clumpPlants[1], `layer "${l.slot}" clumpPlants is not min <= max`);
    ok(l.clumpSigmaM >= 0 && l.density >= 0, `layer "${l.slot}" clumpSigmaM / density negative`);
    if (l.plantRate !== undefined) ok(inRange(l.plantRate), `layer "${l.slot}" plantRate must be 0..1`);
    if (l.headAboveM !== undefined || l.hiddenFrac !== undefined) {
      ok(l.headAboveM !== undefined && l.hiddenFrac !== undefined, `layer "${l.slot}" needs headAboveM AND hiddenFrac`);
      if (l.headAboveM !== undefined)
        ok(l.headAboveM[0] >= 0 && l.headAboveM[1] > l.headAboveM[0] && l.headAboveM[1] <= 1, `layer "${l.slot}" headAboveM must be 0..1 m, min < max`);
      if (l.hiddenFrac !== undefined) ok(inRange(l.hiddenFrac), `layer "${l.slot}" hiddenFrac must be 0..1`);
    if (l.sinkFrac !== undefined) ok(l.sinkFrac >= 0 && l.sinkFrac <= 1, `layer "${l.slot}" sinkFrac must be 0..1`);
    if (l.footRingM !== undefined) ok(l.footRingM > 0, `layer "${l.slot}" footRingM must be positive`);
    if (l.footDirtFrac !== undefined) ok(inRange(l.footDirtFrac), `layer "${l.slot}" footDirtFrac must be 0..1`);
    if (l.footJitterFrac !== undefined) ok(inRange(l.footJitterFrac), `layer "${l.slot}" footJitterFrac must be 0..1`);
    if (l.grassLeanFrac !== undefined) ok(inRange(l.grassLeanFrac), `layer "${l.slot}" grassLeanFrac must be 0..1`);
    if (l.footBreakFrac !== undefined) ok(inRange(l.footBreakFrac), `layer "${l.slot}" footBreakFrac must be 0..1`);
    if (l.footShadeFrac !== undefined) ok(inRange(l.footShadeFrac), `layer "${l.slot}" footShadeFrac must be 0..1`);
    if (l.grassTuckFrac !== undefined) ok(inRange(l.grassTuckFrac), `layer "${l.slot}" grassTuckFrac must be 0..1`);
    if (l.footTint !== undefined) ok(l.footTint[0] > 0 && l.footTint[1] > 0 && l.footTint[2] > 0, `layer "${l.slot}" footTint must be positive`);
    }
    if (l.clusterFloor !== undefined) ok(inRange(l.clusterFloor), `layer "${l.slot}" clusterFloor must be 0..1`);
    for (const r of l.colocate ?? []) {
      ok(r.withinM > 0 && r.gain > 0, `layer "${l.slot}" co-location ${r.near} needs withinM > 0 and gain > 0`);
      if (r.fromM !== undefined)
        ok(r.fromM >= 0 && r.fromM < r.withinM, `layer "${l.slot}" co-location ${r.near} fromM must be 0 <= fromM < withinM`);
    }
  }
  ok(comp.trail.widthMinM <= comp.trail.widthMaxM, 'trail width is not min <= max');
  ok(comp.trail.path.length >= 4 && comp.trail.path.length % 2 === 0, 'trail path needs at least two [x,z] pairs');
  ok(!!assets[comp.trail.dirtSlot] && !!assets[comp.trail.pebbleSlot], 'trail names a slot that is not in the registry');
  ok(assets[comp.trail.dirtSlot]?.kind === 'material', 'trail dirtSlot must be a material');
  ok(comp.trail.wobbleM >= 0 && inRange(comp.trail.edgeShortFrac), 'trail wobble / edgeShortFrac out of range');
  ok(comp.trail.coreKillFrac === undefined || inRange(comp.trail.coreKillFrac), 'trail coreKillFrac out of range');
  ok(comp.rockSkirt.ringMinM <= comp.rockSkirt.ringMaxM, 'rock skirt ring is not min <= max');
  ok(inRange(comp.rockSkirt.grassRaiseFrac) && inRange(comp.rockSkirt.soilDarken), 'rock skirt fractions must be 0..1');
  ok(comp.grass.tuftMinM <= comp.grass.tuftMaxM, 'grass tuft range is not min <= max');
  ok(comp.grass.tonePatchM >= 0 && inRange(comp.grass.dryTipFrac), 'grass tonePatchM / dryTipFrac out of range');
  ok(inRange(comp.grass.toneStrawFrac), 'grass toneStrawFrac out of range');
  return bad;
}

function inRange(v: number): boolean {
  return Number.isFinite(v) && v >= 0 && v <= 1;
}
