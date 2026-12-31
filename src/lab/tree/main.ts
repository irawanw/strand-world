/* main.ts - the tree lab (treelab.html): one oak on a sunlit meadow floor, nothing else.
 * Purpose: build and tune the oak against the user's reference photos without the game:
 *   no terrain, streaming or pose hunting. It draws the GAME's hero tree (heroAssets.ts
 *   geometry + createHeroMaterials, the same HERO programs), lit by the game's own sun
 *   and sky (updateLightState), so a look tuned here is the game's look.
 * Inputs: URL ?view=<TREE_LAB_VIEWS name>, ?w=&h= (fixed canvas size for shots),
 *   ?t=<hours> (overrides the view's hour), ?leaves=0 (bark only: the luma tool's pair).
 *   Drag to orbit, wheel to zoom, keys 1-6 pick a view.
 * Outputs: window.__LAB { ready, setView, views, info, programs } for oak_lab_shots.
 * Invariants: the tree stands at the origin, yaw 0, base at y = -sink; U.uTime = 0 freezes wind
 *   so every shot is exact. The ground shadow is a three.js shadow map of a colour-less tree copy;
 *   the game's cascades are not in a lab. How to change safely: look values in config/hero.ts and
 *   the HERO shaders, views in treeLabViews.ts; this file only stages. */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { LIGHT_V1 } from '../../config/lighting';
import { SKY_V1 } from '../../config/sky';
import { OAK_BAKED_BARK } from '../../config/barkOak';
import { HERO_V1 } from '../../config/hero';
import { OAK_LAB_BARK_UV, OAK_LAB_FLARE, OAK_LAB_LEAF_TEX, OAK_LAB_MOSS, OAK_LAB_SHAPE, OAK_LAB_V1 } from '../../config/oakLab';
import { bakeOakLeafTexture } from '../../render/veg/oakLeafTexture';
import { pickTiers, tierBands, tierIndex } from '../../render/veg/oakLeafLod';
import { wrapBarkUv } from '../../render/veg/barkUv';
import { SCATTER_V1 } from '../../config/scatter';
import { updateLightState } from '../../render/light';
import { U } from '../../render/shared/uniforms';
import { loadHeroAssets } from '../../render/scatter/heroAssets';
import { bakeOakBark } from '../../render/veg/barkBakeTextures';
import { bakeMossMask } from '../../render/veg/mossBake';
import { GpuTimer } from '../../debug/gpuTimer';
import { appendOakLeaves } from '../../render/veg/oakLeaf';
import { applyRootFlare } from '../../render/veg/rootFlare';
import { I, createHeroMaterials, instanceGeo, writeProp } from '../../render/scatter/heroSystem';
import { treeShared, syncTreeLook } from '../../render/scatter/treeMaterial';
import { createVegGroundRig } from '../../render/scatter/vegGroundRig';
import { TREE_LAB_VIEWS, treeLabPose } from './treeLabViews';
import { mountLabUi } from './settingsPanel';
import { OAK_PIXEL_RULE, lodBands } from '../../lod/pixelRule';
import { createLodProbe } from './lodProbe';
import { labInfo, labPrograms, publishLabApi, crownBoxOf } from './labApi'; // OAK3-N14: __LAB surface
import { createSizeLive } from './sizeLive'; // OAK3-N14b: birth reveal + eased camera refit
import { createCanopyVolume } from './canopyVolume'; // OAK3-N13 H2: inner canopy backfill
import { createLodShells } from './lodShells'; // OAK3-LOD L3: clump shells at the far level
import { createLod3 } from './lod3'; import { makeCopies } from './treeCopies'; import { forestScale } from './forestBudget';
import { stageOakSC } from './scLines'; // OAK2-SC1: ?sc=lines draws the space-colonization skeleton (OAK3-1c: ?gen=sotm the new model's year 1)
import { sotmLeafLod, sotmLeafFocus } from './sotmLeaves'; // OAK3-5b/N3: SOTM leaves + close-up focus
import { resolveGlsl } from '../../render/shared/glslIncludes'; // OAK3-N2: shared leaf/shadow chunk
import { OAK_MAX_DENSITY, OAK_SIZES, growTree, oakFillYears, profileFromQuery, speciesRow } from '../../config/trees/profile'; // OAK3-N4/N14: size/density/variant
import { phenologyAt } from '../../config/trees/phenology'; // OAK3-N4: seasons

/* E3: the stopwatch starts at the top of the lab body and stops at the first
 * renderer.render. The shot tool prints both, so "time to first frame" is measured on the
 * SAME page it shoots, not in a separate harness. */
const BOOT_T0 = performance.now();
const q = new URLSearchParams(location.search);
/* OAK3-N4: one profile drives the derived growth row, leaf density and season uniforms. */
const profile = profileFromQuery(q);
/* OAK3-N14: in live mode the tree is built ONCE at max density; the panel's density slider is
 * just a uniform rank cull (?live=0 restores the old one-build-per-tune behaviour). */
const liveMode = q.get('live') !== '0';
// N14b: build the MAX tree once (density AND size) so the live slider can reveal N11c fill years.
const MAX_H = OAK_SIZES.veryBig;
const buildProfile = liveMode ? { ...profile, leafDensity: OAK_MAX_DENSITY, heightM: MAX_H } : profile;
const treeRow = growTree(buildProfile);
const sp = speciesRow(profile);
const blade = sp.blade;
const pheno = phenologyAt(sp.phenology, profile.doy);
/* Meadow floor ALBEDO. Under STUDIO_GAIN a lit surface comes back several times
 * brighter than its albedo (plant lab: (11,16,11) -> (45,66,45)), so this is dark on
 * purpose; target = the references' sunlit grass luma (ref9 85, ref1 142). */
const GROUND_SRGB = 0x1a2610;
/* Same reason as the plant lab: the game's light uniforms are pre-exposure linear
 * values; used as three.js intensities they leave Lambert at ~3 % of its albedo. */
const STUDIO_GAIN = 36;

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(q.has('w') ? 1 : Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = skyGradient();
const camera = new THREE.PerspectiveCamera(Number(q.get('fov')) || 35, 1, 0.02, 2000); // L7a: telephoto gate + 1 km far
const controls = new OrbitControls(camera, renderer.domElement);

const sun = new THREE.DirectionalLight(0xffffff, STUDIO_GAIN);
const hemi = new THREE.HemisphereLight(0xffffff, 0xffffff, STUDIO_GAIN);
sun.castShadow = q.get('shadows') !== '0'; // L2c: A/B the shadow pass's triangle cost
sun.shadow.camera.layers.enable(1); // L2c: layer-1 leaf casters are visible to the sun only
sun.shadow.mapSize.set(4096, 4096);
sun.shadow.bias = -0.0005;
scene.add(sun, sun.target, hemi);

const floor = new THREE.Mesh(
  new THREE.CircleGeometry(3000, 96), // L1b: far plates need ground out to the horizon, not an island
  new THREE.MeshLambertMaterial({ color: GROUND_SRGB })
);
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);

/** A vertical sky gradient as the scene background (the references are blue-sky days). */
function skyGradient(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 256;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#2f6fbf');
  grad.addColorStop(0.75, '#8db8e4');
  grad.addColorStop(1, '#c9dcec');
  g.fillStyle = grad;
  g.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Index lists of one part (aPart: 0 bark, 1 leaf) of the merged hero mesh. */
function partIndex(geo: THREE.BufferGeometry, part: number): number[] {
  const ap = geo.getAttribute('aPart') as THREE.BufferAttribute;
  // OAK1-L7b: the shadow casters skip the near 3D leaves. The card they replaced is in the
  // same index list and already casts the same silhouette, so the leaf geometry buys nothing
  // in the shadow map - and it was paying for two depth passes of 1.4M vertices.
  const rank = geo.getAttribute('aRank') as THREE.BufferAttribute | undefined;
  const idx = geo.getIndex()!;
  const out: number[] = [];
  for (let i = 0; i < idx.count; i += 3) {
    if (Math.round(ap.getX(idx.getX(i)!)) !== part) continue;
    if (rank && rank.getX(idx.getX(i)!) < -0.5) continue;
    out.push(idx.getX(i)!, idx.getX(i + 1)!, idx.getX(i + 2)!);
  }
  return out;
}

/** A leaf CARD vertex: on the leaf shading band and not one of the L7 near leaves. The
 * near leaves ride the same aPart value as the cards they replace, so the test also rules
 * out the L7 stamp: `aRank` < 0 is a real leaf, not a card. */
const isLeafCard = (v: THREE.BufferGeometry, i: number): boolean =>
  Math.round((v.getAttribute('aPart') as THREE.BufferAttribute).getX(i)!) === 1 &&
  (v.getAttribute('aRank') as THREE.BufferAttribute).getX(i)! > -0.5;

/** The lowest twig-end leaf vertex out on the crown's skirt: the leaf view's subject.
 * OAK1-L7: it must skip the near 3D leaves, or the view aims at a leaf this function itself
 * just grew (the framing jumped the moment the near leaves landed) - see `isLeafCard`. */
function leafPoint(geo: THREE.BufferGeometry, heightM: number): [number, number, number] {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  let maxR = 0;
  for (let i = 0; i < pos.count; i++) {
    if (isLeafCard(geo, i)) maxR = Math.max(maxR, Math.hypot(pos.getX(i), pos.getZ(i)));
  }
  let best: [number, number, number] = [0, heightM * 0.5, 0];
  for (let i = 0; i < pos.count; i++) {
    if (!isLeafCard(geo, i)) continue;
    const r = Math.hypot(pos.getX(i), pos.getZ(i));
    if (r < 0.6 * maxR || pos.getY(i) < 0.2 * heightM) continue;
    if (best[1] === heightM * 0.5 || pos.getY(i) < best[1]) best = [pos.getX(i), pos.getY(i), pos.getZ(i)];
  }
  return best;
}

/** Trunk radius at height `yM`: the median distance of bark vertices near the axis. */
function trunkRadius(geo: THREE.BufferGeometry, yM: number): number {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const ap = geo.getAttribute('aPart') as THREE.BufferAttribute;
  const rs: number[] = [];
  for (let i = 0; i < pos.count; i++) {
    if (Math.round(ap.getX(i)) !== 0 || Math.abs(pos.getY(i) - yM) > 0.15) continue;
    const r = Math.hypot(pos.getX(i), pos.getZ(i));
    if (r < 1.5) rs.push(r);
  }
  rs.sort((a, b) => a - b);
  return rs.length ? rs[Math.floor(rs.length / 2)]! : 0.4;
}

// OAK1: the lab's rows (config/oakLab.ts) - the crown LIGHT (L3) and the SHAPE (L6).
// The game's hero plant passes neither and gets HERO_PLANT_CROWN + HERO_OAK_SHAPE, so
// nothing outside this page can move.
const assets = await loadHeroAssets(renderer, OAK_LAB_SHAPE);
/* OAK1-L4: the lab's OWN baked bark (config/barkOak.ts -> render/veg/barkBake.ts, run
 * once in a worker) goes over the four ez-tree JPEG textures the assets carry. Same
 * uniforms, same shader, same tile - and the game never calls this, so `?hero=1`, the
 * grove and the golden plates still draw the shipped bark. */
/* OAK1-L4 CLOSED with the planner on the SCAN (11-15 23:55): both procedural families were
 * measured and neither beat l1_bark - ridged noise gives round blotches, a stretched Voronoi
 * and an anisotropic level set both give closed loops (docs/arch/P2_REPORT.md, OAK1-L4 REDO).
 * The baker stays in the tree for the record and stays reachable with `?bark=baked`; the
 * lab's DEFAULT bark is ez-tree's own JPEG again, which is what L5's moss now sits on. */
const bakeInfo = q.get('bark') === 'baked' ? await bakeOakBark(OAK_BAKED_BARK, renderer) : null;
if (bakeInfo) {
  const baked = bakeInfo;
  assets.bark.color = baked.color;
  assets.bark.normal = baked.normal;
  assets.bark.rough = baked.rough;
  assets.bark.ao = baked.ao;
}

/* OAK1-L5: the ROOT FLARE (ref11) - a post-pass on this page's own copy of the trunk verts,
 * before anything shares the buffer. It widens the lowest `OAK_LAB_FLARE.heightM` metres into
 * `lobes` buttresses; the shadow casters below read the SAME position attribute, so the flare
 * casts a flared shadow for free. The game never calls it: the hero plant and the grove keep
 * the straight tube. */
const flare = applyRootFlare(assets.treeGeo, OAK_LAB_FLARE, SCATTER_V1.tree.sinkFrac * assets.treeHeightM);

/* OAK1-L7: the NEAR 3D leaves. One procedural lobed oak leaf per leaf CARD in the crown
 * shell (refs 6/7: 5-7 rounded lobes, a short stalk, a crease and a curl), stamped with
 * aPart 1.4 so the shader keeps it on the leaf path but stops treating it as a card. The
 * cross-fade is in the shader (uLeaf3d): inside fadeStart only real leaves, past fadeEnd
 * only cards, between them a dithered dissolve of both - so walking up to the tree never
 * pops. Built before the shadow-caster copies below, which index the cards by aPart and so
 * keep casting exactly as they did. */
const leaf3d = q.get('leaf3d') === '0'
  ? { leaves: 0, tris: 0, verts: 0, cards: 0, cardH: 0 } // ?leaf3d=0: the cost probe's baseline
  : appendOakLeaves(assets.treeGeo, blade);
const treeU = treeShared(SCATTER_V1.treeMarkAlbedo);
const bushU = {
  ...createVegGroundRig(),
  uSway: { value: new THREE.Vector2(0, 0) },
  uDryMix: { value: SCATTER_V1.bushDryMix }
};
// OAK1: the lab's crown row (config/oakLab.ts). The game's hero plant passes nothing
// and gets HERO_PLANT_CROWN, the identity, so nothing outside this page can move.
const [treeMat] = createHeroMaterials(assets, treeU, bushU, OAK_LAB_V1);
// E3: the lab's leaf stamps are single-face (blade.singleFace); the shader flips the
// normal with gl_FrontFacing, so a DoubleSide material shows both sides with half the build.
// The game keeps the material's default FrontSide and its byte-identical two-face leaves.
if (blade.singleFace) treeMat.side = THREE.DoubleSide;
/* OAK3-5f item 3: one LEAF_INSTANCED program, one template per tier. The uniforms are SHARED
 * with the bark program (clone deep-copies them, which would desync uLeaf3dBands/uLeaf3dTex).
 * The game never compiles this define: only the lab's tier meshes use leafMat. */
const leafMat = treeMat.clone();
// L7a: ?lodv=tiers keeps the retired tier/shell path; default = the ONE-set volume LOD.
const volumeMode = q.get('lodv') !== 'tiers';
leafMat.defines = { ...treeMat.defines, LEAF_INSTANCED: '', ...(volumeMode ? { LOD_VOLUME: '' } : {}) };
leafMat.uniforms = treeMat.uniforms;
leafMat.side = THREE.DoubleSide;
// L7a: crown mean + continuous-level uniforms for the contrast mix; the level is set per frame.
if (volumeMode) {
  // L7a: contrast target = the leaf ALBEDO mean in LINEAR light (Cook's aggregate colour), not the
  // post-tonemapped screenshot mean. The row's sRGB [0.40,0.56,0.22] -> linear ~[0.13,0.27,0.04].
  treeMat.uniforms.uLeafMean = { value: new THREE.Color(0.13, 0.27, 0.04) };
  treeMat.uniforms.uVolLambda = { value: 0 }; treeMat.uniforms.uVolBand = { value: new THREE.Vector2(0, 1) };
  treeMat.uniforms.uVolKept = { value: 1 };
  // USER 11-17 leaf shapes: pixel-rule bands (lobed end, rounded start/end) + forced shape (-1 auto).
  treeMat.uniforms.uShapeBands = { value: new THREE.Vector4(1e9, 1e9, 1e9, 1e9) };
  treeMat.uniforms.uShapeForce = { value: -1 };
}
// L3g: the far shell shares the leaf uniforms but has its OWN program + fade weight.
const shellMat = leafMat.clone(); shellMat.defines = { ...leafMat.defines, LOD_SHELL: 1 };
shellMat.uniforms = leafMat.uniforms; shellMat.uniforms.uShellW = { value: 1 };
shellMat.customProgramCacheKey = () => 'LOD_SHELL'; shellMat.side = THREE.FrontSide;
// constants that were per-vertex attributes in the merged path (saved 2 attribute slots)
{
  const h = assets.treeGeo.getAttribute('aHeight') as THREE.BufferAttribute | undefined;
  const bk = assets.treeGeo.getAttribute('aBark') as THREE.BufferAttribute | undefined;
  leafMat.uniforms.uLeafHeight = { value: h ? (h.array as Float32Array)[0]! : 12 };
  const ba = bk ? (bk.array as Float32Array) : [0.4, 0.35, 0.3];
  leafMat.uniforms.uLeafBark = { value: new THREE.Vector3(ba[0]!, ba[1]!, ba[2]!) };
}
/* OAK3-N4: season uniforms. Colours are MULTIPLIERS on the baked leaf albedo; (1,1,1) is a
 * no-op, so every shipped pixel is unchanged. Changing season is setting these three values. */
const phenoU = { value: new THREE.Vector4(pheno.leafFrac, pheno.sizeFrac, pheno.turnFrac, 0) };
/* OAK3-N14 LIVE uniforms: rank cull, template morph, birth reveal, relative scale. */
// N13c: the max build is very dense; d=1 keeps ~40 % of it, d=2 keeps ~80 %, so the slider
// actually changes cover instead of stacking leaves on the same rosettes.
const densityU = { value: Math.min(1, profile.leafDensity / (OAK_MAX_DENSITY * 2.3)) };
// 1 = the baked "normal" 0.66 widthRatio; skinny 0.5 and fat 0.8 are relative to it.
const widthU = { value: profile.leafVariant === 'skinny' ? 0.5 / 0.66 : profile.leafVariant === 'fat' ? 0.8 / 0.66 : 1 };
const scaleU = { value: liveMode ? profile.heightM / MAX_H : 1 }; // live size / built max
const birthU = { value: 1 }; // N14b: fill-year reveal threshold (1 = all born)
treeMat.uniforms.uDensity = densityU; treeMat.uniforms.uLeafWidth = widthU;
treeMat.uniforms.uTreeScale = scaleU; treeMat.uniforms.uBirth = birthU;
treeMat.uniforms.uLodMode = { value: 0 }; treeMat.uniforms.uLodWeights = { value: new THREE.Vector4(1, 0, 0, 0) }; treeMat.uniforms.uLodFade = { value: new THREE.Vector4(1, 0.6, 1, 1) };
treeMat.uniforms.uPheno = phenoU;
treeMat.uniforms.uPhenoGreen = { value: new THREE.Vector3(...pheno.green) };
treeMat.uniforms.uPhenoTurn = { value: new THREE.Vector3(...pheno.turned) };
/* OAK3-N2: the sun's depth material shares lib/leafInstance.glsl, so a leaf casts its shadow
 * from exactly the point it was drawn. */
const leafDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
leafDepth.onBeforeCompile = (s) => {
  s.uniforms.uPheno = phenoU; // the shadow follows the season (same uniform object)
  s.uniforms.uDensity = densityU; s.uniforms.uLeafWidth = widthU; // N14: shadow follows live sliders
  s.uniforms.uTreeScale = scaleU; s.uniforms.uBirth = birthU;
  s.uniforms.uCamXZ = treeU.uCamXZ; s.uniforms.uCuts = treeU.uCuts;
  const head = resolveGlsl(
    '#include "lib/leafInstance.glsl"\n#include "lib/cuts.glsl"\n#include "lib/vegPlace.glsl"\n' +
    'uniform vec2 uCamXZ;\nattribute vec2 aXZ;\nattribute vec3 aCuts;\nattribute vec3 aParams;\n'
  );
  s.vertexShader = head + '\n' + s.vertexShader.replace('#include <begin_vertex>',
    'vec3 lp = leafLocal(position); vec3 p, n; vegPlace(lp, vec3(0.0,1.0,0.0), aParams.x, p, n);' +
    'vec3 transformed = vec3(aXZ.x, cutsBlend(aCuts, aXZ, uCamXZ), aXZ.y) + p;');
};
/* OAK1-L5: MOSS (refs 3/10/11). The crust is baked ONCE here into a texture - the shader
 * fetches it and mixes, it computes no noise (F3: 5.5 ms for that). `uMoss` is
 * (amount, up-power, y-from, y-to); the shipped bag writes zeroes and heroMoss() then
 * returns the bark untouched, so `?hero=1`, the grove and the golden cannot move. */
const moss = bakeMossMask(OAK_LAB_MOSS.bake);
const mossTex = new THREE.DataTexture(moss, OAK_LAB_MOSS.bake.size, OAK_LAB_MOSS.bake.size);
mossTex.wrapS = mossTex.wrapT = THREE.RepeatWrapping;
mossTex.magFilter = THREE.LinearFilter;
mossTex.minFilter = THREE.LinearMipmapLinearFilter;
mossTex.generateMipmaps = true;
mossTex.needsUpdate = true;
treeMat.uniforms.uMoss!.value.set(
  OAK_LAB_MOSS.amount, OAK_LAB_MOSS.upPower, OAK_LAB_MOSS.yStart, OAK_LAB_MOSS.yEnd
);
treeMat.uniforms.uMossColor!.value
  .setRGB(OAK_LAB_MOSS.color[0], OAK_LAB_MOSS.color[1], OAK_LAB_MOSS.color[2], THREE.SRGBColorSpace);
treeMat.uniforms.uMossMask!.value = mossTex;
/* OAK1-L7: the near-leaf cross-fade band and the leaf albedo (sRGB row -> linear, because
 * the shader works in linear light). The game's bag writes zeroes, which is off. */
// OAK3-5b: the enable is set below, after ?sc=mesh has placed its own leaves.
// The leaf's veins/margin, baked once at load (never noise in the shader).
treeMat.uniforms.uLeaf3dTex!.value = bakeOakLeafTexture(OAK_LAB_LEAF_TEX);
treeMat.uniforms.uLeaf3dColor!.value.setRGB(
  blade.color[0], blade.color[1], blade.color[2], THREE.SRGBColorSpace
);
/* The bark uv tile, on this page's own material: the SHIPPED 1.6 for the scan bark (the
 * ez-tree JPEGs were cut for it), and the baked row's own tile only when ?bark=baked. */
// OAK1-L9b: the flare doubled the ground-line circumference, so the scanned bark's fixed uv
// wrap now draws its vertical furrows twice as wide at the base - wrapBarkUv puts them back.
const barkUvMoved = wrapBarkUv(assets.treeGeo, 0, OAK_LAB_BARK_UV);
treeMat.uniforms.uHero!.value.x = bakeInfo ? OAK_BAKED_BARK.tile : HERO_V1.bark.tile;
const H = assets.treeHeightM;
const sink = SCATTER_V1.tree.sinkFrac * H;
const data = new Float32Array(I.STRIDE);
writeProp(data, 0, 0, 0, new Float32Array([0, 0, 0]), sink, 0, 1);
/* born long before the lab's frozen clock (uTime 0): the reveal ramp (lib/vegReveal.glsl)
 * would otherwise hold the tree at 0 % forever */
data[I.BIRTH] = -1e6;
const treeGeo = instanceGeo(assets.treeGeo, ['aPart', 'aHeight', 'aBark', 'aDepth', 'aRank', 'aLeafC'], data, 'lab_tree');
/* OAK1-L10a: no sprite leaf is drawn, and only the ACTIVE leaf LOD tier - picked on the CPU by
 * camera distance (render/veg/oakLeafLod.ts), because clipping a hidden tier in the VERTEX shader
 * still costs its vertices. In a fade band both tiers go up and the shader cross-fades them. */
const lodIdx = new Map<string, THREE.BufferAttribute>(); let lodKey = '';
/** Camera focus for the LOD distance: the trunk axis for whole-tree views, the leaf point
 * for `leaf` (OAK3-5c: 45 cm from a twig is still metres from the crown centre). */
function lodFocus(): [number, number, number] {
  return current === 'leaf' ? leaf : [0, Number(sc.sotm?.heightM ?? H) * 0.55, 0];
}
function applyLod(cam: THREE.Vector3, weights?: readonly number[]): void {
  if (scLeafLod) { scLeafLod.apply(cam, lodFocus(), current === 'leaf', weights); return; }
  if (leaf3d.leaves === 0 || q.get('leaves') === '0') return; // ?leaf3d=0 keeps the control tree
  const f = lodFocus();
  const tiers = pickTiers(Math.hypot(cam.x - f[0], cam.y - f[1], cam.z - f[2]), blade);
  const key = tiers.join('+'); if (key === lodKey) return; lodKey = key;
  let idx = lodIdx.get(key);
  // From the SOURCE geometry: on the instanced copy aRank is one value per TREE, so reading it per
  // vertex gave undefined and silently dropped every leaf triangle (a bare crown). Vertex numbers
  // match between the two, which is why partIndex on the source already feeds setIndex.
  if (!idx) { idx = tierIndex(assets.treeGeo, tiers); lodIdx.set(key, idx); }
  treeGeo.setIndex(idx);
  const b = tierBands(tiers, blade); treeMat.uniforms.uLeaf3dBands!.value.set(b[0], b[1], b[2], b[3]);
}
/* OAK3-LOD L1: the decider. ?lod=0..3 pins a level; auto uses the pixel-rule bands and a 2 s
 * fade. LOD2/3 geometry arrives later; until then the weights are reported, not drawn. */
const lodProbe = createLodProbe(q, lodBands(OAK_PIXEL_RULE, 35, Number(q.get('h')) || 900),
  OAK_PIXEL_RULE, lodFocus);
const barkIndex = new THREE.BufferAttribute(new Uint32Array(partIndex(assets.treeGeo, 0)), 1);
if (q.get('leaves') === '0') treeGeo.setIndex(barkIndex);
const sc = await stageOakSC(scene, q, sink, treeMat, treeGeo, renderer, treeRow); // OAK2-SC1/SC2; N4 profile row
const stageReadyMs = performance.now() - BOOT_T0; // E3: grow + leaf stamp + bark/tube build
// Sway parity with the game (LAB V2 found it): leaves bend for THIS tree's height (the wood's aHeight),
// not the hidden ez-tree's - the lab's frozen clock hid a ~3x leaf over-bend.
{ const wh = sc.mesh?.geometry.getAttribute('aHeight') as THREE.BufferAttribute | undefined;
  if (wh) leafMat.uniforms.uLeafHeight!.value = (wh.array as Float32Array)[0]!; }
const scLeafLod = sc.mesh && sc.leafGeo && sc.leaf
  ? sotmLeafLod({ q, scene, mat: leafMat, src: sc.leafGeo, treeGeo, items: sc.leaf.items, sinkY: sink,
    normalBend: sc.leaf.normalBend, depth: leafDepth, blade, sizeScale: () => scaleU.value,
    camera, screenH: () => renderer.domElement.height })
  : null;
// OAK3-N13 H2: a dark shell per clump fills the core's sky holes; ?backfill=0 disables.
const canopy = sc.leaf && q.get('backfill') === '1' ? createCanopyVolume(scene, sc.leaf.items, blade.color, sink) : null;
canopy?.setSeason(pheno);
const shells = sc.leaf ? createLodShells(scene, sc.leaf.items, shellMat, treeGeo, sink, scaleU.value) : null; // L3g
if (shells) shellMat.uniforms.uShellCentre = { value: shells.centre };
// OAK3-5f: the SC bark mesh no longer carries leaves (they are their own instanced draws).
if (sc.mesh && sc.barkIndex) sc.mesh.geometry.setIndex(sc.barkIndex);
/* L2c: one bark draw, radius-sorted prefix. Thresholds come from the pixel rule (0.5 px). */
function applyWoodLevel(d: number): void {
  const wi = sc.woodIndices; if (!wi?.length || !sc.mesh) return;
  const idx = wi[Math.min(d > 150 ? 2 : d > 60 ? 1 : 0, wi.length - 1)]!;
  if (sc.mesh.geometry.getIndex() !== idx) sc.mesh.geometry.setIndex(idx);
}
/* OAK3-5b: the SOTM leaves are real geometry in the SC mesh, not hidden ez-tree cards. */
treeMat.uniforms.uLeaf3d!.value.set(
  leaf3d.leaves > 0 || (sc.leaf?.leaves ?? 0) > 0 ? 1 : 0, blade.fadeStart, blade.fadeEnd, blade.backGain
);
const tree = new THREE.Mesh(treeGeo, treeMat);
tree.frustumCulled = false;
scene.add(tree);
if (sc.stats || sc.hideTree) tree.visible = false; // OAK2-SC1: the gate looks at the skeleton on its own (OAK3-1c: so does the sapling view)

/* Shadow casters: colour-less copies - bark solid, leaves still alpha-tested on the card silhouette
 * (L10a's known deviation: the SHADOW is still the picture of a leaf). */
const hidden = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
function caster(index: number[], depth: THREE.Material): THREE.Mesh {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', assets.treeGeo.getAttribute('position'));
  g.setAttribute('uv', assets.treeGeo.getAttribute('uv'));
  g.setIndex(index);
  const m = new THREE.Mesh(g, hidden);
  m.position.y = -sink; m.castShadow = true; m.customDepthMaterial = depth;
  scene.add(m); return m;
}
const barkCaster = caster(partIndex(assets.treeGeo, 0), new THREE.MeshDepthMaterial());
const leafCaster = caster(
  partIndex(assets.treeGeo, 1), new THREE.MeshDepthMaterial({ map: assets.treeLeaf, alphaTest: 0.5 }));
leafCaster.visible = barkCaster.visible = sc.stats || sc.hideTree ? false : q.get('leaves') !== '0'; // SC1b: no ez-tree shadow over the skeleton

/* SC2b-fix: with ?sc=mesh the ez-tree is hidden, so the cameras read the SC tree, not its ghost. */
// OAK3-N10: in a sparse winter canopy the close-up must frame a leaf that is actually kept,
// not the outermost bud (whose leaves have all fallen).
const focusItems = pheno.leafFrac < 0.99
  ? sc.leaf?.items.filter((i) => i.rank < pheno.leafFrac) : sc.leaf?.items;
const leaf = focusItems?.length ? sotmLeafFocus(focusItems)
  : sc.pose ? sc.pose.leaf : leafPoint(assets.treeGeo, H);
leaf[1] -= sink;
const trunkR = sc.pose ? sc.pose.trunkR : trunkRadius(assets.treeGeo, 1.4 + sink);

function light(hours: number): number {
  updateLightState(hours / 24, LIGHT_V1, SKY_V1, 0); renderer.toneMappingExposure = U.uExposure.value;
  const k = U.uKeyDir.value;
  sun.color.copy(U.uKeyColor.value);
  sun.position.set(k.x * 60, k.y * 60, k.z * 60);
  hemi.color.copy(U.uSkyColor.value);
  hemi.groundColor.copy(U.uGroundColor.value);
  const s = sun.shadow.camera;
  s.left = s.bottom = -H * 1.2; s.right = s.top = H * 1.2;
  s.near = 1; s.far = 160; s.updateProjectionMatrix();
  return (Math.atan2(k.z, k.x) * 180) / Math.PI;
}

/* OAK1-L7: price the leaves with the game's own GPU timer; setView restarts the window. */
const gpu = new GpuTimer(renderer);
gpu.setFilter((n) => n === 'lab');
let gpuSum = 0, gpuFrames = 0;

let current = '';
/* OAK3-N14b: frame the tree at its live scale; setView and the eased refit share this. */
function poseForScale(scale: number): { pos: [number, number, number]; look: [number, number, number]; fovDeg: number } {
  const view = TREE_LAB_VIEWS[current] ?? TREE_LAB_VIEWS.full!;
  const sunAz = light(q.has('t') ? Number(q.get('t')) : view.hours);
  const grownH = Number(sc.stats?.topY ?? sc.sotm?.heightM ?? H) * scale;
  return treeLabPose(view, grownH, trunkR * scale, [leaf[0] * scale, leaf[1] * scale, leaf[2] * scale], sunAz,
    sc.pose ? [sc.pose.cx * scale, sc.pose.cz * scale] : undefined,
    Number(sc.stats?.crownWidthM ?? grownH * 0.8) * scale, camera.aspect);
}

function setView(name: string): void {
  const view = TREE_LAB_VIEWS[name]; if (!view) throw new Error(`no tree lab view ${name}`);
  current = name;
  gpuSum = 0; gpuFrames = 0; // OAK1-L7: the next window belongs to this view alone
  const pose = poseForScale(scaleU.value);
  camera.fov = pose.fovDeg; camera.position.set(...pose.pos);
  controls.target.set(...pose.look); controls.update(); camera.updateProjectionMatrix();
  applyLod(camera.position); // OAK1-L10a: this view's leaf LOD tier
  (document.getElementById('info') as HTMLElement).textContent = q.has('w') ? '' : `tree lab | ${name}: ${view.note} | keys 1-${Object.keys(TREE_LAB_VIEWS).length} | drag orbit, wheel zoom`;
}

function fit(): void {
  const w = Number(q.get('w')) || window.innerWidth, h = Number(q.get('h')) || window.innerHeight;
  renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); }
window.addEventListener('resize', fit);
const sizeLive = createSizeLive(birthU, camera, controls, (h) => poseForScale(h / MAX_H));
if (liveMode) { birthU.value = (treeRow.years + oakFillYears(profile.heightM)) / (treeRow.years + oakFillYears(MAX_H));
  scLeafLod?.setBirth(birthU.value); }
scLeafLod?.setDensity(densityU.value); // L2f: compact to the live density once at startup
window.addEventListener('keydown', (e) => {
  const name = Object.keys(TREE_LAB_VIEWS)[Number(e.key) - 1];
  if (name) setView(name);
});

fit();
setView(q.get('view') ?? 'full');

/* OAK3-N12: scale human + pole, and the panel built from the live profile. */
const trunkXY: [number, number] = sc.pose ? [sc.pose.cx, sc.pose.cz] : [0, 0];
// eslint-disable-next-line prefer-const -- the human hook closes over it before mount
let figure: ReturnType<typeof mountLabUi>;
const uiHooks = {
  views: Object.keys(TREE_LAB_VIEWS),
  season: (doy: number) => { const s = phenologyAt(sp.phenology, doy);
    phenoU.value.set(s.leafFrac, s.sizeFrac, s.turnFrac, 0); canopy?.setSeason(s);
    treeMat.uniforms.uPhenoGreen!.value.set(...s.green); treeMat.uniforms.uPhenoTurn!.value.set(...s.turned); shells?.setSeason(); },
  density: (d: number) => { densityU.value = Math.min(1, d / (OAK_MAX_DENSITY * 2.3)); scLeafLod?.setDensity(densityU.value); }, // L2f
  width: (w: number) => { widthU.value = w; },
  size: (h: number) => { scaleU.value = liveMode ? h / MAX_H : h / profile.heightM; const b = liveMode ? (treeRow.years + oakFillYears(h)) / (treeRow.years + oakFillYears(MAX_H)) : 1;
    scLeafLod?.setBirth(b); sizeLive.setSize(h, b); },
  view: (name: string) => setView(name),
  human: (on: boolean) => figure.setVisible(on),
  // L7a item F: the LOD dropdown now FORCES the continuous level; auto hands it back to distance.
  lod: (v: string) => { lodProbe.setOverride(v); scLeafLod?.setLambda(v >= '0' && v <= '3' ? Number(v) / 3 : null); }, lambda: (f: number | null) => scLeafLod?.setLambda(f),
  rebuild: (_key: string, _value: string | number | boolean) => { location.reload(); }, // structural
};
figure = mountLabUi({ scene, topM: Number(sc.stats?.topY ?? H), overlay: document.getElementById('scale-overlay')!, profile, human: q.get('human') !== '0', hooks: uiHooks });
// L3: ?tree=0 hides every tree part for the fixed-cost frame probe.
let treeOn = q.get('tree') !== '0';
function showTree(on: boolean): void {
  treeOn = on;
  tree.visible = on && !(sc.stats || sc.hideTree); if (sc.mesh) sc.mesh.visible = on; scLeafLod?.setAllVisible(on); figure.setVisible(on && q.get('human') !== '0');
}
if (!treeOn) showTree(false);
let firstFrameMs = 0, lastFrameT = performance.now();
const lod3 = createLod3(shells, scLeafLod); lod3.setOnWeight((m) => { shellMat.uniforms.uShellW!.value = m * m * (3 - 2 * m); });
const copyCount = Math.max(1, Number(q.get('count')) || 1);
const copies = makeCopies(scene, [...(sc.mesh ? [sc.mesh] : []), ...(scLeafLod?.meshes() ?? []), ...(shells ? [shells.object()] : [])], copyCount);
let fb = { lod0: 1, lod1: 1, lod2: 1 }; // L5 budget
const fbStep = (): void => { fb = forestScale(fb, { lod0: Math.min(copyCount, 5), lod1: Math.min(copyCount, 30), lod2: Math.min(copyCount, 150) }); };

/* ?clock=manual + step(dt) renders one exact frame - the no-pop probe. */
const manualClock = q.get('clock') === 'manual'; function frame(dtOverride?: number): void {
  const nowMs = performance.now(); if (!firstFrameMs) firstFrameMs = nowMs - BOOT_T0; const dt = dtOverride ?? (nowMs - lastFrameT) / 1000; sizeLive.update(dt); lastFrameT = nowMs; treeU.uCamXZ.value.set(camera.position.x, camera.position.z); lodProbe.update(camera.position, dtOverride); const li = lodProbe.info(), w = li.weights;
  const tierW = [w[0] ?? 0, (w[1] ?? 0) + (w[2] ?? 0) + (w[3] ?? 0), 0, 0], mode = current !== 'leaf' && li.override !== 'auto' && li.override !== 'off' ? 1 : 0; treeMat.uniforms.uLodMode!.value = volumeMode ? 0 : mode;
 (treeMat.uniforms.uLodWeights!.value as THREE.Vector4).set(tierW[0]!, tierW[1]!, 0, 0); const st = li.state; (treeMat.uniforms.uLodFade!.value as THREE.Vector4).set(st.t, 0.06, st.from === 0 ? 0 : 1, st.to === 0 ? 0 : 1);
  scLeafLod?.setDt(dt); const cf = lodFocus(), cd = Math.hypot(camera.position.x - cf[0], camera.position.y - cf[1], camera.position.z - cf[2]); applyWoodLevel(cd); scLeafLod?.setCasterStride(cd > 60 ? 4 : 1); fbStep();
  const wantShell = volumeMode ? false : (li.override === '3' || cd > 370 || li.level >= 3);
  lod3.update(wantShell, dt); if (volumeMode || !lod3.chunksHidden) applyLod(camera.position, volumeMode ? undefined : mode ? tierW : undefined); if (!treeOn) showTree(false);
  figure.update(camera, trunkXY); syncTreeLook(treeU); gpu.begin('lab'); renderer.render(scene, camera); gpu.end(); gpu.frame(); const landed = gpu.collect(); if (landed.lab) { gpuSum += landed.lab; gpuFrames++; } if (!treeOn) for (const c of copies) c.visible = false; } renderer.setAnimationLoop(() => { if (!manualClock) frame(); });
publishLabApi({
  setView, views: Object.keys(TREE_LAB_VIEWS), setDensity: uiHooks.density, setWidth: uiHooks.width, setDay: uiHooks.season, setSize: uiHooks.size, setAge: (v: number) => uiHooks.rebuild('age', v), setSeed: (v: number) => uiHooks.rebuild('seed', v),
  setBackfill: (on: boolean) => canopy?.setVisible(on), setLod: (v: string) => lodProbe.setOverride(v), setOverride: (v: string) => lodProbe.setOverride(v), step: (dt: number) => frame(dt), lodVisible: () => scLeafLod?.visible() ?? [], setTreeVisible: showTree, setCamera: (x: number, y: number, z: number, tx?: number, ty?: number, tz?: number) => { camera.position.set(x, y, z); controls.target.set(tx ?? 0, ty ?? 6, tz ?? 0); controls.update(); }, setFov: (deg: number) => { camera.fov = deg; camera.updateProjectionMatrix(); },
  setLambda: (frac: number | null) => scLeafLod?.setLambda?.(frac), setLook: (x: number, y: number, z: number) => { controls.target.set(x, y, z); controls.update(); }, hideUi: () => { for (const g of document.querySelectorAll('.lil-gui')) (g as HTMLElement).style.display = 'none'; },
  crownBox: () => crownBoxOf(sc.leaf?.items ?? [], scaleU.value, sink), info: () => labInfo({
    current, H, trunkR, leaf, tris: assets.tris, sink, bakeInfo, flare, leaf3d, barkUvMoved, lodKey, scLeafLod, sc, lodProbe, profileH: profile.heightM, rowH: treeRow.envelope.heightM,
    rowInternode: treeRow.internodeM[0] ?? 0, seasonDoy: profile.doy, density: +(densityU.value * OAK_MAX_DENSITY * 2.3).toFixed(2), width: +widthU.value.toFixed(3), sizeScale: +scaleU.value.toFixed(3), birth: +birthU.value.toFixed(3), backfill: canopy && { shells: canopy.shells, tris: canopy.tris },
    keptLeaves: sc.leaf?.items.filter((i) => (i.densityRank ?? 0) < densityU.value && (i.birth ?? 1) <= birthU.value).length ?? 0, visibleLeaves: sc.leaf?.items.filter((i) => pheno.leafFrac >= 0.99 || i.rank < pheno.leafFrac).length ?? 0, treeGeoIndexCount: treeGeo.index?.count ?? 0, stageReadyMs, firstFrameMs, rankMin: Math.min(...Array.from((assets.treeGeo.getAttribute('aRank') as THREE.BufferAttribute).array.subarray(-3000))), shellW: shellMat.uniforms.uShellW!.value, shellMinY: shells?.minY, forestBudget: fb, volume: volumeMode ? { level: scLeafLod?.level() ?? null, lambda: treeMat.uniforms.uVolLambda!.value, kept: treeMat.uniforms.uVolKept!.value, growth: scLeafLod?.volGrowth?.(), floor: scLeafLod?.volFloor?.(), count: (scLeafLod?.meshes().find((m) => m.name === 'L7_VOLUME')?.geometry as THREE.InstancedBufferGeometry | undefined)?.instanceCount ?? 0 } : null,
    heapMB: Math.round(((performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0) / 1048576), shellVisible: shells?.isVisible() ?? { visible: false, instances: 0 } }), gpuStats: () => ({ view: current, gpuMs: gpuFrames ? gpuSum / gpuFrames : 0, gpuFrames, tris: renderer.info.render.triangles, calls: renderer.info.render.calls, leaf3dLeaves: leaf3d.leaves, leaf3dTris: leaf3d.tris, leaf3dVerts: leaf3d.verts, leaf3dCards: leaf3d.cards, leaf3dCardH: leaf3d.cardH, barkUv: barkUvMoved, macroTris: scLeafLod?.macroTris() ?? 0, shadowFrustum: sun.shadow.camera.right }), gpuReset: () => { gpuSum = 0; gpuFrames = 0; }, partTris: () => ({ ...(scLeafLod?.tris() ?? { leaf: 0, caster: 0, meshes: 0 }), wood: (sc.mesh?.geometry.getIndex()?.count ?? 0) / 3, shell: shells?.tris ?? 0 }), setLeaves: (on: boolean) => { if (scLeafLod) scLeafLod.set(on, camera.position, lodFocus()); else if (on) { lodKey = ''; applyLod(camera.position); } else { treeGeo.setIndex(barkIndex); } leafCaster.visible = on; }, programs: () => labPrograms(renderer) });
