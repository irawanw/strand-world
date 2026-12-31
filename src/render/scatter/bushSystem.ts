/* bushSystem.ts (V1a) - the shrub renderer: the same cell stream the rocks use,
 * the generated variants instead of scans, and the two-quad card instead of a
 * decimated mesh past R.
 *
 * Inputs: the scene/camera/renderer, `Params` (the GUI edits SCATTER_V1 in place),
 * the `Config` (seed, `?veg=test`), the DEM map if one was loaded.
 * Outputs: one instanced draw per (variant, form) - 4 shrubs x {mesh, card} -
 * `Params.bush` stats, and the `ready` promise the shot harness waits on.
 *
 * Layout: the instance record is the same 13 floats as the rocks (aXZ, aCuts,
 * aRotTilt, aParams, aBirth); the mesh buckets carry one extra attribute, `aPart`, from the
 * variant geometry (per-vertex, so it costs no instance bytes).
 *
 * Invariants:
 * - LOD is a CPU distance test against `cfg.lodM` (the stream's `lodSwitchSq`), so
 *   a bucket holds only records that want that form; the shader never branches on
 *   distance, and the two forms crossfade through the paired fades in
 *   bushMaterial.setFades.
 * - `mesh.frustumCulled = false`: the ring walk is the culler (the rock rule).
 * - The asset build is deferred (a 4 MB library chunk) and runs on the main thread
 *   at boot: 4 generations plus an 8-cell atlas bake, ~50 ms. It is NOT per-frame
 *   work and never runs per instance ("never per-instance generation").
 *
 * How to change safely: a new form (a mid LOD, a billboard) is a third geometry on
 * the variant plus a third `lod` value in cellStream - which is a 2-bit field today
 * (variant*2 + lod), so widen it there first. */
import { SCATTER_V1 } from '../../config/scatter';
import { REAL_V1 } from '../../config/realism';
import { ALL_CASCADES } from '../shadow/shadowCasters';
import { vegCastKilled } from './vegKindShadowCast';
import type { ModelSize } from '../../world/scatter/scatter';
import { createBushScatter } from '../../world/scatter/flora';
import type { FrameBudget } from '../../core/frameBudget';
import type { System } from '../../app/systems';
import type { Params } from '../../app/params';
import type { VegPool } from './vegRemote';
import { armLitterAtlas } from '../veg/litterAtlasBake';
import { ATLAS_CELL_PX, loadV1BushAssets, type BushAssets } from './bushAssets';
import { loadEzBushAssets } from './bushEzAssets';
import { ezTreeOn, ezSoloKey } from './ezGate';
import { createBushMaterials, syncBushLook, type BushMaterialSet } from './bushMaterial';
import { VegStreamSystem, type VegKindSpec } from './vegStreamSystem';
import { lodBuckets, stampedSelector } from './lodBuckets';
import type { SystemDeps } from '../../app/systemDeps';
import { habitatLabPlacesSlot } from '../../config/habitat/labLayerScore';

/* RL3 CP3.3: the litter atlas is armed at the one moment the shrub leaf silhouette both
exists and has DECODED (`loadBushAssets` awaits that decode for exactly this reason, and the
leaf cards cut out on it). `armLitterAtlas` returns null unless `realOn()`, so a live boot
bakes nothing, spends no ms and uploads no texture. Its own function only because `bushSpec`
is at the structure_check length cap.
TE1 (planner brief 06:00): the DISPATCH lives here, not in bushAssets.ts, so the two
loaders do not import each other - the shipped ez-tree presets by default, the invented
v1 shapes at `?ezv1=1` (kept one URL away until the user accepts this set). Live (real=0)
never arms the new path, so the shipped look and the live golden cannot move. */
function loadBushAssetsAndArmLitter(deps: SystemDeps): Promise<BushAssets> {
  const build = ezTreeOn() ? loadEzBushAssets : loadV1BushAssets;
  return build(deps.renderer).then((a) => {
    armLitterAtlas(deps.renderer, a.leaf);
    return a;
  });
}

/** The shrub counters + the one boot line (a method on the spec would push
 * `bushSpec` over the structure_check function-length cap). */
function reportBush(params: Params, a: BushAssets): void {
  params.bush.variants = a.variants.length;
  params.bush.tris = a.trisMesh + a.trisCard;
  console.info(
    `[bush] ${a.variants.length} shrubs, ${a.trisMesh} mesh tris per set, ` +
      `${a.trisCard} card tris, atlas ${a.variants.length * 2} cells of ${ATLAS_CELL_PX} px`
  );
}

/** TE1 review rig: `?ezSolo=bush_1` draws ONE shrub kind - the same filter the grove
 * applies (treeSystem.ts `applyTree3dSelector`), so one URL photographs any of the
 * fifteen kinds. Installed on the spec here rather than written inside `bushSpec`,
 * which is already at the structure_check length cap.
 * The names are fixed once `load` ran, so the per-model answer is memoised: this
 * runs once per instance per frame. `out` is the planner's SHARED scratch array
 * (`cellPlanner.bucketIds`) - returning without clearing it would leave the previous
 * instance's buckets in it and draw this shrub in the wrong bucket. */
function applyBushSoloSelector(
  spec: VegKindSpec<BushAssets, BushMaterialSet>,
  names: () => readonly string[]
): void {
  const cache = new Map<string, boolean>();
  const solo = ezSoloKey();
  // SC1-S2: the shrub's edges come from the `bush` profile and its memory from the
  // owner (lod/owner.ts); the buckets stay `lodBuckets`' own arithmetic, which for the
  // shrub is a LIVE kind's pixels, so that identity is the whole safety argument and
  // owner.test.ts asserts it at every distance.
  spec.profileId = (): string => 'bush';
  const owner = stampedSelector('bush', lodBuckets); // lod 0 = mesh, 1 = card
  spec.selectBuckets = (model, dSq, cardOnSq, meshOffSq, out, ctx) => {
    if (solo !== '') {
      let keep = cache.get(solo + ':' + model);
      if (keep === undefined) {
        keep = (names()[model] ?? '').startsWith(solo);
        cache.set(solo + ':' + model, keep);
      }
      if (!keep) {
        out.length = 0;
        return;
      }
    }
    owner(model, dSq, cardOnSq, meshOffSq, out, ctx);
  };
}

/** The shrub kind: lod 0 = the generated shrub, lod 1 = its two-quad card. */
function bushSpec(params: Params): VegKindSpec<BushAssets, BushMaterialSet> {
  const cfg = SCATTER_V1.bush;
  // CP1.4: both shrub forms cast into the two near splits, and `?rk=bush` stops them -
  // the URL is the only way to price a caster on its own, there is no shader term to kill.
  const bushCasts = () => REAL_V1.shadow.casters.bush && !vegCastKilled('BUSH');
  /** TE1: the variant names, filled by `load`, read by the `?ezSolo=` filter. */
  let bushNames: string[] = [];
  /* The habitat lab used to run without shrubs at all, which quietly made the
   * shrub role untunable: the drift the refs show (docs/G13_HABITAT.md 5, H5)
   * could not be put on screen anywhere. Now the question is the composition's,
   * not the lab's - a plot whose layers do not name the shrub slot draws nothing
   * new (the grass and rock plots are pixel-for-pixel what they were), and
   * `bushBench`, whose composition sets a `plantRate` on `fieldBush`, draws the
   * drift it is there to judge. Closed lab: `SCATTER_V1.bushEnabled` alone. */
  const bushEnabled = () => SCATTER_V1.bushEnabled && habitatLabPlacesSlot('fieldBush');
  const spec: VegKindSpec<BushAssets, BushMaterialSet> = {
    name: 'bush',
    workerKind: 'bush',
    cfg,
    stats: params.bush,
    enabled: bushEnabled,
    offReason: 'off (SCATTER_V1.bushEnabled = false, or the armed composition has no shrub layer)',
    // mesh -> card over [lodM, lodM + lodCrossfadeM]: a record packs into BOTH
    // draws there and the two forms dither against each other (lib/dither.glsl)
    crossfadeM: () => cfg.lodCrossfadeM,
    load: async (deps) => {
      const a = await loadBushAssetsAndArmLitter(deps);
      bushNames = a.variants.map((v) => v.name.toLowerCase());
      return a;
    },
    materials: (a) => createBushMaterials(a),
    sizes: (a) => a.variants.map((v): ModelSize => ({ heightM: v.heightM, acrossM: v.acrossM })),
    modelCount: (a) => a.variants.length,
    scatter: createBushScatter,
    bucket(a, m, variant, lod) {
      const v = a.variants[variant]!;
      return {
        geometry: lod === 0 ? v.mesh : v.card,
        name: `${v.name}_${lod === 0 ? 'mesh' : 'card'}`,
        // The variant's own leaf sprite (TE1): bush_1 ash, bush_2 aspen, bush_3 pine.
        material: lod === 0 ? m.meshByVariant[variant] ?? m.mesh : m.card,
        extra: ['aPart'] // the twig/leaf flag (the card has none)
      };
    },
    // CP1.4: a shrub casts from both its forms. The mesh cuts on the leaf sprite with the
    // bark gate on (twigs are solid); the distant card cuts on the baked atlas and has no
    // aPart attribute at all, so nothing may be gated on it - it is all coverage.
    // CP1.5 (planner 14:30): all three splits, not the two near ones - the shrub MESH lives
    // to lodM = 60 m, so on the CP1.4 mask a bush between 40 and 60 m cast nothing and its
    // patch appeared at the 40 m seam. The card carries on past that, to drawM = 200.
    shadowCaster: [
      { enabled: bushCasts, nameSuffix: '_mesh',
        alphaTex: 'uLeaf', leafGated: true, cascades: ALL_CASCADES },
      { enabled: bushCasts, nameSuffix: '_card',
        alphaTex: 'uAtlas', leafGated: false, cascades: ALL_CASCADES }
    ],
    onRebuild(m, camX, camZ, _fadeLo, _fadeHi, scale) {
      m.u.uCamXZ.value.set(camX, camZ);
      syncBushLook(m.u);
      // mesh <-> card over the crossfade band, card out over the last fadeM before
      // the stream's reach (`drawM * scale`): the card must be gone where the walk
      // stops packing cells, or a shrub vanishes at full strength (a pop).
      m.setFades(cfg.lodM, cfg.lodCrossfadeM, cfg.drawM * scale, cfg.fadeM);
    },
    report: (a) => reportBush(params, a)
  };
  applyBushSoloSelector(spec, () => bushNames);
  return spec;
}

export function createBushSystem(
  deps: SystemDeps,
  veg: VegPool | null = null,
  budget?: FrameBudget
): System {
  return new VegStreamSystem({ ...deps, veg, budget }, bushSpec(deps.params));
}
