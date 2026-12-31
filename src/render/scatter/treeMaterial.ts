/* treeMaterial.ts (V1b) - the two tree programs, one uniform bag.
 * Purpose: the generated tree inside `lodM` and the baked billboard past it must
 * shade a tree IDENTICALLY, or the LOD switch pops in colour as well as in shape.
 * Both materials spread the same `{ ...U, ...shared }` uniform objects (the same
 * `{value}` instances) and differ only in where the albedo comes from: the leaf
 * texture plus per-variant bark for the mesh (`aPart`/`aBark`), the baked atlas for
 * the billboard. One file, one fragment source, `IMPOSTOR` as the only define.
 * Inputs: the built `TreeAssets`, the shared `U` (render/light.ts writes it each
 *   frame), plus the shared veg ground rig (vegGroundRig.ts): the ground colour
 *   field, dry ramp, straw and the cut-blend bands.
 * Outputs: `mesh`/`impostor` materials, the live `u` the tree system writes each
 *   frame, and `setFades`, which is the LOD crossfade contract in one call.
 * Invariants:
 * - uniform names match shaders/tree.*.glsl and shaders/impostor.vert.glsl exactly;
 *   `IMPOSTOR` is a compile-time define, so the billboard program carries no leaf
 *   fetch and no `aPart`/`aBark` attribute.
 * - the straw colour is the GRASS config's, not a new number: a dry crown and the
 *   dry sward under it are the same dead plant (config/grass.ts `strawColour`).
 * - the fades are a PAIR: the mesh dissolves out over [lodM, lodM+fadeM] while the
 *   billboard fades IN over the same band, so at any distance one of them is at
 *   full strength and neither switches on a hard line. The billboard's own `uFade`
 *   is its arrival at `drawM`, which is where a tree becomes weather.
 * - `uAtlasCell` is (1/views, 1/rows) of the baked atlas: the billboard's uv is
 *   built from it, so an atlas that changes shape needs no shader change.
 * How to change safely: a new shared knob goes in `shared` below (built once);
 *   anything per-program goes in the literal at its construction. */
import * as THREE from 'three';
import { resolveGlsl } from '../shared/glslIncludes';
import { U } from '../shared/uniforms';
import { SCATTER_V1 } from '../../config/scatter';
import { TREE3D_V1 } from '../../lod/tree3d';
import { HERO_V1 } from '../../config/hero';
import { createVegGroundRig, makeVegMaterial, type VegGroundRig } from './vegGroundRig';
import type { TreeAssets } from './treeAssets';
import meshVert from '../../shaders/tree.vert.glsl?raw';
import impostorVert from '../../shaders/impostor.vert.glsl?raw';
import fragSrc from '../../shaders/tree.frag.glsl?raw';
import { fadeBandM, farFadeLo, makeFadeUniforms } from '../shared/vegFade';
import { buildEzGroups, ezGroupRows, type EzGroupRow } from './ezTreeMaterials';
import type { EzTreeAssets } from './ezTreeAssets';

/** The uniforms both programs share (one object, two materials). */
export interface TreeShared extends VegGroundRig {
  /** x = tip lean m per m/s for a tree of its own height, y = the long sway's rate
   * 1/s, z = leaf flutter as a fraction of the tree's height. */
  uSway: { value: THREE.Vector3 };
  uDryMix: { value: number };
  /** The mark each tree casts on the sward under it (V1b2): radius x height, sun
   * offset x height, strength, near-fade m, plus the lift above the planted base.
   * See config/scatter.ts. */
  uShadow: { value: THREE.Vector4 };
  uShadowLift: { value: number };
  /** The surface the ground mark lies on (moss for a tree, sand for a palm). Set
   * once per kind, never synced: it is not a GUI knob. */
  uMark: { value: THREE.Color };
  /* P2a `?tree3d=1` (tree.vert.glsl TREE3D). Defaults keep the OFF path inert:
   * cap 1, no ramp, so the non-tree3d programs (which never declare these) are
   * untouched and the tree3d setFades overwrites the curve + caps per frame. */
  uLeafCurve: { value: THREE.Vector4 };
  uLeafTune: { value: THREE.Vector4 };
}

/** The three `?tree3d=1` bucket programs, per species: drawRange prefixes of one
 * rank order (treeRank.ts), each with its own leaf-cap uniform (shared by species
 * within the bucket - the cap is a bucket property, not a species one). */
export interface Tree3dMaterials {
  near: Record<string, THREE.ShaderMaterial>;
  mid: Record<string, THREE.ShaderMaterial>;
  far: Record<string, THREE.ShaderMaterial>;
}

export interface TreeMaterialSet {
  /** One material per species key, so each crown samples its own sprite (see
   * treeAssets.ts `LEAF_SPRITE`). The source and the defines are identical, so
   * three compiles ONE program and these are a few uniform bags over it. The key
   * is an open string because a palm kind (V1c) reuses these programs with its own
   * single species and its own frond sprite. */
  mesh: Record<string, THREE.ShaderMaterial>;
  /** TE1 only: variant name -> the `mesh`/`meshFar` KEY its material lives under.
   * Absent on the shipped path, where the key is simply the species. */
  keyOf?: (variantName: string) => string;
  /** The cylindrical billboard with the baked albedo+coverage atlas, or null for a
   * kind that LODs to a cheaper copy of the mesh instead (palms, V1c: a palm's
   * silhouette IS its fronds, so no bake survives the crossfade). */
  impostor: THREE.ShaderMaterial | null;
  /** The same programs with a far fade band, for a kind whose LOD1 is a cheaper
   * mesh instead of a baked billboard (palms, V1c). Unused by the tree kind. */
  meshFar: Record<string, THREE.ShaderMaterial>;
  /** `?tree3d=1` only: the three mesh-bucket programs; null on the shipped path. */
  mesh3d: Tree3dMaterials | null;
  u: TreeShared;
  /** The distance bands, in metres: the mesh fades out where the billboard fades in.
   * `drawM` is the billboard's own edge, where the last tree dissolves into fog. */
  setFades(lodM: number, drawM: number, fadeM: number): void;
  dispose(): void;
}

/** The knobs BOTH programs read, built once from config; the GUI writes them
 * each frame through `syncTreeLook`/`syncPalmLook`. */
export function treeShared(markAlbedo: readonly [number, number, number]): TreeShared {
  return {
    ...createVegGroundRig(),
    uSway: {
      value: new THREE.Vector3(
        SCATTER_V1.treeBendMps,
        SCATTER_V1.treeSwayRate,
        SCATTER_V1.treeFlutter
      )
    },
    uDryMix: { value: SCATTER_V1.treeDryMix },
    uShadow: {
      value: new THREE.Vector4(
        SCATTER_V1.treeShadowRadius,
        SCATTER_V1.treeShadowSun,
        SCATTER_V1.treeShadowStrength,
        SCATTER_V1.treeShadowNearM
      )
    },
    uShadowLift: { value: SCATTER_V1.treeShadowLiftM },
    uMark: { value: new THREE.Color(markAlbedo[0], markAlbedo[1], markAlbedo[2]) },
    uLeafCurve: {
      value: new THREE.Vector4(TREE3D_V1.fullM, TREE3D_V1.midM, TREE3D_V1.farF_M, 1e4)
    },
    uLeafTune: {
      value: new THREE.Vector4(
        TREE3D_V1.midF, TREE3D_V1.farF, TREE3D_V1.gainCap, TREE3D_V1.rankBand
      )
    }
  };
}

export function createTreeMaterials(
  assets: TreeAssets,
  markAlbedo: readonly [number, number, number] = SCATTER_V1.treeMarkAlbedo,
  tree3d = false
): TreeMaterialSet {
  // Resolved HERE, not at module scope: a typo in an `#include` or an unregistered
  // chunk must fail the trees alone (treeSystem awaits this call and reports the
  // reason), never the whole app at import time.
  const meshV = resolveGlsl(meshVert);
  const impostorV = resolveGlsl(impostorVert);
  const frag = resolveGlsl(fragSrc);
  const shared: TreeShared = treeShared(markAlbedo);
  const fades = makeFadeUniforms;
  const base = { ...U, ...shared };
  const mesh: Record<string, THREE.ShaderMaterial> = {};
  /* The LOD1 copy for a kind with NO impostor atlas (palms, V1c): the same program
   * and the SAME shared uniform objects, but its own fade pair, so it can hold
   * solid past `lodM` and dissolve only at `drawM`. One material cannot do both
   * jobs, because `vKeep` is the single product of uFade/uFadeIn. Trees leave this
   * map unused: their far LOD is the baked billboard. */
  const meshFar: Record<string, THREE.ShaderMaterial> = {};
  // TE1: the ez path builds one material per (species, leaf sprite) and tells the
  // draw list how to find it; the v1 path is the shipped species loop, untouched.
  const ez = (assets as EzTreeAssets).ezLeaves ? (assets as EzTreeAssets) : null;
  const ezRows: EzGroupRow[] | null = ez !== null ? ezGroupRows(assets, ez) : null;
  const groups = ez !== null ? buildEzGroups(assets, ez, ezRows!, meshV, frag, base, fades) : null;
  if (groups !== null) {
    Object.assign(mesh, groups.mesh);
    Object.assign(meshFar, groups.meshFar);
  } else {
    for (const species of assets.species) {
      const leaf = { value: assets.leaves[species] };
      mesh[species] = makeVegMaterial(`tree.mesh.${species}`, meshV, frag, base, { ...fades(), uLeaf: leaf });
      meshFar[species] = makeVegMaterial(`tree.far.${species}`, meshV, frag, base, { ...fades(), uLeaf: leaf });
    }
  }
  const impostor = assets.atlas
    ? makeVegMaterial('tree.impostor', impostorV, frag, base, {
        ...fades(),
        uAtlas: { value: assets.atlas },
        uAtlasCell: { value: new THREE.Vector2(1 / assets.views, 1 / assets.variants.length) }
      }, { IMPOSTOR: '' })
    : null;
  /* `?tree3d=1`: three programs per species, identical source, three uLeafCap
   * objects (built in `buildTree3dMaterials` below). */
  const mesh3d = tree3d ? buildTree3dMaterials(assets, meshV, frag, base, shared, ezRows) : null;
  return {
    mesh,
    meshFar,
    ...(groups !== null ? { keyOf: (name: string) => groups.keyOf.get(name) ?? '' } : {}),
    impostor,
    mesh3d,
    u: shared,
    setFades(lodM, drawM, fadeM) {
      applyTreeFades(mesh, meshFar, impostor, mesh3d, shared, lodM, drawM, fadeM);
    },
    dispose() {
      for (const m of [...Object.values(mesh), ...Object.values(meshFar)]) m.dispose();
      impostor?.dispose();
      const m3: Tree3dMaterials | null = mesh3d;
      if (m3) {
        for (const bag of [m3.near, m3.mid, m3.far]) {
          for (const m of Object.values(bag)) m.dispose();
        }
      }
    }
  };
}

/** `?tree3d=1`: three programs per species - identical source, three uLeafCap
 * objects. The cap quadruples (cap, capNext, rampStart m, rampEnd m) are written
 * by `applyTreeFades` from cfg.lodM + TREE3D_V1 every frame, so the CPU bucket
 * edges and the shader's ramp cannot drift apart. uLeafCurve/uLeafTune are the
 * SHARED objects from the uniform bag (one write serves every program). */
/** TE1 (planner 12:08 fix 2): the crown AO bag for one bucket row. An ez-tree crown
 * is a DENSE ball of leaf quads next to the sparse invented one, so the shipped
 * (0.6, 1.0) self-shadow leaves its interior unoccluded and the whole crown reads
 * brighter than the sunlit meadow beside it (measured 155 % of the v1 leaf luma at
 * the same cam, seed and hour - tools/te1_leaf_luma.py). Deeper self-shadow is the
 * term that pays for density, so the grove's rows - the HERO rows, and only they -
 * run HERO_V1.leaf.crownAoEz; the v1 rows get the SHARED shipped objects back,
 * untouched, so the live look cannot move. */
function groveLeafAo(
  row: EzGroupRow,
  shipped: Record<'near' | 'mid' | 'far', { value: THREE.Vector2 }>
): (bucket: 'near' | 'mid' | 'far') => { value: THREE.Vector2 } {
  if (row.defines.HERO === undefined) return (bucket) => shipped[bucket];
  const [interior, shell] = HERO_V1.leaf.crownAoEz;
  return (bucket) => ({ value: new THREE.Vector2(interior, bucket === 'near' ? shell : interior) });
}

function buildTree3dMaterials(
  assets: TreeAssets,
  meshV: string,
  frag: string,
  base: Record<string, unknown>,
  shared: TreeShared,
  /** TE1: on the ez grove the buckets are per `(species, leaf sprite)` group and
   * carry the preset's own bark; null = the shipped per-species rows. */
  ezRows: EzGroupRow[] | null = null
): Tree3dMaterials {
  const m3: Tree3dMaterials = { near: {}, mid: {}, far: {} };
  const caps = {
    near: { value: new THREE.Vector4(1, TREE3D_V1.capMid, 0, 1) },
    mid: { value: new THREE.Vector4(TREE3D_V1.capMid, TREE3D_V1.capFar, 0, 1) },
    far: { value: new THREE.Vector4(TREE3D_V1.capFar, TREE3D_V1.capFar, 1e9, 2e9) }
  };
  const meanBySpecies: Record<string, THREE.Color> = {};
  for (const v of assets.variants) meanBySpecies[v.species] ??= v.leafMean;
  /* P2c self-shadow pair per bucket (tree.frag.glsl `uLeafAo`): near keeps the
   * shipped interior/shell (0.6, 1.0); mid/far flatten to the interior 0.6, the
   * occlusion a thinned crown lost and the same AO the baked billboard carries.
   * `uLeafFace` (tree.vert.glsl): 1 on mid/far - leaves shade with the
   * impostor's aggregate normal, so the kept leaves do not each catch the sun. */
  const leafAo = {
    near: { value: new THREE.Vector2(0.6, 1.0) },
    mid: { value: new THREE.Vector2(0.6, 0.6) },
    far: { value: new THREE.Vector2(0.6, 0.6) }
  };
  const leafFace = {
    near: { value: 0 },
    mid: { value: 1 },
    far: { value: 1 }
  };
  // TE1: the ez grove builds these buckets per (species, leaf sprite) group with the
  // preset's own bark; the v1 rows are the shipped per-species ones.
  const rows: EzGroupRow[] = ezRows ?? assets.species.map((species) => ({
    key: species,
    leaf: assets.leaves[species]!,
    mean: meanBySpecies[species] ?? new THREE.Color(0, 0, 0),
    wood: {},
    defines: {}
  }));
  for (const r of rows) {
    const leaf = { value: r.leaf };
    // TE1 fix 2: the grove's rows (the HERO ones) carry the deeper crown AO - see
    // `groveLeafAo` above and HERO_V1.leaf.crownAoEz.
    const aoPair = groveLeafAo(r, leafAo);
    for (const bucket of ['near', 'mid', 'far'] as const) {
      m3[bucket][r.key] = makeVegMaterial(`tree.t3${bucket}.${r.key}`, meshV, frag, base, {
        ...makeFadeUniforms(),
        uLeaf: leaf,
        uLeafCap: caps[bucket],
        uLeafCurve: shared.uLeafCurve,
        uLeafTune: shared.uLeafTune,
        uLeafMean: { value: r.mean },
        uLeafAo: aoPair(bucket),
        uLeafFace: leafFace[bucket],
        ...r.wood
      }, { TREE3D: '', ...r.defines });
    }
  }
  return m3;
}

/** Write this frame's distance bands into every tree program. The draw edge the
 * CPU packs to (`farLo + band` = drawM x scale) is where f hits 0; the caps'
 * ramps mirror the CPU bucket edges EXACTLY - near exits at lodM + overlap (mid
 * has been drawing since lodM - overlap), mid exits at midM + overlap, and far
 * runs to the draw edge and dies on f alone. */
function applyTreeFades(
  mesh: Record<string, THREE.ShaderMaterial>,
  meshFar: Record<string, THREE.ShaderMaterial>,
  impostor: THREE.ShaderMaterial | null,
  mesh3d: Tree3dMaterials | null,
  shared: TreeShared,
  lodM: number,
  drawM: number,
  fadeM: number
): void {
  const band = fadeBandM(fadeM);
  const farLo = farFadeLo(lodM, drawM, band);
  for (const m of Object.values(mesh)) {
    m.uniforms.uFade!.value.set(lodM, band);
  }
  for (const m of Object.values(meshFar)) {
    // Arrives solid (no fade-in band: it is a mesh, not a bake) and goes out at
    // the kind's own draw edge.
    m.uniforms.uFadeIn!.value.set(0, 0);
    m.uniforms.uFade!.value.set(farLo, band);
  }
  if (impostor) {
    impostor.uniforms.uFadeIn!.value.set(lodM, band);
    impostor.uniforms.uFade!.value.set(farLo, band);
  }
  if (!mesh3d) return;
  const ov = TREE3D_V1.overlapM;
  shared.uLeafCurve.value.set(TREE3D_V1.fullM, TREE3D_V1.midM, TREE3D_V1.farF_M, farLo + band);
  for (const bag of [mesh3d.near, mesh3d.mid, mesh3d.far]) {
    for (const m of Object.values(bag)) {
      m.uniforms.uFadeIn!.value.set(0, 0);
      m.uniforms.uFade!.value.set(farLo, band);
    }
  }
  for (const m of Object.values(mesh3d.near)) {
    m.uniforms.uLeafCap!.value.set(1, TREE3D_V1.capMid, lodM - ov, lodM + ov);
  }
  for (const m of Object.values(mesh3d.mid)) {
    m.uniforms.uLeafCap!.value.set(TREE3D_V1.capMid, TREE3D_V1.capFar, TREE3D_V1.midM - ov, TREE3D_V1.midM + ov);
  }
  // P2e step 3: this bag was the one `applyTreeFades` never wrote, so the far
  // material ran on its construction sentinel `(capFar, capFar, 1e9, 2e9)` - a
  // ramp no other bucket uses, and the only `t3Cap` value that could arrive from
  // outside this function. Far has no next bucket: its cap is flat and `f` alone
  // carries it to 0, so the band is the far fade itself - a finite interval that
  // follows `drawM x budget`, never a 1e9 placeholder.
  for (const m of Object.values(mesh3d.far)) {
    m.uniforms.uLeafCap!.value.set(TREE3D_V1.capFar, TREE3D_V1.capFar, farLo, farLo + band);
  }
}

/** Copy this frame's GUI look into the shared slots: a trunk's wind and its straw
 * are live knobs, and both programs read the same objects. */
export function syncTreeLook(u: TreeShared): void {
  u.uSway.value.set(SCATTER_V1.treeBendMps, SCATTER_V1.treeSwayRate, SCATTER_V1.treeFlutter);
  u.uDryMix.value = SCATTER_V1.treeDryMix;
  u.uShadow.value.set(
    SCATTER_V1.treeShadowRadius,
    SCATTER_V1.treeShadowSun,
    SCATTER_V1.treeShadowStrength,
    SCATTER_V1.treeShadowNearM
  );
  u.uShadowLift.value = SCATTER_V1.treeShadowLiftM;
}

/** The palms share the tree program but not the tree's mark: their shade is a
 * crown on top of a bare trunk, so the ellipse sits almost under the crown and
 * darkens the sand less (`palmShadow*` in config/scatter.ts, V1c). */
export function syncPalmLook(u: TreeShared): void {
  syncTreeLook(u);
  u.uShadow.value.set(
    SCATTER_V1.palmShadowRadius,
    SCATTER_V1.palmShadowSun,
    SCATTER_V1.palmShadowStrength,
    SCATTER_V1.treeShadowNearM
  );
  u.uShadowLift.value = SCATTER_V1.palmShadowLiftM;
}
