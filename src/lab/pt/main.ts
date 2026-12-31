/* main.ts - the ProcThreeTree lab page (ptlab.html, ?lab=pt): PT.2 materials gate.
 * Purpose: one TreeGen English Oak grown by the pt worker at STRAND's medium height,
 * shown at full detail + the planTreeLODs 'full' L1/L2 decimations beside our REAL
 * in-game medium oak (the sotmOakSystem path: stageOakSC geometry + makeOwnedStandMaterials
 * TSL pair + sotmLeafLod leaves, as the live stand draws its L0 hero slot), under the
 * PT.2 materials: bark/leaf normal+ORM maps, vertex tint, leaf alphaTest 0.43 with
 * underside brightening + transmitted-light translucency, and their wind.js sway/flutter
 * as a TSL positionNode. Shadows: PT wood only (leaf depth twins are PT.4); ours casts
 * none here. Live stand shadows/sea passes are PT.4/PT.3 respectively.
 * Inputs: ?seed=<worldSeed> (default 7), ?ptSeed=<recipe seed override> (editor pair
 * shots), ?ptHeight=<m> (default our medium 12 m), ?wind=<strength> (default 0.5),
 *   ?single (L0 only, editor-style framing), ?w=&h= fixed size.
 * Outputs: window.__STRAND { info, setPose } for tools/fastshot.mjs --page ptlab.html,
 *   tri counts + worker build times in #info and as `[pt]` console lines (--grep).
 * Invariants: lab-only page; nothing here is imported by the game. Left to right:
 *   PT L0 (full), PT L1, PT L2 (plan factors), ours (real SC medium). Camera fixed. */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { WebGPURenderer } from 'three/webgpu';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import { OAK_SIZES, growTree, profileFromQuery, speciesRow, OAK_MAX_DENSITY } from '../../config/trees/profile';
import { phenologyAt } from '../../config/trees/phenology';
import { HERO_V1 } from '../../config/hero';
import { OAK_LAB_LEAF_TEX, OAK_LAB_SHAPE, OAK_LAB_V1 } from '../../config/oakLab';
import { SCATTER_V1 } from '../../config/scatter';
import { LIGHT_V1 } from '../../config/lighting';
import { SKY_V1 } from '../../config/sky';
import { updateLightState } from '../../render/light';
import { U } from '../../render/shared/uniforms';
import { loadHeroAssets } from '../../render/scatter/heroAssets';
import { createHeroMaterials, instanceGeo, writeProp, I } from '../../render/scatter/heroSystem';
import { makeOwnedStandMaterials } from '../../render/shared/forestLod';
import { poseStubUniforms } from '../../render/shared/windPoseStub';
import { treeShared, syncTreeLook } from '../../render/scatter/treeMaterial';
import { createVegGroundRig } from '../../render/scatter/vegGroundRig';
import { applyTreeHeightBarkDensity } from '../../render/scatter/treeBarkUniforms';
import { rewindWood } from '../../render/scatter/rewindWood';
import { bakeOakLeafTexture } from '../../render/veg/oakLeafTexture';
import { stageOakSC } from '../tree/scLines';
import { sotmLeafLod } from '../tree/sotmLeaves';
import { PT_SPECIES_PRESETS } from '../../catalog/trees';
import { ptRecipe } from '../../veg/pt/ptRecipe';
import { buildPtAssets } from '../../veg/pt/ptBuild';
import { ptMaterials } from '../../veg/pt/ptMaterials';
import { fitLabCanvas, installLabShotContract } from '../labPage';

const q = new URLSearchParams(location.search);
const worldSeed = Number(q.get('seed')) || 7;
const heightM = Number(q.get('ptHeight')) || OAK_SIZES.medium; // editor pair shots: 10 m
const single = q.has('single');
const windStrength = Number(q.get('wind')) || 0.5;

const renderer = new WebGPURenderer({ antialias: true });
await renderer.init();
renderer.setPixelRatio(q.has('w') ? 1 : Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);

// loadHeroAssets/stageOakSC read only renderer.capabilities.getMaxAnisotropy +
// domElement.height; the WebGPU renderer has no .capabilities, so shim both.
const rendererShim = {
  capabilities: { getMaxAnisotropy: () => 8 }, domElement: renderer.domElement
} as unknown as THREE.WebGLRenderer;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x8db8e4); // flat gate sky (treelab has the gradient version)
const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 600);
const controls = new OrbitControls(camera, renderer.domElement);
if (single) {
  camera.position.set(-39, heightM * 0.55, heightM * 2.3);
  controls.target.set(-39, heightM * 0.42, 0);
} else {
  camera.position.set(-19.5, 9, 44);
  controls.target.set(-19.5, 6.2, 0);
}
controls.update();

const sun = new THREE.DirectionalLight(0xffffff, 3);
sun.position.set(30, 42, 22);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = sun.shadow.camera.bottom = -34;
sun.shadow.camera.right = sun.shadow.camera.top = 34;
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 140;
sun.shadow.bias = -0.0005;
scene.add(sun, sun.target);
scene.add(new THREE.HemisphereLight(0xe6e0d0, 0x4a4636, 0.7)); // neutral-warm (PT.2 review: blue hemi tinted grey bark texels teal)

const ground = new THREE.Mesh(
  new THREE.CircleGeometry(140, 64),
  new MeshStandardNodeMaterial({ color: 0x33491f, roughness: 1 }));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

/* --- the TreeGen oak: worker build (plan factors), PT.2 TSL materials --- */
const baseRecipe = ptRecipe(worldSeed, 0, PT_SPECIES_PRESETS.englishOak, heightM);
const ptSeedOv = Number(q.get('ptSeed'));
const recipe = Number.isFinite(ptSeedOv) && q.has('ptSeed') ? { ...baseRecipe, seed: ptSeedOv } : baseRecipe;
const built = await buildPtAssets(recipe);
const mats = ptMaterials(built.maps, heightM);
mats.setSun(sun.position.clone().normalize(), sun.color, sun.intensity);
const xs = [-39, -26, -13]; // ours holds the origin slot
built.lods.forEach((lod, i) => {
  const g = new THREE.Group();
  const wood = new THREE.Mesh(lod.wood, mats.bark);
  wood.castShadow = true; wood.receiveShadow = true;
  const leaf = new THREE.Mesh(lod.leaf, mats.leaf);
  leaf.receiveShadow = true; // leaf card shadows wait for PT.4 (alpha depth twins)
  g.add(wood, leaf);
  g.position.x = xs[i]!;
  if (single && i > 0) g.visible = false;
  scene.add(g);
});

/* --- our REAL medium oak: the live sotmOakSystem path, mirrored (see header) --- */
U.uTime.value = 0; // frozen clock for the hero pair (treelab-style); PT wind runs below
updateLightState(10.5 / 24, LIGHT_V1, SKY_V1, 0);
renderer.toneMappingExposure = U.uExposure.value;
const profile = profileFromQuery(q);
const sp = speciesRow(profile);
const pheno = phenologyAt(sp.phenology, profile.doy);
const blade = sp.blade;
const treeU = treeShared(SCATTER_V1.treeMarkAlbedo);
const bushU = { ...createVegGroundRig(), uSway: { value: new THREE.Vector2(0, 0) }, uDryMix: { value: SCATTER_V1.bushDryMix } };
let oursLod: ReturnType<typeof sotmLeafLod> | null = null;
let oursLine = 'ours stage SKIPPED (?single)';
if (!single) {
  try {
    const assets = await loadHeroAssets(rendererShim, OAK_LAB_SHAPE);
    const [baseTreeMat] = createHeroMaterials(assets, treeU, bushU, OAK_LAB_V1);
    if (blade.singleFace) baseTreeMat.side = THREE.DoubleSide;
    const leafMatG = baseTreeMat.clone();
    leafMatG.defines = { ...baseTreeMat.defines, LEAF_INSTANCED: '', LOD_VOLUME: '' };
    leafMatG.uniforms = baseTreeMat.uniforms;
    leafMatG.side = THREE.DoubleSide;
    const u = baseTreeMat.uniforms;
    Object.assign(u, poseStubUniforms());
    u.uLeafMean = { value: new THREE.Color(0.13, 0.27, 0.04) };
    u.uVolLambda = { value: 0 }; u.uVolBand = { value: new THREE.Vector2(0, 1) }; u.uVolKept = { value: 1 };
    u.uShapeBands = { value: new THREE.Vector4(1e9, 1e9, 1e9, 1e9) }; u.uShapeForce = { value: -1 };
    const density = applyTreeHeightBarkDensity(assets.treeGeo, u, profile.leafDensity, OAK_MAX_DENSITY);
    u.uLeafWidth = { value: 1 }; u.uTreeScale = { value: 1 }; u.uBirth = { value: 1 };
    u.uLodMode = { value: 0 }; u.uLodWeights = { value: new THREE.Vector4(1, 0, 0, 0) };
    u.uLodFade = { value: new THREE.Vector4(1, 0.6, 1, 1) }; u.uLodDissolve = { value: 0 };
    u.uPheno = { value: new THREE.Vector4(pheno.leafFrac, pheno.sizeFrac, pheno.turnFrac, 0) };
    u.uPhenoGreen = { value: new THREE.Vector3(...pheno.green) };
    u.uPhenoTurn = { value: new THREE.Vector3(...pheno.turned) };
    u.uLeaf3dTex!.value = bakeOakLeafTexture(OAK_LAB_LEAF_TEX);
    (u.uLeaf3dColor!.value as THREE.Color).setRGB(blade.color[0], blade.color[1], blade.color[2], THREE.SRGBColorSpace);
    (u.uHero!.value as THREE.Vector4).x = HERO_V1.bark.tile;
    const mats2 = makeOwnedStandMaterials(baseTreeMat, leafMatG, profile.heightM / OAK_SIZES.veryBig, density, true, []);
    const sink = SCATTER_V1.tree.sinkFrac * assets.treeHeightM;
    const data = new Float32Array(I.STRIDE);
    writeProp(data, 0, 0, 0, new Float32Array([0, 0, 0]), sink, 0, 1);
    data[I.BIRTH] = -1e6; // frozen clock: born long before t=0 or the reveal ramp scales it to 0 (treelab)
    const treeGeo = instanceGeo(assets.treeGeo, ['aPart', 'aHeight', 'aBark', 'aDepth', 'aRank', 'aLeafC'], data, 'pt_sotm_tree');
    const q2 = new URLSearchParams(`sc=mesh&gen=sotm&seed=${profile.seed}&density=1`);
    const sc = await stageOakSC(scene, q2, sink, mats2.treeMat, treeGeo, rendererShim, growTree(profile));
    if (!sc.mesh || !sc.leafGeo || !sc.leaf) throw new Error('stageOakSC built no SOTM mesh');
    sc.mesh.frustumCulled = false;
    if (sc.barkIndex) sc.mesh.geometry.setIndex(sc.barkIndex);
    rewindWood([sc.barkIndex, ...(sc.woodIndices ?? [])]);
    u.uLeaf3d!.value.set(1, blade.fadeStart, blade.fadeEnd, blade.backGain);
    const woodH = sc.mesh.geometry.getAttribute('aHeight') as THREE.BufferAttribute | undefined;
    if (woodH) u.uLeafHeight!.value = (woodH.array as Float32Array)[0]!;
    oursLod = sotmLeafLod({ q: q2, scene, mat: mats2.leafMat, src: sc.leafGeo, treeGeo, items: sc.leaf.items,
      sinkY: sink, normalBend: sc.leaf.normalBend, depth: new THREE.MeshDepthMaterial(), blade,
      sizeScale: () => 1, camera, screenH: () => renderer.domElement.height });
    oursLod.setDensity(1); oursLod.setBirth(1);
    const woodTris = (sc.mesh.geometry.getIndex()?.count ?? 0) / 3;
    oursLine = `ours sotm-medium woodTris=${woodTris} leaves=${sc.leaf.items.length} heightM=${profile.heightM}`;
    console.info(`[pt] ${oursLine}`);
  } catch (e) {
    oursLine = `ours stage FAILED: ${String(e).slice(0, 160)}`;
    console.info(`[pt] ${oursLine}`);
  }
}

/* --- report: #info line + [pt] console lines for the shot --grep --- */
const lodLine = (name: string, lod: (typeof built.lods)[number]): string => {
  const s = `[pt] ${name} wood=${lod.woodTris} leaf=${lod.leafTris} total=${lod.woodTris + lod.leafTris}`;
  console.info(s);
  return s;
};
console.info(`[pt] recipe species=${recipe.species} seed=${recipe.seed} heightM=${recipe.heightM} detail=${recipe.detail}`);
console.info(`[pt] plan factors L1=${built.factors[0]} L2=${built.factors[1]}`);
const lines = built.lods.map((lod, i) => lodLine(i === 0 ? 'L0 full' : `L${i} factor=${built.factors[i - 1]}`, lod));
console.info(`[pt] build worker ms grow=${built.ms.grow.toFixed(0)} lods=${built.ms.lods.toFixed(0)} maps=${built.ms.maps.toFixed(0)}`);
const info = document.getElementById('info')!;
info.textContent = `PT.2 ProcThreeTree ${recipe.species} ${heightM} m, seed ${recipe.seed} | ${lines.join(' | ')}`
  + ` | build grow ${built.ms.grow.toFixed(0)} ms, lods ${built.ms.lods.toFixed(0)} ms, maps ${built.ms.maps.toFixed(0)} ms`
  + ` | left->right: PT L0, PT L1, PT L2, ${oursLine}`;

/* --- framing + the fastshot contract (set only once frames exist) --- */
fitLabCanvas(renderer, camera, q);
const t0 = performance.now();
let frame = 0;
renderer.setAnimationLoop(() => {
  controls.update();
  treeU.uCamXZ.value.set(camera.position.x, camera.position.z);
  syncTreeLook(treeU);
  mats.wind.update((performance.now() - t0) / 1000, windStrength);
  if (oursLod) { oursLod.setDt(0); oursLod.apply(camera.position, [0, profile.heightM * 0.55, 0]); }
  renderer.render(scene, camera);
  if (frame === 0) console.info(`[pt] frame1 tris=${renderer.info.render.triangles} calls=${renderer.info.render.calls}`);
  frame++;
});
installLabShotContract(camera, () => frame, renderer, () => renderer.render(scene, camera));
