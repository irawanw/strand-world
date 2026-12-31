/* scLines.ts - the OAK2 SC1 debug view: the space-colonization skeleton as line segments.
 *
 * SC1 delivers a BRANCH SKELETON, not a mesh (SC2 tubes it, SC3 leafs it), so the lab needs a way
 * to look at it: `?sc=lines` draws one line per node->parent over the top of the lab's own tree.
 * That is enough to judge the things the gate asks about - how many branch orders, how dense the
 * outer twig shell is, where the trunk splits, whether the leaders are sinuous - and nothing else,
 * which is why it is a line list and not a renderer.
 *
 * SC2 adds `?sc=mesh`: the same skeleton through render/veg/scTubes.ts, drawn with the lab's OWN
 * hero tree material, so the bark, the wind and the shadow are the ones the game will use.
 *
 * LAB ONLY: nothing in src/render/scatter imports this, so no game pixel can move.
 * How to change safely: the geometry is non-indexed pairs, so `position` must stay 2 vertices per
 * node; SC2's tube builder reads the node arrays directly, not this geometry. */
import * as THREE from 'three';
import cleanAoUrl from '../../assets/hero/oak_scan_clean_ao_1k.jpg';
import cleanColorUrl from '../../assets/hero/oak_scan_clean_color_1k.jpg';
import cleanNormalUrl from '../../assets/hero/oak_scan_clean_normal_1k.jpg';
import cleanRoughUrl from '../../assets/hero/oak_scan_clean_rough_1k.jpg';
import rawAoUrl from '../../assets/hero/oak_ao_1k.jpg';
import rawColorUrl from '../../assets/hero/oak_color_1k.jpg';
import rawNormalUrl from '../../assets/hero/oak_normal_1k.jpg';
import rawRoughUrl from '../../assets/hero/oak_roughness_1k.jpg';
import { OAK_SC_TUBES_V1, OAK_SC_V1, type OakSC } from '../../config/oakSC';
import { SOTM_ROW_V1 } from '../../config/trees/heroRow'; // OAK3-4
import type { SotmRow } from '../../render/veg/tree/grow'; // OAK3-N4 profiles
import { buildChains } from '../../render/veg/tree/chains'; // OAK3-4
import { growToCached } from '../../render/veg/tree/grow'; // OAK3-4
import { pipeRadii } from '../../render/veg/tree/radii'; // OAK3-4
import { OAK_BARK_SC_V1, type OakBarkSc } from '../../config/oakBark';
import { OAK_LAB_FLARE } from '../../config/oakLab';
import { FOREST_WALK_LAB } from '../../config/forestWalkLab';
import { ZOOM_V1 } from '../../config/zoom';
import { metresPerPixelAt1M, OAK_PIXEL_RULE } from '../../lod/pixelRule';
import type { GrowResult } from '../../render/veg/tree/grow';
import { stampSotmLeaves, leafInfoFromItems } from './sotmLeaves'; // OAK3-5b
import type { SotmLeafInfo } from './sotmLeaves';
import { unpackLeaves } from '../../render/shared/buildData'; // OAK4-B: worker-built leaves
import type { TreeData } from '../../render/shared/buildData';
import { withPlacement } from './placement';
import { growOakSC, type SCResult, type SCStats } from '../../render/veg/spaceColonize';
import { buildSCBarkAtlas } from '../../render/veg/scBarkAtlas';
import { bakeSCBark } from '../../render/veg/scBarkAtlasTextures';
import { buildSCTubes, type SCTubeInfo } from '../../render/veg/scTubes';
import { segTint, writeSeg } from './lineSegs';
import { stageSotm } from './sotmLines'; // OAK3-1c: ?gen=sotm (sotmLines imports only this file's TYPE, so no runtime cycle)
import { buildWoodLevels } from './woodLevels'; // OAK3-LOD L2c: radius-sorted wood drawRange prefixes

/** What the SC view put in the scene, for `__LAB.info()` and for the shot report. */
/** Where the cameras should look when the SC tree IS the tree (SC2b-fix). */
export interface SCPose {
  /** drawn trunk radius at chest height, root flare included */
  trunkR: number;
  /** trunk centre at chest height */
  cx: number;
  cz: number;
  /** a point on the outer, low canopy, for the leaf view */
  leaf: [number, number, number];
}

export interface SCStage {
  pose: SCPose | null;
  stats: SCStats | null;
  tubes: SCTubeInfo | null;
  /** SC2b: what this tree's own bark atlas cost, or null when the mesh is not on. */
  bark: {
    workerMs: number;
    texels: number;
    mapMB: number;
    w: number;
    h: number;
    pxPerM: number;
    patterned: number;
    plainChains: number;
  } | null;
  /** OAK3-1c: the SOTM sapling hides the lab's own hero tree (it is 100x bigger than a year-1 stem). */
  hideTree?: boolean;
  /** OAK3-2: the SOTM year-loop stats, printed by __LAB.info() (grow.ts numbers + buildMs). */
  sotm?: Record<string, unknown>;
  /** OAK3-5b: the SOTM leaf stamp, for __LAB.info() and the plate report. */
  leaf?: SotmLeafInfo | undefined;
  /** OAK3-5b: the drawn SC mesh + its source geometry (for the CPU LOD index) + bark-only index. */
  mesh?: THREE.Mesh;
  leafGeo?: THREE.BufferGeometry;
  barkIndex?: THREE.BufferAttribute;
  /** OAK3-LOD L2c: radius-sorted wood index prefixes (thick first), one bark draw per pass. */
  woodIndices?: THREE.BufferAttribute[];
  /** OAK4-C: the grown node arrays the mesh was built from. The wind axis table is derived
   *  from these (same node indices as the mesh's `vnode` attribute). */
  sc?: import('../../render/veg/spaceColonize').SCResult;
}

/** One segment per non-root node THICK ENOUGH to matter, coloured by branch level. `minR` is the
 * SC1b fix for the debug view itself: every line was the same pixel width, so the 3-5 leaders the
 * gate asks for were invisible in a tangle of twigs (?sc=lines&minR=0.03 draws trunk + limbs). */
export function scLineGeometry(r: SCResult, minR = 0): THREE.BufferGeometry {
  const segs = r.count - 1;
  const pos = new Float32Array(segs * 6);
  const col = new Float32Array(segs * 6);
  let w = 0;
  for (let i = 1; i < r.count; i++) {
    const p = r.parent[i]!;
    if (p < 0 || r.radius[i]! < minR) continue;
    w = writeSeg(pos, col, w,
      [r.pos[p * 3]!, r.pos[p * 3 + 1]!, r.pos[p * 3 + 2]!],
      [r.pos[i * 3]!, r.pos[i * 3 + 1]!, r.pos[i * 3 + 2]!],
      segTint(Math.min(1, r.level[i]! / 6)));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setDrawRange(0, w / 3); // minR skips nodes, so the tail of the buffers is unused
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/* The SC mesh borrows the hero tree's instanced placement record (lab/tree/placement.ts):
 * without it every vertex lands at the record's origin with scale 0 - a flat pancake. */

/** Grow the skeleton and hang it in the scene when (and only when) `?sc=lines` or `?sc=mesh` is on.
 * `sinkY` is the lab's planted offset, so the SC tree stands on the same ground as the ez-tree;
 * `treeMat` and `treeGeo` are the lab's own hero material and its bark colour (aBark), which is
 * how the mesh gets the game's bark without a second copy of the oak's colour anywhere. */
/* SC2e BISECT (planner 09:28): the two shading toggles that are not mesh flags - the bark normal
   strength and the whole aMacro attribute. `macro=0` writes the NEUTRAL macro (moss 0, brightness 1),
   because zeroes there would multiply the albedo to black and prove nothing. */
/** OAK3-4: grow the SOTM model (cached build), chain it (chains.ts) and wrap the node arrays
 * as an SCResult so the SC mesh pipeline below can draw it. `o` = the SC row with THIS tree's
 * measured trunk radius and height - the builder normalises ring counts, tip skip and bark
 * arc-step by those, so they must be the tree's, not the authored SC oak's. */
function sotmMesh(q: URLSearchParams, row: SotmRow = SOTM_ROW_V1): { res: SCResult; o: OakSC; g: GrowResult } {
  const years = Math.max(1, Math.min(row.years, Number(q.get('y') ?? row.years) || row.years));
  const seed = Number(q.get('seed') ?? 4242) || 4242;
  const g = growToCached(row, seed, years);
  const radii = pipeRadii(g.sk, row);
  const trunkR = radii.r[0] ?? 0.4;
  const cs = buildChains(g.sk, radii, Math.min(OAK_SC_TUBES_V1.tipSkipFrac * trunkR, row.tipRadiusM * 0.95)) // OAK3-3: 2.7 mm twigs sit under the trunk-relative skip; domes stay;
  const st = g.stats;
  let levels = 1;
  for (let i = 0; i < cs.count; i++) if (cs.level[i]! + 1 > levels) levels = cs.level[i]! + 1;
  const res: SCResult = {
    scaffold: new Uint8Array(cs.count),
    count: cs.count,
    pos: cs.pos,
    parent: cs.parent,
    radius: cs.radius,
    level: cs.level,
    carry: cs.carry, // OAK3-5a rule A.1: the thickest child carries the chain through the join
    stats: {
      nodes: cs.count, steps: st.metamers, levels, twigs: 0, // the SOTM twig gate is its own stat, not this one
      crownWidthM: st.wOverH * st.heightM, crownHeightM: st.heightM, widthOverHeight: st.wOverH,
      crownWidthP95M: st.wOverH * st.heightM, widthP95OverHeight: st.wOverH, // no p95 pass yet: report the same box
      splitHeightM: 0, widestY: st.widestRowFrac * st.heightM, topY: st.heightM,
      attractors: 0, killed: 0, ms: 0, topTaper: 0, baseTaper: 0, leaderLeanDeg: 0,
      leaders: st.limbCount, leaderRadii: [],
    },
  };
  return { res, o: { ...OAK_SC_V1, trunkRadiusM: trunkR, heightM: st.heightM }, g };
}

function bisectShade(treeMat: THREE.ShaderMaterial, geo: THREE.BufferGeometry, off: (k: string) => boolean): void {
  if (off('normal')) treeMat.uniforms.uHero!.value.w = 0;
  if (!off('macro')) return;
  const a = geo.getAttribute('aMacro');
  for (let i = 0; i < a.count; i++) a.setXYZW(i, 0, 1, 0, 0);
  a.needsUpdate = true;
}

/** The atlas bark path, kept out of stageOakSC so the staging function stays under the cap. */
async function atlasBark(r: SCResult, o: OakSC, treeMat: THREE.ShaderMaterial, renderer: THREE.WebGLRenderer): Promise<{ atlasUv: Float32Array; info: NonNullable<SCStage['bark']> }> {
  const atlas = buildSCBarkAtlas(r, o, OAK_BARK_SC_V1);
  const baked = await bakeSCBark(r, atlas, o.heightM, OAK_BARK_SC_V1, renderer);
  treeMat.uniforms.uBarkColor!.value = baked.color;
  treeMat.uniforms.uBarkNormal!.value = baked.normal;
  treeMat.uniforms.uBarkRough!.value = baked.rough;
  treeMat.uniforms.uBarkAO!.value = baked.ao;
  treeMat.uniforms.uHero!.value.x = 1; // the uv is already in atlas metres-to-rectangle space: no tile
  treeMat.uniforms.uHexA = { value: new THREE.Vector3(0, 0, 7) }; // one rectangle: nothing to hex
  return {
    atlasUv: baked.atlas.nodeUv,
    info: {
      workerMs: baked.workerMs, texels: baked.texels, mapMB: baked.mapMB,
      w: baked.atlas.w, h: baked.atlas.h, pxPerM: baked.atlas.pxPerM,
      patterned: baked.atlas.patterned, plainChains: baked.atlas.plainChains
    },
  };
}

export async function stageOakSC(scene: THREE.Scene, q: URLSearchParams, sinkY: number, treeMat: THREE.ShaderMaterial, treeGeo: THREE.BufferGeometry, renderer: THREE.WebGLRenderer, row: SotmRow = SOTM_ROW_V1, prebuilt?: TreeData): Promise<SCStage> {
  const mode = q.get('sc');
  if (mode !== 'lines' && mode !== 'mesh') return { pose: null, stats: null, tubes: null, bark: null };
  if (mode === 'lines' && q.get('gen') === 'sotm') return stageSotm(scene, sinkY, q); // OAK3: ?gen=sotm[&y=year] the self-organizing model
  // OAK3-4 (planner: judge on the MESH): ?sc=mesh&gen=sotm chains the new model into the SAME builder below.
  // OAK4-B: `prebuilt` (from the data worker + cache) replaces the main-thread grow/place stages;
  // the assembly below (buildSCTubes / buildLeafTier / materials) is identical either way.
  const gen = !prebuilt && q.get('gen') === 'sotm' ? sotmMesh(q, row) : null; // `o` carries THIS tree's measured trunk radius and height
  const r = prebuilt ? prebuilt.sc : gen ? gen.res : growOakSC(OAK_SC_V1);
  const o = prebuilt
    ? { ...OAK_SC_V1, trunkRadiusM: prebuilt.o.trunkRadiusM, heightM: prebuilt.o.heightM }
    : gen ? gen.o : OAK_SC_V1;
  if (mode === 'lines') {
    const raw = q.get('minR');
    const minR = raw === null ? 0 : Math.max(0, Number(raw) || OAK_SC_V1.lineMinRadius);
    const m = new THREE.LineSegments(scLineGeometry(r, minR), new THREE.LineBasicMaterial({ vertexColors: true }));
    m.frustumCulled = false;
    m.position.y = -sinkY;
    scene.add(m);
    return { pose: null, stats: r.stats, tubes: null, bark: null };
  }
  const src = treeGeo.getAttribute('aBark') as THREE.BufferAttribute;
  const bark = new THREE.Color(src.getX(0), src.getY(0), src.getZ(0)); // the hero tree's own aBark
  /* SC2b (planner 06:45): this tree's bark is baked ONCE, into its own atlas - one rectangle per
   * chain, the pattern evaluated at the real 3D surface point, nothing tiled. `?bark=scan` puts the
   * shipped JPEG bark back for a side-by-side. */
  /* SC2c (planner 08:35, user: "we can use image but make sure no repeat pattern include moss and
   * center circle, cracked, bump etc"): the DEFAULT bark is the CLEANED scan - tools/bark_clean.py
   * took the moss streak, the three round knots and the large light/dark zones out of the image, and
   * what is left is hex-tiled (lib/hextile.glsl) so no copy of the tile meets a neighbour edge-on.
   * Moss comes back as a RULE through the hero program's own uMoss hook; `?bark=raw` is the shipped
   * maps (the A/B control) and `?bark=atlas` is SC2b's per-tree bake, still here behind the switch. */
  const source = (q.get('bark') ?? OAK_BARK_SC_V1.barkSource) as 'scan' | 'raw' | 'atlas';
  let atlasUv: Float32Array | undefined;
  let info: SCStage['bark'] = null;
  if (source === 'atlas') {
    const baked = await atlasBark(r, o, treeMat, renderer);
    atlasUv = baked.atlasUv;
    info = baked.info;
  } else {
    await useScanBark(treeMat, renderer, source === 'raw' ? RAW_URLS : CLEAN_URLS, OAK_BARK_SC_V1, o.heightM, q.get('hex') !== '0');
  }
  /* SC2d A/B: `?join=plain` builds the steep forks as a plain strip off the chain's START ring
   * instead of the cone fan, to test whether the fan's swept uv is the trunk's chevron column. */
  /* SC2e BISECT (planner 09:28: "render trunk2m with ONE toggle at a time"). Each flag is lab-only and
   * defaults to the shipped behaviour; `?bark=raw` and `?hex=0` already existed. There is no
   * `start rings` toggle because planRings only allocates START RINGS on the atlas path - the scanned
   * bark mesh has none to switch off. */
  const off = (k: string): boolean => q.get(k) === '0';
  // OAK3-LOD L2b: wood levels - `?wood=low` drops sub-pixel chains (fewer ring segments).
  // Wood prefixes per stand level: L1 keeps every twig (its grown leaves floated where a twig was cut).
  const wood = q.get('wood') === 'low'
    ? { ...OAK_SC_TUBES_V1, segments: [2, 3, 5, 8, 12], bigRMinSegments: 8, tipSkipFrac: 0.14 } : OAK_SC_TUBES_V1;
  const join = q.get('join') === 'plain' ? { ...wood, steepJoinRad: 99 } : wood;
  const built = buildSCTubes(r, join, o, bark, atlasUv, OAK_BARK_SC_V1, off('mid') ? undefined : OAK_LAB_FLARE, !off('swell'));
  // F1.9: L1 wood threshold from the pixel rule - a twig whose DIAMETER is < 1 px at the L1
  // band's near edge (the hero band's low edge, heroRadiusM x (1-hysteresis)) is not drawn at L1.
  // buildWoodLevels prepends the keep-all level 0, so thresholds are [L1, L2] (was [0, 0.07]:
  // the duplicated 0 made L1 draw the FULL hero wood - 195K tris x every L1 tree).
  const woodL1NearM = FOREST_WALK_LAB.quality.heroRadiusM * (1 - OAK_PIXEL_RULE.hysteresis);
  const woodL1MinRadiusM = (woodL1NearM * metresPerPixelAt1M(ZOOM_V1.baseFovDeg, renderer.domElement.height)) / 2;
  const woodIndices = q.get('wood') === 'off' ? [] : buildWoodLevels(built.geo, r.radius, [woodL1MinRadiusM, 0.07]);
  bisectShade(treeMat, built.geo, off);
  /* OAK3-5b: SC3 leaves on the SOTM mesh only. placeLeaves is a pure stage fed by the same
   * grown skeleton/radii/shade grid the tubes came from; the existing oak leaf stamp writes
   * all three tiers into this geometry, so no card and no new leaf shape exists anywhere. */
  const barkIndex = built.geo.getIndex()!; // bark-only index: ?leaves=0 / setLeaves(false)
  const leaf = (prebuilt || gen) && q.get('leaves') !== '0'
    ? prebuilt
      ? leafInfoFromItems(unpackLeaves(prebuilt.leaves), prebuilt.meta.normalBend)
      : stampSotmLeaves(gen!.g, row.leaf, Number(q.get('seed') ?? 4242) || 4242, built.geo)
    : undefined;
  /* SC2h item 6: the flare is no longer a post-hoc scaling of positions. `buildSCTubes` grows the
   * lobed rings and makes the bark u from their own arc (see the comment there), so there is nothing
   * to apply here - and `?flare=0` above now removes the flare from BOTH the shape and the uv, which
   * is what the bisect needed to see in the first place. */
  const mesh = new THREE.Mesh(withPlacement(built.geo, treeGeo), treeMat);
  mesh.castShadow = !off('shadow'); // SC2e BISECT: crown shadow falling across the trunk
  mesh.receiveShadow = true;
  mesh.position.y = -sinkY;
  scene.add(mesh);
  return {
    pose: scPose(built.geo), stats: r.stats, tubes: built.info, bark: info,
    leaf, mesh, leafGeo: built.geo, barkIndex, woodIndices, sc: r,
  };
}

/* SC2b-fix (planner 08:22): the lab read the trunk radius and the leaf point off `assets.treeGeo`,
 * which is the HIDDEN ez-tree - with ?sc=mesh that trunk is not drawn, so `treeLabPose` aimed the
 * bark camera at nothing and the plate came back sky and grass with a sliver of trunk at the edge.
 * Measured on the DRAWN geometry instead, root flare included, at the height the view asks for. */
function scPose(geo: THREE.BufferGeometry): SCPose {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const rs: number[] = [];
  let cx = 0,
    cz = 0,
    lx = 0,
    ly = 1.4,
    lz = 0,
    best = -1e9;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      y = pos.getY(i),
      z = pos.getZ(i);
    if (Math.abs(y - 1.4) <= 0.15) {
      rs.push(Math.hypot(x, z));
      cx += x;
      cz += z;
    }
    const d = Math.hypot(x, z) - 0.3 * y; // outer and low: ref10's canopy hangs out, not up
    if (y > 1 && d > best) {
      best = d;
      lx = x;
      ly = y;
      lz = z;
    }
  }
  rs.sort((a, b) => a - b);
  let leaf: [number, number, number] = [lx, ly, lz];
  /* OAK3-5d: the outermost leaf VERTEX is the edge of a spray, so aiming at it put the
   * cluster at the right edge of `leaf`. Average the leaf vertices around it instead. */
  const part = geo.getAttribute('aPart') as THREE.BufferAttribute | undefined;
  if (best > -1e9 && part) {
    let sx = 0, sy = 0, sz = 0, n = 0;
    for (let i = 0; i < pos.count; i++) {
      if (Math.round(part.getX(i)!) !== 1) continue;
      const dx = pos.getX(i) - lx, dy = pos.getY(i) - ly, dz = pos.getZ(i) - lz;
      if (dx * dx + dy * dy + dz * dz > 0.3 * 0.3) continue;
      sx += pos.getX(i); sy += pos.getY(i); sz += pos.getZ(i); n++;
    }
    if (n > 0) leaf = [sx / n, sy / n, sz / n];
  }
  return {
    trunkR: rs.length ? rs[Math.floor(rs.length / 2)]! : 0.4,
    cx: rs.length ? cx / rs.length : 0,
    cz: rs.length ? cz / rs.length : 0,
    leaf,
  };
}

/** The four maps, in the order heroShade reads them: colour, normal, rough, AO. */
const CLEAN_URLS: [string, string, string, string] = [cleanColorUrl, cleanNormalUrl, cleanRoughUrl, cleanAoUrl];
const RAW_URLS: [string, string, string, string] = [rawColorUrl, rawNormalUrl, rawRoughUrl, rawAoUrl];

/** A 1x1 white crust mask. heroMoss() multiplies its rule term by a crust mask sampled in the bark
 * uv; a real crust texture there would tile with the scan, so the crust detail stays out and the
 * MOSS does not repeat - the rule (up faces, the low damp band, the shaded side) carries it. */
function whiteMask(): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  t.needsUpdate = true;
  return t;
}

/** Put a scanned bark set on the hero material, hex-tiled, with moss by rule. */
async function useScanBark(treeMat: THREE.ShaderMaterial, renderer: THREE.WebGLRenderer, urls: [string, string, string, string], bark: OakBarkSc, heightM: number, hexOn = true): Promise<void> {
  const loader = new THREE.TextureLoader();
  const aniso = Math.min(bark.scanAniso, renderer.capabilities.getMaxAnisotropy()); // SC2e item 1
  const maps = await Promise.all(urls.map((u) => loader.loadAsync(u)));
  maps.forEach((t, i) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = aniso;
    if (i === 0) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
  });
  treeMat.uniforms.uBarkColor!.value = maps[0];
  treeMat.uniforms.uBarkNormal!.value = maps[1];
  treeMat.uniforms.uBarkRough!.value = maps[2];
  treeMat.uniforms.uBarkAO!.value = maps[3];
  treeMat.uniforms.uHero!.value.x = 1; // the mesh uv is already in TILE units (OAK_SC_TUBES_V1.tileM)
    treeMat.uniforms.uHexA = { value: new THREE.Vector3(hexOn ? bark.hexRot : 0, hexOn ? bark.hexCellTiles : 1, bark.hexWeightExp) }; // SC2d A/B: ?hex=0
  treeMat.uniforms.uHero!.value.w = bark.scanNormalGain; // SC2d item d: ref4's relief is deeper
  treeMat.uniforms.uHeroGain!.value.x = bark.scanGain; // the scan is a sunlit photo: darker on the tree
  treeMat.uniforms.uMoss = { value: new THREE.Vector4(bark.mossWeight * bark.scanMossFrac, bark.mossUpPow, 0, bark.mossLowFrac * heightM) };
  treeMat.uniforms.uMossColor = { value: new THREE.Color(bark.mossColour[0], bark.mossColour[1], bark.mossColour[2]) };
  treeMat.uniforms.uMossMask = { value: whiteMask() };
}

