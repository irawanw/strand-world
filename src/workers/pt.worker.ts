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
import { decodeDem } from '../world/dem/demMap';
import { createHeightField } from '../world/height/createField';
import { bakeSlopeNormals } from '../world/height/slopeNormals';
import { MaterialFields } from '../world/materials/fields';
import { oakSites } from '../world/scatter/oakSites';
import { seatOnSlope } from '../world/scatter/slopeSeat';
import { WATER_V1 } from '../config/water';
import { FOREST_WALK_LAB } from '../config/forestWalkLab';
import { OAK_WOODLAND_LAYER } from '../config/habitat/compositions/oakWoodland';
import { CANOPY_KEEP, LONE_TREE, WOOD_RULE, WOOD_TYPES } from '../config/habitat/woodMix';
import { decodeWoodMap, pickTree, woodAt, type WoodSample } from '../world/scatter/woodMap';
import { GROUND_SPECIES } from '../config/habitat/compositions/groundCover';
import { GRASS_TUFT_SPEC, MEADOW_PATCH_SPEC, tuftPresetIndex } from '../config/habitat/compositions/grassTuft';
import { grassDensityAt } from '../world/scatter/grassPatch';
import type { BeachProbe } from '../world/shoreSetback';
import { reliefPlantCpu, reliefSeatCpu } from '../world/groundRelief';

/** GROUND-V2: one CPU beach probe shared by oakSites and groundSites (both worker
 * sites); the heights come from the same field the terrain is built on. */
const BEACH_PROBE: BeachProbe = {
  seaLevelM: WATER_V1.seaLevelM,
  shoreSetbackDistM: FOREST_WALK_LAB.trees.shoreSetbackDistM,
  beachSampleFootM: WATER_V1.shore.beachSampleFootM
};
import { fieldRecordAt } from '../world/habitat/fieldRecord';
import { groundSites } from '../world/scatter/groundSites';
import { MEADOW_SLOPE_V1 } from '../config/habitat/compositions/meadowSlope';
import type { TrailShape } from '../world/habitat/trail';
import type { PtWireGeo, PtWireMap, PtWireMaps } from '../veg/pt/ptBuild';
import type { PtRecipe } from '../veg/pt/ptRecipe';
import { hash3 } from '../world/noise/hashNoise';
import { branchWind } from '../veg/pt/branchWind';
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

/** PT.8a oakSites job: habitat oak sites for the DEM extent (PT.8c2), computed
 * off the main thread (heightfield + splat fields + trail/rock indices rebuilt
 * from plain inputs). */
/** Boot split: this worker's band (records + height field) kept for the oakSeat job. */
let oakBand: { height: ReturnType<typeof createHeightField>; records: Float32Array } | null = null;
const OAK_STEP_M = 5.5;

/** The site rule of the real habitat: the surveyed wood map, or the height rule where there is none. */
function woodRule(bytes: ArrayBuffer | null, spanM: number, seed: number): NonNullable<Parameters<typeof oakSites>[3]['wood']> {
  const map = bytes ? decodeWoodMap(bytes, spanM) : null, s: WoodSample = { cover: 0, type: 0 };
  const top = WOOD_RULE.heightM[WOOD_RULE.heightM.length - 1]!;
  const read = (x: number, z: number, y: number): WoodSample => woodAt(map, WOOD_RULE, x, z, y - WATER_V1.seaLevelM, seed, s);
  return {
    cover: (x, z, y) => Math.max(read(x, z, y).cover, y < top ? LONE_TREE / CANOPY_KEEP : 0),
    species: (x, z, y, ix, iz) => pickTree(WOOD_TYPES, read(x, z, y).type, x, z, seed, ix, iz)
  };
}

function oakSitesJob(d: { seed: number; demBytes: ArrayBuffer | null; woodBytes?: ArrayBuffer | null; trailShape: TrailShape | null;
  extent: readonly [number, number, number, number]; band?: readonly [number, number]; slope?: boolean }): void {
  const t0 = performance.now();
  try {
    const height = createHeightField(d.seed, d.demBytes ? decodeDem(d.demBytes) : null);
    // band [b, n]: candidate rows split into n contiguous row ranges (row order kept).
    const nRows = Math.ceil((d.extent[3] - d.extent[1]) / OAK_STEP_M) + 1;
    const rows = d.band ? [Math.floor(d.band[0] * nRows / d.band[1]), Math.floor((d.band[0] + 1) * nRows / d.band[1])] as const
      : undefined;
    const fields = new MaterialFields(d.seed, height);
    // Rock index generation over the whole disc blew the 1.5 s budget in the probe
    // (lazy cell generation ~23 s); the rock co-location rule is inert until a
    // cheaper index exists (null member = "unknown", by design). See report_PT PT.8a.
    const records = oakSites(height, fields, { trail: d.trailShape, rock: null }, {
      seed: d.seed, extent: d.extent, stepM: OAK_STEP_M, patchScaleM: 60, ...(rows ? { rows } : {}),
      layer: OAK_WOODLAND_LAYER, frame: { sunFacingRad: MEADOW_SLOPE_V1.sunFacingRad },
      seaLevelM: WATER_V1.seaLevelM, shoreSetbackM: FOREST_WALK_LAB.trees.shoreSetbackM,
      shoreProbe: BEACH_PROBE,
      wood: woodRule(d.woodBytes ?? null, d.extent[2] - d.extent[0], d.seed),
      keepMax: CANOPY_KEEP, trailCoreM: 1.2, rockCoreM: 6.5, latticeM: 50, eco: FOREST_WALK_LAB.trees.ecology,
      // PT.8h: habitat density only - draw-time camera thinning lives in
      // fieldForestSetup's cell repack, not in generation. keepMax 0.5 is the
      // planner's GLOBAL uniform fallback: full density measured 1.91M sites
      // in 5.1 s (over the ~5 s worker guidance); 0.5x = 954k in 3.3 s.
    });
    // User 12-28 relief: a bole never floats (sunk into a bump, see reliefSeatCpu).
    for (let i = 0; i < records.length; i += 6) {
      records[i + 1]! += reliefSeatCpu(records[i]!, records[i + 2]!, records[i + 1]!, WATER_V1.seaLevelM);
    }
    // CP7 B2: also bake the 1024^2 far-tree terrain normal field in this worker
    // (same height field + DEM window as the sites), keeping the boot thread free.
    const slope = d.slope === false ? null : bakeSlopeNormals((x, z) => height.heightAt(x, z),
      d.extent[0], d.extent[1], d.extent[2], d.extent[3], 1024);
    // a banded worker keeps its records for the seat pass and replies with a copy
    const reply = d.band ? records.slice() : records;
    if (d.band) oakBand = { height, records };
    (self as unknown as Worker).postMessage(
      { kind: 'oakSites-result', records: reply.buffer, count: reply.length / 6, ms: performance.now() - t0,
        normals: slope?.data.buffer, slopeMs: slope?.ms ?? 0, slopeN: slope?.n ?? 1024 },
      [reply.buffer as ArrayBuffer, ...(slope ? [slope.data.buffer as ArrayBuffer] : [])]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ kind: 'oakSites-result', error: String((err as Error)?.stack ?? err) });
  }
}

/** Boot split: K4 slope seat of this worker's oak band (fieldForestSetup's exact
 * seatOnSlope call: radius = baseR x treeScale (= r) x record scale, same heightAt),
 * so the main thread no longer seats ~950k sites (11.5 s on the 3060). */
function oakSeatJob(d: { r: number }): void {
  try {
    if (!oakBand) throw new Error('oakSeat before oakSites');
    const { height, records } = oakBand;
    oakBand = null;
    seatOnSlope(records, 6, (i) => d.r * records[i * 6 + 4]!, (x, z) => height.heightAt(x, z));
    (self as unknown as Worker).postMessage({ kind: 'oakSeat-result', records: records.buffer }, [records.buffer as ArrayBuffer]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ kind: 'oakSeat-result', error: String((err as Error)?.stack ?? err) });
  }
}

/** PT.10b ground-fill streaming context: the height field + splat fields are
 * built ONCE per seed (tiles arrive many times) and reused, unlike oakSitesJob
 * which is a one-shot. `trailShape` is a plain object, refreshed per request. */
let groundCtx: { seed: number; height: ReturnType<typeof createHeightField>;
  fields: MaterialFields } | null = null;

function groundSitesJob(d: { id: number; species: number; seed: number;
  demBytes: ArrayBuffer | null; trailShape: TrailShape | null; tuftKind?: 'tuft' | 'patch'; baseR?: number;
  extent: readonly [number, number, number, number] }): void {
  const t0 = performance.now();
  try {
    if (groundCtx === null || groundCtx.seed !== d.seed) {
      const height = createHeightField(d.seed, d.demBytes ? decodeDem(d.demBytes) : null);
      groundCtx = { seed: d.seed, height, fields: new MaterialFields(d.seed, height) };
    }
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
      const probe = { height: groundCtx.height, fields: groundCtx.fields, seaLevelM: WATER_V1.seaLevelM };
      records = groundSites(groundCtx.height, groundCtx.fields, index, {
        ...shared, purpose: spec.purpose, spacingM: spec.spacingM, jitter: spec.jitter,
        patchScaleM: spec.patchScaleM, layer: spec.layer, keepMax: spec.keepMax,
        latticeM: spec.latticeM, keepFloor: 0, patchFloor: 1,
        scoreMod: (_s: number, x: number, z: number) => grassDensityAt(probe, x, z)
      });
      // variant = the TreeGen preset index by wetness (the render fields split on it)
      for (let i = 0; i < records.length; i += 6) {
        const r = fieldRecordAt(groundCtx.height, groundCtx.fields, index, records[i]!, records[i + 2]!);
        records[i + 5] = tuftPresetIndex(r.moisture, r.dryness);
      }
    } else {
      const spec = GROUND_SPECIES[d.species]!;
      // PT.10d: the row owns its grouping (patchScaleM), absolute density
      // (keepMax) and jitter, so the meadow mix is data, not worker constants.
      records = groundSites(groundCtx.height, groundCtx.fields, index, {
        ...shared, purpose: spec.arm, spacingM: spec.spacingM, jitter: spec.jitter,
        patchScaleM: spec.patchScaleM, layer: spec.layer,
        keepMax: spec.keepMax, latticeM: spec.latticeM,
        // PT.10e: the layer's straggler rate is a keep FLOOR (a few singles away from drifts)
        keepFloor: spec.layer.stragglerRate,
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
    const baseR = d.baseR ?? 0, hf = groundCtx.height;
    if (baseR > 0) seatOnSlope(records, 6, (i) => baseR * records[i * 6 + 4]!, (x, z) => hf.heightAt(x, z));
    (self as unknown as Worker).postMessage(
      { kind: 'groundSites-result', id: d.id, records: records.buffer, count: records.length / 6,
        ms: performance.now() - t0 }, [records.buffer as ArrayBuffer]);
  } catch (err) {
    (self as unknown as Worker).postMessage(
      { kind: 'groundSites-result', id: d.id, error: String((err as Error)?.stack ?? err) });
  }
}

self.onmessage = async (e: MessageEvent) => {
  const kind = (e.data as { kind?: string }).kind;
  if (kind === 'oakSites') { oakSitesJob(e.data); return; }
  if (kind === 'oakSeat') { oakSeatJob(e.data); return; }
  if (kind === 'groundSites') { groundSitesJob(e.data); return; }
  const { recipe } = e.data as { recipe: PtRecipe };
  const t0 = performance.now();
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
};
