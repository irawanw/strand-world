/* flora.ts - the density rules for the ground-cover kinds (V1a), pure CPU.
 * Purpose: `CellScatter` (scatter.ts) places instances and applies the gates
 * every kind shares (the shore ramp, the cliff-face reject, the cluster mask);
 * this file answers the one question that differs between a rock and a shrub:
 * "how much does this kind like this exact square metre", from the SAME splat
 * inputs the ground shader uses (slope, moisture, the layer weights), so a rock
 * sits on scree and a bush in a damp meadow - never the other way round.
 *
 * Rules (TERRAIN_GUIDE 15/16, V1a brief):
 * - rock  ('scree'): the scree family owns the density, and it only appears on
 *   slope, so `densityByLayer x smoothstep(slopeMinDeg..slopeRampDeg)`.
 * - bush  ('flat'): the green layers must actually win there
 *   (`vegMinWeight` over the VEGETATION_LAYERS weights), the ground must be
 *   gentle (full below `slopeFlatDeg`, gone at `slopeCapDeg`) and damp
 *   (`moistureLo..moistureHi`), times its own `densityByLayer`.
 *
 * Inputs: a kind's `ScatterKindTuning` + the splat query at the point.
 * Outputs: a `DensityRule` for `CellScatter`, or a ready-made scatter for a kind.
 *
 * Invariants: a gate whose band is empty (`vegMinWeight` 0, `moistureHi <=
 * moistureLo`, `slopePref: 'scree'`) evaluates to exactly 1, so the rock's
 * numbers from PV-a2 are unchanged by the knobs V1a added for the shrubs. The
 * rocks also keep their ORIGINAL cluster field (`clusterKey: 'scatter.cluster'`),
 * because moving that field would re-group every boulder in the approved shots.
 *
 * How to change safely: the rng DRAW ORDER lives in scatter.ts, not here - a new
 * gate multiplies an existing probability and must not consume randomness, or
 * every seed re-sculpts. Pinned in flora.test.ts. */
import { lerp, smoothstep } from '../../core/math';
import { roleOf } from '../materials/realRows';
import { habitatBushScatterTweak, habitatLayerDensity } from '../../config/habitat/labLayerScore';
import { SCATTER_V1 } from '../../config/scatter';
import { GROUND_SOIL_V1 } from '../../config/ground/groundSurface';
import { fieldNoise } from './grassField';
import { soilAt } from '../groundSoil';
import { VEGETATION_LAYERS, type ScatterKindTuning } from '../../config/scatterKinds';
import { type SplatQuery } from '../materials/splat';
import { placementWeights, plantWeights, vegetationView } from '../materials/placementSplat';
import {
  CellScatter,
  type DensityRule,
  type ModelSize,
  type ScatterProbe
} from './scatter';

/** Σ (this layer's splat weight x the kind's affinity for it). A layer with no
 * entry in `densityByLayer` is one the kind avoids, so it contributes 0. The key is
 * the layer's ROLE (world/materials/realRows.ts `roleOf`), never its id: a REAL-only
 * row (thatch, litter, scree) must score exactly like the live layer it replaces in the
 * look, or the trees, rocks, palms and bushes vanish wherever that row wins. */
function layerWeight(cfg: ScatterKindTuning, q: SplatQuery, view: 'plant' | 'ground'): number {
  let d = 0;
  for (const layer of view === 'plant' ? plantWeights(q) : placementWeights(q)) {
    // RL3.1b: ROLE, not id - the thatch/litter/scree rows must not silently
    // switch a meadow or a forest floor into ground nothing grows in.
    d += layer.weight * (cfg.densityByLayer[roleOf(layer.layer)] ?? 0);
  }
  return d;
}

/** The slope gate, in the shape the kind asked for. 'scree' ramps IN with the
 * slope (a flat meadow gets almost none); 'flat' is full on gentle ground and
 * gone at `slopeCapDeg`, which is also `CellScatter`'s hard reject. */
function slopeGate(cfg: ScatterKindTuning, slopeDeg: number): number {
  return cfg.slopePref === 'flat'
    ? 1 - smoothstep(cfg.slopeFlatDeg, cfg.slopeCapDeg, slopeDeg)
    : smoothstep(cfg.slopeMinDeg, cfg.slopeRampDeg, slopeDeg);
}

/** One rule from one kind's tuning: layer affinity x slope shape x the green
 * -layer gate x the moisture gate. Multiplicative only - no randomness, so
 * adding a gate cannot move the instances a seed already placed. */
export function densityRule(cfg: ScatterKindTuning, view: 'plant' | 'ground' = 'plant'): DensityRule {
  const vegLayers = new Set<string>(VEGETATION_LAYERS);
  return (_x, _z, q0) => {
    // plants read the plant splat (placementSplat.plantWeights: the pre-12-30
    // rows on the vegetation wetness); rocks read the ground's, so a dry patch
    // gathers stones
    const q = view === 'plant' ? vegetationView(q0) : q0;
    let veg = 0;
    if (cfg.vegMinWeight > 0) {
      for (const layer of view === 'plant' ? plantWeights(q) : placementWeights(q)) {
        if (vegLayers.has(roleOf(layer.layer))) veg += layer.weight;
      }
    }
    const vegGate =
      cfg.vegMinWeight <= 0
        ? 1
        : smoothstep(
            cfg.vegMinWeight - cfg.vegRampWeight,
            cfg.vegMinWeight + cfg.vegRampWeight,
            veg
          );
    const moistGate =
      cfg.moistureHi <= cfg.moistureLo
        ? 1
        : smoothstep(cfg.moistureLo, cfg.moistureHi, q.moisture);
    return layerWeight(cfg, q, view) * slopeGate(cfg, q.slopeDeg) * vegGate * moistGate * (view === 'ground' ? 1 - 0.9 * (q.sand ?? 0) : 1 - (q.sand ?? 0));
  };
}

/** The PV-a rocks: scree slope, grey scans, `scatter.cluster` grouping kept
 * exactly as PV-a2 shipped it. */
/** Stones lying in fields on a slope, 0..share. */
function rubbleAt(x: number, z: number, slopeDeg: number): number {
  const r = GROUND_SOIL_V1.rubble;
  const steep = smoothstep(r.slopeDeg[0], r.slopeDeg[1], slopeDeg);
  if (steep <= 0) return 0;
  const field = 0.6 * fieldNoise(x / r.cellM[0] + 5.3, z / r.cellM[0] + 5.3)
    + 0.4 * fieldNoise(x / r.cellM[1] + 1.7, z / r.cellM[1] + 1.7);
  return r.share * steep * smoothstep(r.band[0], r.band[1], field);
}

/** The rocks' ground rule, plus stones lying on open soil (user 12-30 "small rock"). */
function rockDensity(cfg: ScatterKindTuning): DensityRule {
  const scree = densityRule(cfg, 'ground');
  return (x, z, q) => {
    if (cfg.clear && Math.hypot(x - cfg.clear.x, z - cfg.clear.z) < cfg.clear.r) return 0;
    const bare = soilAt(x, z, q.moisture) * (1 - 0.95 * (q.sand ?? 0)); // open sand carries few stones
    const holds = 1 - smoothstep(cfg.slopeMaxDeg - 9, cfg.slopeMaxDeg, q.slopeDeg); // steeper, loose stone slides off
    return holds * Math.max(scree(x, z, q), GROUND_SOIL_V1.stoneShare * bare * bare, rubbleAt(x, z, q.slopeDeg) * (1 - 0.9 * (q.sand ?? 0)));
  };
}

export function createRockScatter(
  seed: number,
  modelCount: number,
  modelSizes: readonly ModelSize[],
  probe: ScatterProbe,
  cfg: ScatterKindTuning = SCATTER_V1.rock
): CellScatter {
  return new CellScatter(seed, modelCount, modelSizes, probe, cfg, {
    stream: 'scatter.rock',
    clusterKey: 'scatter.cluster',
    density: rockDensity(cfg),
    // stones on the flat, boulders on the slope
    scaleAt: (q) => lerp(GROUND_SOIL_V1.stoneScale, 1,
      smoothstep(GROUND_SOIL_V1.stoneFullDeg[0], GROUND_SOIL_V1.stoneFullDeg[1], q.slopeDeg))
  });
}

/** The V1a shrubs: green, gentle, damp ground, their own rng stream (so a bush
 * never moves a rock) and their own 40 m clump field. */
export function createBushScatter(
  seed: number,
  variantCount: number,
  variantSizes: readonly ModelSize[],
  probe: ScatterProbe,
  cfg: ScatterKindTuning = SCATTER_V1.bush
): CellScatter {
  /* the composition's opinion, and NOTHING else moves here while the lab is
   * closed (planner 21:00 1): `tweak` is null, so the shrub scatters from the
   * shipped sizes - the live field is byte-identical. Armed, the composition's own
   * asset row sizes the shrub, and the SIZE is all it sizes: the kind keeps its
   * cell grid, its candidates per cell and its clump octave, because those decide
   * how placement is walked, not just how it reads (config/habitat/bushClump.ts).
   * The tuning object is handed to CellScatter untouched, never a copy to mutate. */
  const tweak = habitatBushScatterTweak();
  const sizes = tweak
    ? variantSizes.map((s) => ({
        heightM: s.heightM * tweak.scaleMul,
        acrossM: s.acrossM * tweak.scaleMul
      }))
    : variantSizes;
  return new CellScatter(seed, variantCount, sizes, probe, cfg, {
    stream: 'scatter.bush',
    density: densityRule(cfg),
    /* the shrub ROLE (docs/G13_HABITAT.md 5 H5c): dry, convex, warm-facing, never
     * a hollow - asked of the composition, so the drift moves when the table
     * moves. It abstains (and the damp rule above answers) while the habitat lab
     * is closed, so the shipped scatter is the rule it always was. */
    densityLab: habitatLayerDensity('fieldBush', probe.height, probe.fields)
  });
}
