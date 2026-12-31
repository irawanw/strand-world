/* sotmLeaves.ts - LAB-only wiring for INSTANCED oak leaves (OAK3-5f / L2).
 * One template per tier, one instance per leaf (~20 floats). OAK3-LOD L2 splits the instances
 * into CLUMP CHUNKS so each clump picks its own tier by its own distance to the camera.
 * Inputs: GrowResult, the bark geometry (placement record), the URL query, the LEAF_INSTANCED
 * hero material (uniforms shared with the bark material).
 * Outputs: the leaf report for __LAB.info() and a LOD controller for the chunk meshes.
 * Invariants: placement numbers come from SotmRow.leaf; the basis is stampLeaf's; no game import. */
import * as THREE from 'three';
import type { OakLeaf3d } from '../../config/oakLab';
import { pickTiers, scaleLodRow, tierBands } from '../../render/veg/oakLeafLod';
import { buildLeafTier } from '../../render/veg/oakLeafInstanced';
import { placeLeaves } from '../../render/veg/tree/leaves';
import type { LeafInstance, LeafRow } from '../../render/veg/tree/leaves';
import { withPlacementRepeated } from './placement';
import type { GrowResult } from '../../render/veg/tree/grow';
import { buildChunks, chunkByDistance, chunkTiers, compactChunks } from './lodChunks';
import type { LeafChunk } from './lodChunks';
import { buildLeafLevels, levelCount, levelKeptFraction, levelScale } from './lodVolume';
import type { LeafLevels } from './lodVolume';
import { OAK_PIXEL_RULE, lodBands } from '../../lod/pixelRule'; // USER 11-17 leaf shapes
import { selectMacroLeaves } from './macroSelect';
import { cheapTier } from '../../lod/governorLever';

type LeafApply = (cam: THREE.Vector3, focus: [number, number, number], closeUp?: boolean,
  lodWeights?: readonly number[]) => void;

export interface SotmLeafInfo {
  leaves: number; tris: number; tips: number; nodes: number; minLight: number; meanLight: number;
  ms: number; items: readonly LeafInstance[]; normalBend: number;
  eligibleShoots: number; leafShoots: number; maxPerShoot: number;
}

/** Place leaves; the geometry is built by the LOD controller (instanced draws per clump+tier). */
export function stampSotmLeaves(g: GrowResult, row: LeafRow, seed: number, _geo: THREE.BufferGeometry): SotmLeafInfo {
  const t0 = performance.now();
  const placed = placeLeaves(g.sk, g.radii, g.sf, row, seed, g.clusters);
  return {
    leaves: placed.items.length, tris: 0, tips: placed.tips, nodes: placed.nodes,
    minLight: placed.minLight, meanLight: placed.meanLight, ms: performance.now() - t0,
    items: placed.items,
    eligibleShoots: placed.eligibleShoots, leafShoots: placed.leafShoots, maxPerShoot: placed.maxPerShoot,
    normalBend: row.normalBend ?? 0,
  };
}

/** OAK4 Step B: wrap ALREADY-PLACED leaves (placed in the build worker) in the info the assembly
 *  consumes. Skips the pure `placeLeaves` stage on the main thread. */
export function leafInfoFromItems(items: readonly LeafInstance[], normalBend: number): SotmLeafInfo {
  return {
    leaves: items.length, tris: 0, tips: 0, nodes: 0, minLight: 0, meanLight: 0, ms: 0,
    items, eligibleShoots: 0, leafShoots: 0, maxPerShoot: 0, normalBend,
  };
}

/** The `leaf` camera focuses on an actual SOTM leaf centre, not the older card vertex. */
export function sotmLeafFocus(items: readonly LeafInstance[]): [number, number, number] {
  let best = -Infinity, bx = 0, by = 0, bz = 0;
  for (const it of items) {
    const r = Math.hypot(it.p[0], it.p[2]);
    if (r > best) { best = r; bx = it.p[0]; by = it.p[1]; bz = it.p[2]; }
  }
  let sx = 0, sy = 0, sz = 0, n = 0;
  for (const it of items) {
    const dx = it.p[0] - bx, dy = it.p[1] - by, dz = it.p[2] - bz;
    if (dx * dx + dy * dy + dz * dz > 0.3 * 0.3) continue;
    sx += it.p[0]; sy += it.p[1]; sz += it.p[2]; n++;
  }
  return n ? [sx / n, sy / n, sz / n] : [bx, by, bz];
}

export interface SotmLeafStage {
  q: URLSearchParams; scene: THREE.Scene; mat: THREE.ShaderMaterial;
  src: THREE.BufferGeometry; treeGeo: THREE.BufferGeometry;
  items: readonly LeafInstance[]; sinkY: number; normalBend: number;
  depth: THREE.Material;
  blade: OakLeaf3d;
  /** L5/L7a: LIVE tree size supplier (relative to the 12 m ref); scales bands + shell edge. */
  sizeScale?: () => number;
  /** USER 11-17 leaf shapes: the view camera + drawing-buffer height, for the pixel-rule shape
   *  bands (lobed -> rounded -> blade) and the frustum pick of the near chunks. */
  camera?: THREE.PerspectiveCamera;
  screenH?: () => number;
  /** G1-hero: world position of the tree base (the lab tree stands at the origin). The CPU LOD
   *  distances (lambda, shape chunk pick) are measured from here. Yaw must be 0. */
  origin?: readonly [number, number, number];
  /** OAK4-C: node -> wind axis map (windAxes.ts). Packed into each leaf's iLevel so the GPU
   *  can move the petiole with its parent twig. Omitted = axis 0 (old behaviour). */
  nodeAxis?: Int32Array | undefined;
  /** OAK4-H: the governor's screen-error scale. Under load the single-tier fast path pins its
   *  one shape to the cheaper rounded outline (8 samples instead of 48) — invisible inside the
   *  lobe band, and it keeps the fast path instead of doubling vertex work. Omitted = 1 (no
   *  change). Checked by governorLever.cheapTier with hysteresis (no per-frame flip). */
  govScale?: () => number;
}

/** USER 11-17: "lod 0 real leaf for leaf inside camera, lod 1 rounded leaf, lod 2/3 fine".
 *  Shape per leaf comes from the PIXEL RULE (src/lod/pixelRule.ts): the lobed tier-0 leaf until a
 *  1 cm lobe drops under ~1 px, the rounded tier-1 leaf until a 10 cm leaf does, then the tier-2
 *  blade (LOD 2/3, unchanged). The two shapes of a band share each leaf's pixels through a
 *  complementary screen dither (tree.frag), so a leaf changes shape gradually with distance,
 *  never in one frame. The CPU only decides which chunks' tier-0/1 meshes are worth SUBMITTING
 *  (conservative: nearest point of the chunk, + margin, inside the frustum); the shader decides
 *  which pixels each draws. */
const SHAPE_MARGIN_M = 2;
const _frustum = new THREE.Frustum(), _pv = new THREE.Matrix4(), _sphere = new THREE.Sphere();
function shapeBands(o: SotmLeafStage): [number, number, number, number] {
  const cam = o.camera, h = o.screenH?.() ?? 900;
  // E2 cost A/B: the lobe size sets where the detailed shape ends. A smaller value hands
  // over to the rounded tier sooner; the same dithered band keeps the swap gradual.
  const q = typeof location === 'undefined' ? null : new URLSearchParams(location.search);
  const override = Number(q?.get('lobeM'));
  const row = override > 0 ? { ...OAK_PIXEL_RULE, lobeM: override } : OAK_PIXEL_RULE;
  const [lobe, leaf] = lodBands(row, cam?.fov ?? 35, h);
  return [lobe!.startM, lobe!.endM, leaf!.startM, leaf!.endM];
}
/** Which of tier 0 / tier 1 each chunk submits this frame (tier 2 = the volume mesh, always). */
function pickShapeChunks(o: SotmLeafStage, chunks: readonly LeafChunk[], b: readonly number[],
  force: number, singleTier = false, cheap = false): void {
  const cam = o.camera; if (!cam) return;
  const S = (o.mat.uniforms.uTreeScale?.value as number | undefined) ?? 1;
  _pv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); _frustum.setFromProjectionMatrix(_pv);
  const p = cam.position, org = o.origin ?? [0, 0, 0];
  // OAK4-H: with the fast path on, submit ONE tier. Under load (cheap) that one tier is the
  // rounded mesh (tier 1); otherwise the lobed mesh (tier 0). Never both — that is the D14
  // dither-split regression. uShapeForce (set by applyVolume) makes it cover every pixel.
  const pinCheap = cheap && singleTier && force < 0;
  for (const ch of chunks) {
    _sphere.center.set(org[0] + ch.centre[0] * S, org[1] + (ch.centre[1] + o.sinkY) * S - o.sinkY, org[2] + ch.centre[2] * S);
    _sphere.radius = ch.radius * S + SHAPE_MARGIN_M;
    const inView = _frustum.intersectsSphere(_sphere);
    const dc = p.distanceTo(_sphere.center);
    const near = Math.max(0, dc - _sphere.radius), far = dc + _sphere.radius;
    const t0 = force >= 0 ? force === 0 : !pinCheap && near < b[1]!;
    const t1 = force >= 0 ? force === 1 : pinCheap ? near < b[1]! : !singleTier && near < b[3]! && far > b[0]!;
    // F1.2: never submit an empty draw - a 0-instance mesh costs a full draw (~100-270 us CPU)
    // and renders nothing by construction
    const n0 = (ch.meshes[0]!.geometry as THREE.InstancedBufferGeometry).instanceCount;
    const n1 = (ch.meshes[1]!.geometry as THREE.InstancedBufferGeometry).instanceCount;
    ch.meshes[0]!.visible = inView && t0 && n0 > 0; ch.meshes[1]!.visible = inView && t1 && n1 > 0;
    ch.meshes[2]!.visible = false; ch.meshes[3]!.visible = false;
  }
}

/** ONE shadow caster (every 4th leaf, far tier) - the sun never sees the individual chunks. */
function leafCaster(o: SotmLeafStage, items: readonly LeafInstance[]): THREE.Mesh {
  // N4 rule: a sparse caster would cast too-small shadows; 1.6x blade area per kept leaf.
  const castItems = items.filter((_, i) => i % 4 === 0).map((it) => ({ ...it, size: it.size * 1.6 }));
  const geo = withPlacementRepeated(buildLeafTier(castItems, o.blade, 2, o.normalBend, undefined, o.nodeAxis), o.treeGeo, castItems.length);
  const hidden = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
  const m = new THREE.Mesh(geo, hidden);
  m.frustumCulled = false; m.castShadow = true; m.customDepthMaterial = o.depth;
  // L2c: the caster is SHADOW-ONLY (layer 1). The sun's shadow camera enables layer 1, the main
  // camera does not - so the 1.6 M caster triangles are no longer paid twice per frame.
  m.layers.set(1);
  m.visible = o.q.get('leaves') !== '0' && o.q.get('leafShadow') !== '0';
  o.scene.add(m);
  return m;
}

/** The camera-filtered MACRO draw for the 40 cm leaf close-up, kept out of sotmLeafLod. */
function createMacro(o: SotmLeafStage) {
  let mesh: THREE.Mesh | null = null, sig = '', tris = 0;
  return {
    get mesh() { return mesh; }, get tris() { return tris; },
    set(on: boolean) { if (mesh) mesh.visible = on; if (!on) sig = ''; },
    update(near: LeafInstance[], ids: number[]) {
      const s = ids.join(','); if (s === sig) return; sig = s;
      if (!mesh) { mesh = new THREE.Mesh(new THREE.BufferGeometry(), o.mat);
        mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = false;
        mesh.position.y = -o.sinkY; o.scene.add(mesh); }
      mesh.visible = true;
      const geo = withPlacementRepeated(buildLeafTier(near, o.blade, 3, o.normalBend, undefined, o.nodeAxis), o.treeGeo, near.length);
      mesh.geometry.dispose(); mesh.geometry = geo; tris = (geo.getAttribute('position').count / 3) * near.length;
    }
  };
}

/** L7a (threejs-nanites): ONE leaf mesh, sorted by removal level. The shader thins by L_i;
 *  CPU sets a prefix count and the continuous level lambda. */
function buildVolume(o: SotmLeafStage, ll: LeafLevels): THREE.Mesh {
  // L7a: tier-2 blade (the hero->blade MORPH is L7b). Tier 0 on 100k leaves is 200M tris.
  // L7a fix B: L_i rides in its OWN iLevel attribute (iDensity+iBirth were merged into iRank to
  // free the slot), so iData.w keeps the season's turn rank and autumn is untouched by the LOD.
  const geo = withPlacementRepeated(buildLeafTier(ll.sorted, o.blade, 2, o.normalBend, ll.level, o.nodeAxis), o.treeGeo, ll.sorted.length);
  const mesh = new THREE.Mesh(geo, o.mat); mesh.name = 'L7_VOLUME';
  mesh.frustumCulled = false; mesh.receiveShadow = o.q.get('noReceive') !== '1';
  mesh.position.y = -o.sinkY; o.scene.add(mesh);
  return mesh;
}

/** L7a: drive the ONE leaf mesh. f(d) sets the instanceCount prefix; the shader shrinks the
 *  band leaves about their centres and scales the survivors. No tier state, no timed swap. */
function applyVolume(volMesh: THREE.Mesh, ll: LeafLevels, chunks: readonly LeafChunk[],
  mat: THREE.ShaderMaterial, cam: THREE.Vector3, _focus: readonly number[], sizeScale: number,
  lock = false, forceFrac: number | null = null, o?: SotmLeafStage, cheap = false): void {
  // USER 11-17 leaf shapes: tier 0 (lobed) / tier 1 (rounded) chunk meshes near the camera; the
  // forced LOD (dropdown / lambda slider) forces the SHAPE too: 0 -> lobed, 1/3 -> rounded, else blade.
  const b = o ? shapeBands(o) : [0, 0, 0, 0];
  // L7a: the shader's d = distance(aXZ, uCamXZ) - horizontal to the TREE BASE (origin), not
  // the off-centre leaf focus. Distance-only -> orbiting at fixed radius never moves lambda.
  const org = o?.origin ?? [0, 0, 0];
  const d = Math.hypot(cam.x - org[0], cam.z - org[2]); // G1-hero: from the tree base, not the world origin
  const force = forceFrac === null ? -1 : forceFrac < 1 / 6 ? 0 : forceFrac < 0.5 ? 1 : 2;
  // Inside the lobe band both tiers normally submit their FULL geometry and split pixels by
  // dither - nearly 2x the vertex work. At this range the two outlines are sub-pixel-identical,
  // so one tier covers every pixel with no visible change. Pin it and skip the other mesh.
  const singleTier = force < 0 && b[1]! < 1e8 && d <= b[1]! && b[0]! > 0;
  if (o) pickShapeChunks(o, chunks, b, force, singleTier, cheap);
  else for (const ch of chunks) for (const m of ch.meshes) m.visible = false;
  mat.uniforms.uShapeBands!.value.set(b[0], b[1], b[2], b[3]);
  // OAK4-H: force=1 makes the rounded tier cover every pixel (c0=0,c1=1 in tree.frag); force=0
  // does the same for the lobed tier. Either way ONE mesh answers each pixel — no dither split.
  mat.uniforms.uShapeForce!.value = singleTier ? (cheap ? 1 : 0) : force;
  volMesh.visible = true; // hidden below if the prefix count is ever 0 (never draw empty)
  // F (USER's own LOD test): the LOD dropdown FORCES lambda at any distance (0..3 -> 0, 1/3,
  // 2/3, 1 x floorLevel) instead of being ignored; the lab panel's lambda slider overrides both.
  // E2 cost A/B: a constant level bias starts the measured coverage-preserving thinning
  // closer than the 60 m anchor. Clamped to the floor so the crown keeps a valid leaf count.
  const vbQ = o?.q.get('volBias');
  const bias = vbQ ? Number(vbQ) : 0;
  const lambda = lock ? 0 : forceFrac !== null ? forceFrac * ll.floorLevel
    : Math.min(ll.floorLevel, ll.lambda(d, sizeScale) + bias);
  (volMesh.geometry as THREE.InstancedBufferGeometry).instanceCount = levelCount(ll, lambda);
  volMesh.visible = (volMesh.geometry as THREE.InstancedBufferGeometry).instanceCount > 0;
  mat.uniforms.uVolLambda!.value = lambda;
  (mat.uniforms.uVolBand!.value as THREE.Vector2).set(Math.floor(lambda), levelScale(ll, lambda));
  // Contrast: drive vLeafF from the kept fraction so the fragment pulls thinned leaves to the mean.
  mat.uniforms.uVolKept!.value = levelKeptFraction(ll, lambda); // L7a fix A: continuous across integers
}


/** Review-2 item F/E: the controller's public surface, kept out of sotmLeafLod so that function
 *  stays inside the 70-line cap (docs/CODE_RULES.md). Pure bookkeeping + the cost report. */
function leafApi(o: SotmLeafStage, s: {
  chunks: readonly LeafChunk[]; caster: THREE.Mesh; items: readonly LeafInstance[];
  mg: ReturnType<typeof createMacro>; levels: LeafLevels | null; volMesh: THREE.Mesh | null;
  key: () => string; apply: LeafApply; setBirth: (t: number) => void; setDensity: (t: number) => void;
  compact: () => void; setLambda: (f: number | null) => void; allMeshes: () => THREE.Mesh[];
  setDt: (v: number) => void; resetKey: () => void; force: () => number | null;
  setLeavesOn: (on: boolean) => void;
}) {
  const volGeo = () => (s.volMesh?.geometry as THREE.InstancedBufferGeometry | undefined);
  return {
    apply: s.apply, setBirth: s.setBirth, setDensity: s.setDensity, compact: s.compact,
    setDt: s.setDt, chunks: s.chunks.length, setLambda: s.setLambda,
    level: () => s.levels ? { floorLevel: s.levels.floorLevel, growth: s.levels.growth.map((g) => +g.toFixed(3)),
      target: s.levels.target, force: s.force(), kept: o.mat.uniforms.uVolKept!.value,
      lambda: +(o.mat.uniforms.uVolLambda!.value as number).toFixed(3), count: volGeo()?.instanceCount ?? 0 } : null,
    volGrowth: (): number[] | undefined => s.levels?.growth,
    volFloor: (): number | undefined => s.levels?.floorLevel,
    set: (on: boolean, cam: THREE.Vector3, focus: [number, number, number]): void => {
      s.setLeavesOn(on); for (const m of s.allMeshes()) m.visible = on; s.caster.visible = on;
      if (on) { s.resetKey(); s.apply(cam, focus); } else s.mg.set(false);
    },
    key: s.key,
    setChunksVisible: (on: boolean): void => { for (const m of s.allMeshes()) m.visible = on; },
    setAllVisible: (on: boolean): void => { for (const m of s.allMeshes()) m.visible = on; s.caster.visible = on; if (!on) s.mg.set(false); },
    // L2b: beyond ~60 m a shadow-map texel is bigger than a leaf; thin the caster to every kth.
    setCasterStride: (k: number): void => { const cg = s.caster.geometry as THREE.InstancedBufferGeometry; cg.instanceCount = Math.max(1, Math.ceil(s.items.length / 4 / Math.max(1, k))); },
    // OAK3-LOD L2b: what the GPU actually draws, by part (no guessing at the cost).
    tris: (): { leaf: number; caster: number; meshes: number } => {
      let leaf = 0, meshes = 0;
      for (const t of s.allMeshes()) if (t.visible) {
        leaf += ((t.geometry.getIndex()?.count ?? t.geometry.getAttribute('position').count) / 3)
          * (t.geometry as THREE.InstancedBufferGeometry).instanceCount;
        meshes++;
      }
      const cg = s.caster.geometry as THREE.InstancedBufferGeometry;
      const casterTris = s.caster.visible ? ((cg.getIndex()?.count ?? cg.getAttribute('position').count) / 3) * cg.instanceCount : 0;
      return { leaf, caster: casterTris, meshes };
    },
    visible: (): boolean[] => s.allMeshes().map((m) => m.visible), meshes: (): THREE.Mesh[] => [...s.allMeshes(), s.caster],
    macroTris: (): number => s.mg.tris,
  };
}

/** CPU tier pick per clump + the camera-filtered MACRO draw for the 40 cm leaf close-up. */
export function sotmLeafLod(o: SotmLeafStage) {
  // L7a: ?lodv=tiers keeps the OLD tier/shell path for A/B; default is the ONE-set volume LOD.
  const volumeMode = o.q.get('lodv') !== 'tiers';
  const items = [...o.items].sort((a, b) => (a.birth ?? 1) - (b.birth ?? 1));
  const levels = volumeMode ? buildLeafLevels(items) : null;
  const volMesh = volumeMode && levels ? buildVolume(o, levels) : null;
  // USER 11-17: the tier-0/1 chunk leaves carry the SAME removal level as the volume blade.
  const levelMap = new Map<LeafInstance, number>();
  if (levels) levels.sorted.forEach((it, i) => levelMap.set(it, levels.level[i]!));
  const levelOf = levels ? (it: LeafInstance): number => levelMap.get(it) ?? 0 : undefined;
  const chunks: LeafChunk[] = buildChunks(o, items, levelOf);
  const caster = leafCaster(o, items);
  let birthT = 1, densityT = 1;
  // F: forced continuous level from the panel (null = drive it from the camera distance).
  let forceFrac: number | null = o.q.has('voll') ? Number(o.q.get('voll')) : null;
  // OAK4-H: the governor's "pin cheap tier" flag, with hysteresis (governorLever.cheapTier).
  let cheapTierOn = false;
  // OAK3-LOD L2f: on a slider change, compact the LIVE leaves into the instance buffers once
  // (a few ms of CPU), so the GPU never processes the leaves the shader would have culled.
  const compact = (): void => compactChunks(o, chunks, birthT, densityT, levelOf);
  const setBirth = (t: number): void => { birthT = t; compact(); };
  const setDensity = (t: number): void => { densityT = t; compact(); };
  const allMeshes = (): THREE.Mesh[] => [...chunks.flatMap((c) => c.meshes), ...(volMesh ? [volMesh] : [])];
  let key = '', lastDt = 1 / 60; const mg = createMacro(o);
  // Review 3: `setLeaves(false)` must STAY off. Before, the next frame's apply() re-showed the
  // volume mesh, so every leaves-on minus leaves-off difference was empty and the coverage gate
  // had nothing to measure.
  let leavesOn = o.q.get('leaves') !== '0';

  const updateMacro = (cam: THREE.Vector3, want: boolean): void => {
    if (!want) { mg.set(false); return; }
    // Step G: a projected-size set instead of a fixed 0.75 m sphere, so zoom and screen
    // height pick the macro leaves. One rebuild per frame, capped at MACRO_CAP.
    const ids = selectMacroLeaves(items,
      [cam.x, cam.y + o.sinkY, cam.z],
      o.camera?.fov ?? 35, o.screenH?.() ?? 900, o.sizeScale?.() ?? 1);
    const near = ids.map((i) => items[i]!);
    mg.set(true); mg.update(near, ids);
  };

  const doCloseUp = (cam: THREE.Vector3): void => {
    key = 'macro'; for (const m of allMeshes()) m.visible = false;
    o.mat.uniforms.uLeaf3dBands!.value.set(1e9, 1e9, 1, 1e9); updateMacro(cam, true);
  };
  const pinned = (w: readonly number[]): void => {
    chunkTiers(chunks, [w[0]! > 0.001, w[1]! > 0.001, (w[2]! + w[3]!) > 0.001, w[3]! > 0.001]); mg.set(false);
  };
  const applyVol = (cam: THREE.Vector3, focus: readonly number[]): boolean => {
    if (!volumeMode || !volMesh || !levels) return false;
    cheapTierOn = cheapTier(cheapTierOn, o.govScale?.() ?? 1);
    applyVolume(volMesh, levels, chunks, o.mat, cam, focus, o.sizeScale?.() ?? 1, o.q.get('lodv') === 'off', forceFrac, o, cheapTierOn); return true;
  };
  const apply = (cam: THREE.Vector3, focus: [number, number, number], closeUp = false,
    lodWeights?: readonly number[]): void => {
    if (!leavesOn) { for (const m of allMeshes()) m.visible = false; return; }
    if (lodWeights) { pinned(lodWeights); return; }
    if (closeUp) { doCloseUp(cam); return; }
    if (applyVol(cam, focus)) return;
    applyTiers(cam, focus); // ?lodv=tiers: the retired path, kept only for A/B
  };
  const applyTiers = (cam: THREE.Vector3, focus: readonly number[]): void => {
    const s = o.sizeScale?.() ?? 1, blade = scaleLodRow(o.blade, s), shellM = 370 * s;
    chunkByDistance(chunks, cam, (d) => d > shellM ? [3] : d > 30 ? [2] : pickTiers(d, blade), lastDt);

    const tiers = pickTiers(Math.hypot(cam.x - focus[0]!, cam.y - focus[1]!, cam.z - focus[2]!), blade), b = tierBands(tiers, blade); o.mat.uniforms.uLeaf3dBands!.value.set(b[0], b[1], b[2], b[3]);
    updateMacro(cam, tiers.includes(3));
  };
  return leafApi(o, { chunks, caster, items, mg, levels, volMesh, key: () => key, apply, setBirth,
    setDensity, compact, setLambda: (f) => { forceFrac = f; }, allMeshes,
    setDt: (v) => { lastDt = v; }, resetKey: () => { key = ''; }, force: () => forceFrac,
    setLeavesOn: (on) => { leavesOn = on; } });

}
