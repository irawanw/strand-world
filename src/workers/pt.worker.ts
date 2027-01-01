/* pt.worker.ts - ProcThreeTree build worker (one-shot per buildPtAssets call).
 * Purpose: run createTree(rules(recipe)) + createMeshLOD per grid factor +
 * generateMaps(bark|leaf) off the main thread, and reply with plain transferred
 * typed arrays (every geometry attribute copied generically - position/normal/uv/
 * color plus TreeGen's wind/joint/youngSkin extras ride along for later slices).
 * Inputs: { recipe: PtRecipe }. LOD grid factors come from planTreeLODs 'full'
 * count 3 (PT.2: the editor profile's own factors, L1/L2 geometric first->floor).
 * Outputs: { lods: [{wood, leaf} wires], maps, factors, ms } or { error }.
 * Invariants: no DOM anywhere on this path (TreeGen's maps/grow/lod are pure CPU
 * typed-array code - verified in the clone sources); the main thread owns the
 * worker lifecycle and terminates it after the reply, so extracted arrays are
 * slices transferred with ownership, never shared.
 * How to change safely: keep the wire shapes in sync with ptBuild.ts (PtWire*). */
import type * as THREE from 'three';
import { createMeshLOD, createTree, generateMaps, isCard, planTreeLODs, rules } from 'threejs-tree-gen';
import { setCheap } from '../veg/pt/treegenCheap/surfaces.js';
import type { DemMap } from '../world/dem/demMap';
import { withGround } from './demChannel';
import { createHeightField } from '../world/height/createField';
import { MaterialFields } from '../world/materials/fields';
import { WATER_V1 } from '../config/water';
import { FOREST_WALK_LAB } from '../config/forestWalkLab';
import { seatOnSlope } from '../world/scatter/slopeSeat';
import type { WoodMap } from '../world/scatter/woodMap';
import { readWoodMap, treeBlock, type TreeBlockAsk } from './treeBlockJob';
import { habitatNamed, type HabitatName } from '../config/habitat/regions';
import { bandHeight } from '../world/earth/climate';
import { GRASS_TUFT_SPEC, MEADOW_PATCH_SPEC, tuftPresetIndex } from '../config/habitat/compositions/grassTuft';
import { grassDensityAt } from '../world/scatter/grassPatch';
import type { BeachProbe } from '../world/shoreSetback';
import { reliefPlantCpu } from '../world/groundRelief';

/** GROUND-V2: one CPU beach probe shared by oakSites and groundSites (both worker
 * sites); the heights come from the same field the terrain is built on. */
const BEACH_PROBE: BeachProbe = {
  seaLevelM: WATER_V1.seaLevelM,
  shoreSetbackDistM: FOREST_WALK_LAB.trees.shoreSetbackDistM,
  beachSampleFootM: WATER_V1.shore.beachSampleFootM
};
import { fieldRecordAt } from '../world/habitat/fieldRecord';
import { groundSites } from '../world/scatter/groundSites';
import { farmSites } from '../world/farmPlots';
import { MEADOW_SLOPE_V1 } from '../config/habitat/compositions/meadowSlope';
import type { HabitatLayer } from '../world/habitat/composition';
import type { TrailShape } from '../world/habitat/trail';
import type { PtWireGeo, PtWireMap, PtWireMaps } from '../veg/pt/ptBuild';
import type { PtRecipe } from '../veg/pt/ptRecipe';
import { hash3 } from '../world/noise/hashNoise';
import { branchWind } from '../veg/pt/branchWind';
import { growPlume } from '../veg/pt/plumeGrass';
import { paintFlowerPanels } from '../veg/pt/flowerPanels';

type Arr = Float32Array | Uint16Array | Uint32Array;

function wireGeo(geo: THREE.BufferGeometry): PtWireGeo {
  const attrs: PtWireGeo['attrs'] = {};
  for (const name of Object.keys(geo.attributes)) {
    const a = geo.getAttribute(name);
    attrs[name] = { data: (a.array as Arr).slice(), itemSize: a.itemSize, normalized: a.normalized };
  }
  const idx = geo.index?.array as Arr | undefined;
  return { attrs, index: idx ? (idx.slice() as Uint16Array | Uint32Array) : null };
}

/** Grid factor that leaves a bush's twigs three-sided (createMeshLOD's floor). */
const SKELETON = 0.01;

/** Scale each leaf card's vertices about the card centroid (uniform verts per leaf). */
function growLeafCards(geo: THREE.BufferGeometry, leaves: number, f: number): void {
  const pos = geo.getAttribute('position');
  const per = Math.floor(pos.count / leaves);
  if (per < 4 || leaves * per !== pos.count) return;
  const arr = pos.array as Float32Array;
  for (let i = 0; i < leaves; i++) {
    const s = i * per;
    let cx = 0, cy = 0, cz = 0;
    for (let k = 0; k < per; k++) { cx += arr[(s + k) * 3]!; cy += arr[(s + k) * 3 + 1]!; cz += arr[(s + k) * 3 + 2]!; }
    cx /= per; cy /= per; cz /= per;
    for (let k = 0; k < per; k++) {
      arr[(s + k) * 3] = cx + (arr[(s + k) * 3]! - cx) * f;
      arr[(s + k) * 3 + 1] = cy + (arr[(s + k) * 3 + 1]! - cy) * f;
      arr[(s + k) * 3 + 2] = cz + (arr[(s + k) * 3 + 2]! - cz) * f;
    }
  }
}

/** PT.8i arm c: drop (1-keepF) of the leaf cards by INDEX ONLY (vertices
 * untouched; unused verts cost nothing at raster). Hash-stable per card index.
 * Returns the kept card count. growLeafCards stays on the original leaf count. */
function filterLeafCards(geo: THREE.BufferGeometry, leaves: number, keepF: number): number {
  const ix = geo.index?.array as Uint16Array | Uint32Array | undefined;
  if (!ix) return leaves; // PT leaves are indexed (verified); unknown layout = no-op
  const per = geo.getAttribute('position').count / leaves; // verts per card (4 for PT cards)
  if (!Number.isInteger(per)) return leaves; // unknown layout: arm is a no-op
  const out = new (ix.constructor as new (n: number) => Uint16Array | Uint32Array)(ix.length);
  let n = 0, kept = 0;
  const keepCard = new Uint8Array(leaves);
  for (let i = 0; i < leaves; i++) if (hash3(i, 7, 7919) < keepF) { keepCard[i] = 1; kept++; }
  for (let t = 0; t < ix.length; t += 3) {
    if (!keepCard[Math.floor(ix[t]! / per)]) continue; // a card's tris all index its own verts
    out[n++] = ix[t]!; out[n++] = ix[t + 1]!; out[n++] = ix[t + 2]!;
  }
  geo.setIndex(Array.prototype.slice.call(out, 0, n) as number[]);
  return kept;
}

/** user 12-18: 'bwind' (veg/pt/branchWind.ts) on a woody grow's wood + leaf geometry. */
function addBranchWind(tree: THREE.Group, seed: number): void {
  const wood = tree.children[0] as THREE.Mesh | undefined, leaf = tree.children[1] as THREE.Mesh | undefined;
  const wg = wood?.geometry as (THREE.BufferGeometry & { lodGrids?: Uint16Array; rigLinks?: Float32Array }) | undefined;
  const lg = leaf?.geometry as (THREE.BufferGeometry & { rigLinks?: Float32Array }) | undefined;
  if (!wg?.lodGrids || !wg.rigLinks || !lg) return;
  const stats = (tree as unknown as { stats?: { leaves: number } }).stats;
  const r = branchWind({
    woodPos: wg.getAttribute('position').array as Float32Array, grids: wg.lodGrids, links: wg.rigLinks,
    leafCount: stats?.leaves ?? 0, leafLinks: lg.rigLinks ?? null, leafVerts: lg.getAttribute('position').count, seed
  });
  const Attr = wg.getAttribute('position').constructor as new (a: Uint16Array, n: number, norm: boolean) => THREE.BufferAttribute;
  wg.setAttribute('bwind', new Attr(r.wood, 4, true));
  // a leaf set without blade links still needs the attribute (zero = rigid with the trunk)
  lg.setAttribute('bwind', new Attr(r.leaf ?? new Uint16Array(lg.getAttribute('position').count * 4), 4, true));
  // user 12-18: limb/twig axes (octahedral) so the material swings ACROSS each branch
  const AttrB = Attr as unknown as new (a: Uint8Array, n: number, norm: boolean) => THREE.BufferAttribute;
  wg.setAttribute('baxis', new AttrB(r.woodAxis, 4, true));
  lg.setAttribute('baxis', new AttrB(r.leafAxis ?? new Uint8Array(lg.getAttribute('position').count * 4).fill(128), 4, true));
}

function wireMaps(recipe: Record<string, unknown>): PtWireMaps {
  const take = (tex: THREE.DataTexture): PtWireMap => {
    const img = tex.image as unknown as { data: Uint8Array; width: number; height: number };
    return { data: img.data.slice(), w: img.width, h: img.height };
  };
  const bark = generateMaps(recipe, 'bark'), leaf = generateMaps(recipe, 'leaf');
  return {
    bark: { albedo: take(bark.albedo), normal: take(bark.normal), orm: take(bark.orm) },
    leaf: { albedo: take(leaf.albedo), normal: take(leaf.normal), orm: take(leaf.orm) }
  };
}

/** Height and material fields over the present ground window, shared by the plant and tree jobs. */
let groundCtx: { seed: number; height: ReturnType<typeof createHeightField>; fields: MaterialFields } | null = null;
let woodMap: WoodMap | null = null;
function groundFor(seed: number, dem: DemMap | null): NonNullable<typeof groundCtx> {
  if (groundCtx?.seed === seed) return groundCtx;
  const height = createHeightField(seed, dem);
  return groundCtx = { seed, height, fields: new MaterialFields(seed, height) };
}

/** A square of forest (workers/treeBlockJob.ts); the surveyed wood map comes once, before. */
function treeBlockReply(d: TreeBlockAsk & { id: number }, dem: DemMap | null): void {
  const t0 = performance.now(), post = (m: object, move: Transferable[] = []): void => (self as unknown as Worker).postMessage(m, move);
  try {
    const block = treeBlock(d, { ...groundFor(d.seed, dem), dem, wood: woodMap }, BEACH_PROBE);
    post({ kind: 'treeBlock-result', id: d.id, block, at: dem?.at ?? null, ms: performance.now() - t0 },
      [block.records.buffer as ArrayBuffer, block.layer.buffer as ArrayBuffer, block.starts.buffer as ArrayBuffer]);
  } catch (err) { post({ kind: 'treeBlock-result', id: d.id, error: String((err as Error)?.stack ?? err) }); }
}

/** A layer whose heights are metres above the sea, in the band heights of this ground window. */
function realHeights(layer: HabitatLayer, dem: DemMap | null): HabitatLayer {
  const [a, b, c, d] = layer.bands.heightM ?? [0, 0, 0, 0], base = dem?.header.baseM ?? 0, k = dem?.land?.bandScale ?? 1;
  const at = (m: number): number => bandHeight(m - base, k);
  return { ...layer, bands: { ...layer.bands, heightM: [at(a), at(b), at(c), at(d)] } };
}

function groundSitesJob(d: { id: number; species: number; habitat?: HabitatName; seed: number;
  trailShape: TrailShape | null; tuftKind?: 'tuft' | 'patch'; baseR?: number;
  extent: readonly [number, number, number, number] }, dem: DemMap | null): void {
  const t0 = performance.now();
  try {
    const { height, fields } = groundFor(d.seed, dem);
    const index = { trail: d.trailShape, rock: null };
    const shared = {
      seed: d.seed, extent: d.extent, frame: { sunFacingRad: MEADOW_SLOPE_V1.sunFacingRad },
      seaLevelM: WATER_V1.seaLevelM, shoreSetbackM: FOREST_WALK_LAB.trees.shoreSetbackM,
      shoreProbe: BEACH_PROBE,
      trailCoreM: 1.5, rockCoreM: 4, latticeM: 0, eco: FOREST_WALK_LAB.trees.ecology
    };
    let records: Float32Array;
    if (d.tuftKind) {
      // PT.11 levels 1+2 sites: the blade field's own density is the survival rule
      // (scoreMod), the layer is wide open and there is no patch mask.
      const spec = d.tuftKind === 'tuft' ? GRASS_TUFT_SPEC : MEADOW_PATCH_SPEC;
      const probe = { height: height, fields: fields, seaLevelM: WATER_V1.seaLevelM };
      records = groundSites(height, fields, index, {
        ...shared, purpose: spec.purpose, spacingM: spec.spacingM, jitter: spec.jitter,
        patchScaleM: spec.patchScaleM, layer: spec.layer, keepMax: spec.keepMax,
        latticeM: spec.latticeM, keepFloor: 0, patchFloor: 1,
        scoreMod: (_s: number, x: number, z: number) => grassDensityAt(probe, x, z)
      });
      // variant = the TreeGen preset index by wetness (the render fields split on it)
      for (let i = 0; i < records.length; i += 6) {
        const r = fieldRecordAt(height, fields, index, records[i]!, records[i + 2]!);
        records[i + 5] = tuftPresetIndex(r.moisture, r.dryness);
      }
    } else {
      const spec = habitatNamed(d.habitat ?? 'scotland').plants[d.species]!;
      const layer = spec.realHeight ? realHeights(spec.layer, dem) : spec.layer;
      // PT.10d: the row owns its grouping (patchScaleM), absolute density
      // (keepMax) and jitter, so the meadow mix is data, not worker constants.
      records = spec.farm ? farmSites(height, { ...spec.farm, extent: d.extent }) : groundSites(height, fields, index, {
        ...shared, purpose: spec.arm, spacingM: spec.spacingM, jitter: spec.jitter,
        patchScaleM: spec.patchScaleM, layer,
        keepMax: spec.keepMax, latticeM: spec.latticeM,
        // PT.10e: the layer's straggler rate is a keep FLOOR (a few singles away from drifts)
        keepFloor: spec.layer.stragglerRate, floorInHabitat: spec.realHeight,
        // PT.10g: hard patch mask (no 25% floor) + group-centre clump expansion
        patchFloor: 0, patchCut: spec.layer.patchCover,
        clumpPlants: spec.layer.clumpPlants, clumpSigmaM: spec.layer.clumpSigmaM,
        ...(spec.scoreMod ? { scoreMod: spec.scoreMod } : {}),
        ...(spec.minGapM ? { minGapM: spec.minGapM } : {})
      });
    }
    // User 12-28 relief: PT ground plants stand ON the relief the terrain draws.
    for (let i = 0; i < records.length; i += 6) {
      records[i + 1]! += reliefPlantCpu(records[i]!, records[i + 2]!, records[i + 1]!, WATER_V1.seaLevelM);
    }
    // K4 slope seat here, not on the main thread (12-31: a new ring cost ~110 ms in play)
    const baseR = d.baseR ?? 0, hf = height;
    if (baseR > 0) seatOnSlope(records, 6, (i) => baseR * records[i * 6 + 4]!, (x, z) => hf.heightAt(x, z));
    (self as unknown as Worker).postMessage(
      { kind: 'groundSites-result', id: d.id, records: records.buffer, count: records.length / 6, at: dem?.at,
        ms: performance.now() - t0 }, [records.buffer as ArrayBuffer]);
  } catch (err) {
    (self as unknown as Worker).postMessage(
      { kind: 'groundSites-result', id: d.id, error: String((err as Error)?.stack ?? err) });
  }
}

self.onmessage = withGround((data, dem) => { void answer(data, dem); }, () => { groundCtx = null; });

async function answer(data: unknown, dem: DemMap | null): Promise<void> {
  const kind = (data as { kind?: string }).kind;
  if (kind === 'woodMap') { woodMap = readWoodMap((data as { wood: ArrayBuffer }).wood); return; }
  if (kind === 'treeBlock') { treeBlockReply(data as never, dem); return; }
  if (kind === 'groundSites') { groundSitesJob(data as never, dem); return; }
  const { recipe } = data as { recipe: PtRecipe };
  const t0 = performance.now();
  if (recipe.plume) {
    const ms = { grow: 0, lods: 0, maps: 0 };
    (self as unknown as Worker).postMessage({ ...growPlume(recipe.plume, recipe.heightM, recipe.seed), factors: [1, 1], ms });
    return;
  }
  try {
    const gen = { species: recipe.species, seed: recipe.seed, height: recipe.heightM, detail: recipe.detail,
      // user 12-18: per-recipe leaf overrides (the oak's smaller, denser leaves)
      ...(recipe.leaf ?? {}),
      // user 12-29: per-variant crown/trunk form (config/ptOakVariants.ts)
      ...(recipe.form ?? {}) };
    // PT.15 CP1: cheap primitives at GENERATION time for closeup card kinds
    // (planner 16:10 direction, supersedes the meshopt collapse): L0 grows at
    // setCheap(1), L1 at setCheap(2) from the same seed, so both share the
    // layout and only the primitive resolutions differ; L2 stays TreeGen's
    // card LOD. No post-simplification, so no collapsed shards.
    const cheap = recipe.detail === 'closeup' && !recipe.lowestLod && isCard(recipe.species);
    setCheap(cheap ? 1 : 0);
    const tree = createTree(rules(gen));
    // user 12-18: per-branch wind arms on the L0 grow, BEFORE createMeshLOD (its writer
    // copies every attribute per vertex, so L1/L2 carry them). Card kinds have no rig.
    addBranchWind(tree, recipe.seed);
    const tGrow = performance.now();
    // PT.2: LOD grid factors from planTreeLODs 'full' count 3 (editor profile):
    // L1/L2 factors are the plan's own (geometric first->floor), not hand values.
    const planFactors = planTreeLODs(tree, { profile: 'full', count: 3, system: 'none' })
      .levels.slice(1).map((l) => l.factor);
    // PT.10d: a small ground plant only ever draws its LOWEST level (near pool and
    // impostor bake both read the last one) - skip the L0/L1 meshes entirely.
    const groups = recipe.lowestLod
      ? [createMeshLOD(tree, planFactors.at(-1)!)]
      : [tree, ...planFactors.map((f) => createMeshLOD(tree, f))];
    // PT.15 CP1: second grow of the SAME seed at the cheaper level for L1.
    let cheapRealL1 = false;
    if (cheap && groups.length > 1) {
      setCheap(2);
      const treeL1 = createTree(rules(gen));
      groups[1] = treeL1;
      // PT.16: L2 was TreeGen's 4-tri picture card - another plant (other head
      // layout, its own drawing). It is the cheap L1 itself now: the game's tier
      // code sends overflow past L1 to the impostor (baked from L0) instead.
      if (groups.length > 2) groups[2] = treeL1;
      cheapRealL1 = true;
    }
    setCheap(0); // maps (and any later grow) run at the original resolutions
    if (recipe.lightL2 && groups.length > 2) groups[2]!.children[0]!.geometry = createMeshLOD(tree, SKELETON).children[0]!.geometry;
    // user 12-17 "LOD bush very different": a woody ground plant's L2 kept ~1 leaf
    // in 5 grown ~2.3x (TreeGen keep^-0.43 + growLeafCards) - giant leaves, another
    // plant; and the tris budget makes L2 most of the meshed bushes. L2 now wears
    // L1's leaf set (same leaves, same size as L1 ~ L0) on L2's lighter wood.
    const l2LeafFromL1 = recipe.l2LeafFromL1 === true && !cheapRealL1 && groups.length > 2;
    const tLods = performance.now();
    // PT.3b: top the LOD leaf cards up to the full sqrt(1/keep) growth. TreeGen's
    // writer already grows by keep^-0.43 (cap 2.52); the planner's rule is the full
    // square root, so post-scale each level's cards by the ratio (L1 ~1.05, L2 ~1.13).
    const l0Leaves = tree.stats!.leaves;
    const l1KeepF = recipe.l1LeafKeep && recipe.l1LeafKeep < 1 ? recipe.l1LeafKeep : 1;
    if (l1KeepF < 1 && groups.length > 1) {
      filterLeafCards(groups[1]!.children[1]!.geometry, groups[1]!.stats!.leaves, l1KeepF);
    }
    // user 12-18: the oak's L0 doubled its leaves; L2 thins back to its old card count
    // (survivors sqrt-grown below) so the mid ring costs what it did.
    const l2KeepF = recipe.l2LeafKeep && recipe.l2LeafKeep < 1 && !l2LeafFromL1 && !cheapRealL1 ? recipe.l2LeafKeep : 1;
    if (l2KeepF < 1 && groups.length > 2) {
      filterLeafCards(groups[2]!.children[1]!.geometry, groups[2]!.stats!.leaves, l2KeepF);
    }
    groups.slice(recipe.lowestLod ? 0 : 1).forEach((g, gi) => {
      // PT.15 CP1: the cheap real L1 is not leaf cards - never grow it.
      if (cheapRealL1 && g === groups[1]) return;
      if (l2LeafFromL1 && g === groups[2]) return; // its leaves are replaced by L1's below
      const keep = g.stats!.leaves / l0Leaves;
      let extra = Math.pow(keep, -0.5) / Math.min(2.52, Math.pow(keep, -0.43));
      if (gi === 0 && l1KeepF < 1 && !recipe.lowestLod) extra *= Math.sqrt(1 / l1KeepF);
      if (gi === 1 && l2KeepF < 1 && !recipe.lowestLod) extra *= Math.sqrt(1 / l2KeepF);
      // growLeafCards runs on the ORIGINAL vertex layout (all cards present).
      if (extra > 1.001) growLeafCards(g.children[1]!.geometry, g.stats!.leaves, extra);
    });
    // user 12-29 tree variants: maps depend on the species colours only, so variants past the
    // first skip them (noMaps) and take variant 0's (ptBuild mapsFrom).
    const maps = recipe.noMaps ? null : wireMaps(tree.recipe);
    // PT.16: our live near-head petal surfaces painted into this species' atlas
    // (flowerPanels.ts) HERE, so the near tiers and the impostor bake share them.
    if (maps) paintFlowerPanels(String(recipe.species), maps.leaf);
    const tMaps = performance.now();
    const lods = groups.map((g) => ({ wood: wireGeo(g.children[0]!.geometry), leaf: wireGeo(g.children[1]!.geometry) }));
    if (l2LeafFromL1) lods[2]!.leaf = lods[1]!.leaf; // shared buffers: the transfer Set de-dups
    const transfer: ArrayBuffer[] = [];
    for (const l of lods) {
      for (const w of [l.wood, l.leaf]) {
        for (const a of Object.values(w.attrs)) transfer.push(a.data.buffer as ArrayBuffer);
        if (w.index) transfer.push(w.index.buffer as ArrayBuffer);
      }
    }
    if (maps) for (const kind of [maps.bark, maps.leaf]) for (const m of Object.values(kind)) transfer.push(m.data.buffer as ArrayBuffer);
    // stems = TreeGen's own stem count (flowers.js returns leaves = stem count):
    // the per-head figure the planner's budget model quotes (L0 tris / stems).
    const stems = tree.stats?.leaves ?? 0;
    (self as unknown as Worker).postMessage(
      { lods, maps, factors: planFactors, ms: { grow: tGrow - t0, lods: tLods - tGrow, maps: tMaps - tLods, stems } }, [...new Set(transfer)]);
  } catch (err) {
    setCheap(0);
    (self as unknown as Worker).postMessage({ error: String((err as Error)?.stack ?? err) });
  }
}
