/* labLayerScore.ts - a scatter kind's density, asked of the COMPOSITION instead
 * of the kind's own rule (docs/G13_HABITAT.md 5, H5c).
 *
 * Purpose: the shrub role in the reference meadows is a DRIFT on dry convex
 * ground, never a shrub in a hollow - and the shipped shrub rule wants DAMP
 * gentle ground, which is why the role reads wrong in the pictures. The
 * composition already describes the ground the refs show; this hands that
 * description to the scatter as its density, the same way `habitatGrass` hands
 * the grass its overrides (docs/G13_HABITAT.md 3b): one table decides the WHERE
 * of grass, flowers and shrubs, and the kind's own opinion is what the lab is
 * testing, not a second authority.
 *
 * Inputs: the asset slot the layer draws, plus the height and material fields the
 * placement already holds.
 * Outputs: a density function returning the composition's probability, or `null`
 * for "the lab has no opinion" - the lab closed, no layer with that slot, or a
 * layer with no `plantRate`. `null` is the identity: the scatter keeps the rule it
 * always had, term for term, so the shipped world is untouched.
 * Invariants: the record comes from world/habitat/fieldRecord.ts, so a shrub and a
 * forb standing side by side are judged on the same slope, aspect and distance to
 * the path. The composition's number is a DENSITY, not a gate: the scatter's shore
 * ramp and cliff-face reject still multiply on top, so a shrub never lands on a
 * beach. The clustering is the KIND's cluster field, handed in as `cluster` and
 * only floored by the layer's `clusterFloor` - the composition never builds a
 * second noise, which is the difference between one drift model and two. The layer lookup is
 * memoised per composition because this runs once per candidate.
 * How to change safely: a new slot is a name in a composition file plus the string
 * the kind passes; nothing here changes. A new BAND goes through HabitatBands +
 * habitatAt + validateComposition in one commit. Numbers live in the composition
 * file and are listed in docs/TUNING.md. */
import type { ForbHeadTarget } from './forbHeads';
import type { ScatterKindTuning } from '../scatterKinds';
import type { HeightField } from '../../world/height/height';
import type { FieldProbe } from '../../world/materials/splat';
import { habitatScore, type HabitatComposition, type HabitatLayer } from '../../world/habitat/composition';
import { fieldRecordAt, type FieldRecordIndex } from '../../world/habitat/fieldRecord';
import type { LabDensity } from '../../world/scatter/scatter';
import { habitatLabComposition, habitatLabOn, habitatLabSkirt, habitatLabTrail } from '../habitatLab';
import { HABITAT_ASSETS_V1 } from './assets';
import { bushScatterTweak, type BushScatterTweak } from './bushClump';

let cacheComp: HabitatComposition | null = null;
const cache = new Map<string, HabitatLayer | null>();

function layerOf(comp: HabitatComposition, slot: string): HabitatLayer | null {
  if (comp !== cacheComp) {
    cacheComp = comp;
    cache.clear();
  }
  const hit = cache.get(slot);
  if (hit !== undefined) return hit;
  const found = comp.layers.find((l) => l.slot === slot) ?? null;
  cache.set(slot, found);
  return found;
}

/** Nothing to measure against: `colocateGain` reads that as exactly 1. */
const NO_INDEX: FieldRecordIndex = { trail: null, rock: null };

/** What the point can be measured against, in the world the lab is looking at.
 * Only asked for a layer that HAS co-location rules, because building the rock
 * index of a plot is not free and a layer without rules never reads it. */
function labIndex(): FieldRecordIndex {
  /* P3f (planner 01:45): the worn path only enters a RECORD inside the lab. `?trail=`
   * arms the path's uniforms, the sward kill and the splat rows - not the composition's
   * plant scoring - and `colocateGain` turns a FINITE trail distance into a per-species
   * gain across the whole reach of the rule; a trail is a drift ribbon tens of metres
   * wide (record.ts's own words), which is how a path-only arm thinned the near daisies
   * over a wide area with no shader involved. Unarmed answers Infinity = gain exactly 1. */
  return { trail: habitatLabOn() ? habitatLabTrail() : null, rock: habitatLabSkirt()?.distance ?? null };
}

/** Whether the armed composition draws this kind AT ALL, which the renderer asks
 * instead of the blunt "the lab is open" switch it used to use: a plot whose
 * composition does not claim the role must look exactly as it always did (the
 * grass and rock plots have no shrub layer, and shrubs in them would bury the
 * strip being judged), while a plot that does claim it is the only place a drift
 * can be tuned at all. Closed lab answers `true`, so the shipped world draws
 * whatever its own config enables - this is never a second opinion. */
export function habitatLabPlacesSlot(slot: string): boolean {
  const comp = habitatLabComposition();
  if (!comp) return true;
  /* P3b (planner 23:26, order 2a): a composition that names NO plant layers is not a
   * plot with an opinion about every species - it is the live world with ONE thing
   * changed (`liveTrail` changes only the ground). Answering "no" here erased the
   * shipped forb field and the daisies right of the cam at c1 went with it, which is
   * what the pair showed. Abstain, the same answer `habitatLayerDensity` gives for
   * ground its layer does not claim. */
  if (comp.layers.length === 0) return true;
  const layer = layerOf(comp, slot);
  return layer !== null && layer.plantRate !== undefined;
}

/** The density the habitat lab wants for a layer, or a rule that always answers
 * `null` - which the scatter reads as its own shipped rule. */
export function habitatLayerDensity(
  slot: string,
  height: Pick<HeightField, 'heightAt'>,
  fields: FieldProbe
): LabDensity {
  return (x, z, q, cluster) => {
    const comp = habitatLabComposition();
    if (!comp) return null;
    const layer = layerOf(comp, slot);
    if (!layer || layer.plantRate === undefined) return null;
    const rec = fieldRecordAt(height, fields, layer.colocate ? labIndex() : NO_INDEX, x, z, q);
    const score = habitatScore(rec, layer, { sunFacingRad: comp.sunFacingRad });
    /* Ground the bands reject is NOT a verdict of "nothing here" - it is the
     * composition ABSTAINING, so the kind's own shipped rule answers. Returning 0
     * here emptied the frame: the review showed the shrubs and the far bushes gone
     * across the whole mid-slope, because this plot's drift claims only the dry
     * convex shoulder and the shipped rule covers everything else. Only ground the
     * layer actually places becomes the composition's. */
    if (score <= 0) return null;
    /* The drift's small-scale clumping stays the kind's cluster FIELD (nobody
     * re-derives noise here); the composition only lifts its floor, because the
     * shipped floor belongs to the shipped rule's ground and this layer's ground
     * is not that. No `clusterFloor` = the kind's own mask, term for term. */
    const mask = layer.clusterFloor === undefined ? cluster : Math.max(cluster, layer.clusterFloor);
    return score * layer.plantRate * mask;
  };
}

/** What the composition wants its SHRUB scatter to be, or null while the habitat
 * lab is closed - the IDENTITY the shipped scatter reads (planner 21:00 1, 2),
 * the same pattern as `habitatTrailGrassMul` returning 1 off the path. Closed,
 * `createBushScatter` gets the shipped sizes on the shipped cell grid; armed, the
 * layer's clump numbers become this kind's cell lattice, its candidates per cell
 * and its per-cell all-or-none octave, and the composition's OWN asset row sizes
 * the shrub. Nothing here can move the live field. */
export function habitatBushScatterTweak(): BushScatterTweak | null {
  const comp = habitatLabComposition();
  if (!comp) return null;
  const layer = comp.layers.find((l) => l.slot === BUSH_SCATTER_SLOT);
  const asset = HABITAT_ASSETS_V1[BUSH_SCATTER_SLOT];
  if (!layer || !asset) return null;
  return bushScatterTweak(layer, asset.scaleRange);
}

/** the composition slot whose plants a SCATTER kind places, not the forb field -
 * the only layer the override above can speak to. */
const BUSH_SCATTER_SLOT = 'fieldBush';

/** R1 (planner 23:57): what this composition wants this forb species' HEADS to do
 * over the sward, or `null` - the "no target, use the species table" answer -
 * while the lab is closed, which is the whole point. The composition names a
 * BAND (head top 0-8 cm above the local blade top) and a hidden share; the stem
 * that achieves it is solved by config/habitat/forbHeads.ts from the grass the
 * lab is drawing with, so the shipped meadow keeps the species' own stemHeightM
 * and no hand-picked multiplier exists anywhere. */
export function habitatForbHeads(slot: string): ForbHeadTarget | null {
  const comp = habitatLabComposition();
  if (!comp) return null;
  const layer = comp.layers.find((l) => l.slot === slot);
  if (!layer?.headAboveM || layer.hiddenFrac === undefined) return null;
  return {
    aboveLoM: layer.headAboveM[0],
    aboveHiM: layer.headAboveM[1],
    hiddenFrac: layer.hiddenFrac
  };
}

/** R2 (planner 00:16): what this composition says about the GROUND a rock stands
 * in - how deep it is sunk, how wide the trodden foot ring is, how far that ring
 * reads as dirt and what colour, and how far the sward dips at the stone. `null`
 * is the "no composition, no ring" answer, which is every shipped field. */
export interface HabitatRockFoot {
  readonly sinkFrac: number;
  readonly ringM: number;
  readonly dirtFrac: number;
  readonly tint: readonly [number, number, number];
  readonly tuckFrac: number;
  readonly jitterFrac: number;
  readonly leanFrac: number;
  readonly breakFrac: number;
  readonly shadeFrac: number;
}

/** The scatter kind the composition's rock layers talk to (assets.ts: slot
 * `sunkRock` -> kind 'rock'). */
const ROCK_SCATTER_SLOT = 'sunkRock';

export function habitatRockFoot(slot: string): HabitatRockFoot | null {
  const comp = habitatLabComposition();
  if (!comp) return null;
  const layer = comp.layers.find((l) => l.slot === slot);
  const ringM = layer?.footRingM;
  const dirtFrac = layer?.footDirtFrac;
  const tint = layer?.footTint;
  if (ringM === undefined || dirtFrac === undefined || tint === undefined) return null;
  return {
    sinkFrac: layer?.sinkFrac ?? 0,
    ringM,
    dirtFrac,
    tint,
    tuckFrac: layer?.grassTuckFrac ?? 0,
    jitterFrac: layer?.footJitterFrac ?? 0,
    leanFrac: layer?.grassLeanFrac ?? 0,
    breakFrac: layer?.footBreakFrac ?? 0,
    shadeFrac: layer?.footShadeFrac ?? 0
  };
}

/** The rock scatter kind WITH the composition's sink on top. Unarmed this is the
 * SAME object the shipped world scatters with; armed it is one copy, and the sink
 * is read at PACK time (scatter.ts), where it draws no rng number - so the rocks
 * stay exactly where the world put them and only sit deeper in the ground. */
export function habitatRockSink(cfg: ScatterKindTuning): ScatterKindTuning {
  const foot = habitatRockFoot(ROCK_SCATTER_SLOT);
  return foot ? { ...cfg, sinkFrac: foot.sinkFrac } : cfg;
}
