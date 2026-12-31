/* main.ts - the flower lab page (flowerlab.html): fast iteration on ONE near
 * ground plant (PT.15 "real near flowers").
 * Purpose: grow one near species (GROUND_SPECIES rows whose TreeGen preset is
 *   a real plant at 'closeup': lupine, fireweed, bracken, lady fern, oxeye,
 *   milfoil, marigold) through the SAME worker path the game uses (ptRecipe
 *   'closeup' -> buildPtAssets -> treegenCheap) under the game's ptMaterials,
 *   and show ONE level at a time: L0, L1, L2, or the impostor (the game's own
 *   bakePtImpostor atlas drawn by the game's own mountFieldImpostor field, one
 *   site at the origin). No world, no terrain: ready in ~2 s, so a flowers.js
 *   edit is one build + reload away.
 * Inputs (query, all optional; the two dropdowns change them live):
 *   ?sp=lupine        species (GROUND_SPECIES key), default the first near species
 *   ?lod=0|1|2|imp    level, default 0
 *   ?wind=6           mean wind m/s, default 0 (still plant; the slider sets it live; the game runs 6)
 *   ?windT=2.5        freeze the wind clock at this many seconds (shot pairs)
 *   ?leafS=0.71|0.5|old  stand-tree leaf size (x preset; old = preset leaves), default config/ptOak
 *   ?bwind=0          TreeGen's old height bend instead of the per-branch sway
 *   ?ref=auto|off|<url> reference photo bottom-right; auto = ref_<species>.jpg beside the page
 *   ?seed=7  ?w=&h=   world seed; fixed canvas size for shots
 *   ?l1Keep=0.35      stand-tree L1 leaf-card keep (default config/ptOak)
 *   ?tod=8.4          hour of the game light rig (?gameLight=0 = the old lab lights)
 * Outputs: #info line (tris of every level + build/bake ms), `[flab]` console lines,
 *   window.__STRAND (labPage contract for the shot tools), window.__FLAB { select(sp, lod) }.
 * Invariants: lab-only; the game never imports this. Heights/presets come from
 *   GROUND_SPECIES / PT_SPECIES_PRESETS; the build + bake + field are the game's
 *   functions, never re-implemented here.
 * How to change safely: everything visual is the game's code; this file only
 *   picks one species/level and frames the camera on it. */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { WebGPURenderer, MeshStandardNodeMaterial } from 'three/webgpu';
import { GROUND_SPECIES, GROUND_SWAY } from '../../config/habitat/compositions/groundCover';
import { updateLightState, lightFor, lightColorsFor } from '../../render/light';
import { U } from '../../render/shared/uniforms';
import { SKY_V1 } from '../../config/sky';
import { PT_SPECIES_PRESETS } from '../../catalog/trees';
import { SCOTTISH_PLANTS } from '../../catalog/scottishPlants';
import { isCard } from 'threejs-tree-gen';
import { ptOakRecipe, groundRecipe } from '../../veg/pt/ptRecipe';
import { PT_OAK_WIND, PT_BUSH_WIND, PT_FORB_SWAY, PT_OAK_FLUTTER, PT_OAK_STRENGTH_PER_MPS } from '../../config/ptWind';
import { PT_OAK_LEAF } from '../../config/ptOak';
import { OAK_VARIANT, OAK_BUILD_M } from '../../world/scatter/oakMix';
import { MESH_LEAF_V1 } from '../../config/canopy';
import { setPtTreeFarLook } from '../../config/impostorLook';
import { buildPtAssets, type PtBuildResult } from '../../veg/pt/ptBuild';
import { ptMaterials, leafRoughFloorFor, type PtMaterials } from '../../veg/pt/ptMaterials';
import { bakePtImpostor } from '../../veg/pt/ptImpostorBake';
import { mountFieldImpostor } from '../../render/scatter/fieldForestSetup';
import { fitLabCanvas, installLabShotContract } from '../labPage';

/** The near species the lab offers: flower/fern rows (lodM [8,25], 'closeup' real L0). */
const NEAR = ['lupine', 'fireweed', 'bracken', 'ladyFern', 'oxeye', 'milfoil', 'marigold'] as const;
/** LOD-match review 12-17: the woody ground rows ('balanced' TreeGen, L1/L2 = createMeshLOD
 *  cards) and the PT oak stand tree (L1/L2 leaf-lite, impostor baked from L2), each built
 *  exactly as groundSystem / plantPtStand build them. */
const WOODY = ['scrubDwarf', 'scrubTall', 'juniperLow', 'heather', 'hazel'] as const;
interface LabSpec { species: string; name: string; heightM: number; refHM: number;
  lodM?: readonly number[] | undefined; tree: boolean; stand: boolean;
  leafTint?: readonly [number, number, number] | undefined; farCut?: readonly [number, number] | undefined }
const LEVELS = ['0', '1', '2', 'imp'] as const;
type Level = (typeof LEVELS)[number];
const LEVEL_NAME: Record<Level, string> = { 0: 'L0 (real, near)', 1: 'L1 (real, mid)', 2: 'L2 (card - not used, meshM 27)', imp: 'impostor (far)' };

const q = new URLSearchParams(location.search);
const worldSeed = Number(q.get('seed')) || 7;
let windStrength = Number(q.get('wind')) || 0;
const specs: LabSpec[] = [...NEAR, ...WOODY, ...SCOTTISH_PLANTS.map((s) => s.species)].map((k) => GROUND_SPECIES.find((s) => s.species === k))
  .filter((s) => !!s).map((s) => ({ species: s.species, name: s.name, heightM: s.heightM, refHM: s.refHM,
    lodM: s.lodM, tree: s.tree === true, stand: false,
    leafTint: s.leafTint, farCut: s.farCut }));
specs.push({ species: 'englishOak', name: `${PT_SPECIES_PRESETS.englishOak} (PT stand)`, heightM: OAK_VARIANT.heightM,
  refHM: OAK_VARIANT.heightM, tree: true, stand: true, leafTint: MESH_LEAF_V1.tint });
const presetOf = (key: string): string => PT_SPECIES_PRESETS[key as keyof typeof PT_SPECIES_PRESETS] ?? key;

const renderer = new WebGPURenderer({ antialias: true });
await renderer.init();
renderer.setPixelRatio(q.has('w') ? 1 : Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
// ?shadow=0: the game's ground rows cast no shadow (spec.shadow false) - use it to
// compare levels as the game draws them (no self/ground shadow on L0, none on the impostor).
renderer.shadowMap.enabled = q.get('shadow') !== '0';
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9cc3e6);
const camera = new THREE.PerspectiveCamera(40, 1, 0.02, 200);
const controls = new OrbitControls(camera, renderer.domElement);
fitLabCanvas(renderer, camera, q);

const sun = new THREE.DirectionalLight(0xfff2dc, 3);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
// +-10 m: covers the 12 m stand tree's crown shadow (was +-4 m, flowers only)
sun.shadow.camera.left = sun.shadow.camera.bottom = -10;
sun.shadow.camera.right = sun.shadow.camera.top = 10;
sun.shadow.bias = -0.0004;
scene.add(sun, sun.target);
const skyC = new THREE.Color(0xd6e4f2), groundC = new THREE.Color(0x4a4a30);
const hemi = new THREE.HemisphereLight(skyC, groundC, 0.8);
scene.add(hemi);
// user 12-18 "impostor dont match": the impostor relight reads the GAME's light uniforms
// (U.uKeyDir/uKeyColor/uSkyColor/uGroundColor), which this lab never set - so the meshes
// were lit by the lab sun and the impostor by U's grey defaults. Default now: the game's
// own rig (render/light.ts createLightSystem: sun = uKeyColor at intensity 1, hemi =
// uSky/uGround, exposure uExposure) at ?tod=<hours> (8.4 = the shot time). ?gameLight=0
// = the old lab lights (the impostor then cannot match).
const gameLight = q.get('gameLight') !== '0';
if (gameLight) {
  updateLightState((Number(q.get('tod')) || 8.4) / 24, lightFor(), SKY_V1, 0, U, lightColorsFor());
  sun.position.copy(U.uKeyDir.value).multiplyScalar(20);
  sun.color.copy(U.uKeyColor.value); sun.intensity = 1;
  hemi.color.copy(U.uSkyColor.value); hemi.groundColor.copy(U.uGroundColor.value); hemi.intensity = 1;
  skyC.copy(U.uSkyColor.value); groundC.copy(U.uGroundColor.value);
  renderer.toneMappingExposure = U.uExposure.value;
} else {
  sun.position.set(4, 7, 5);
}
const ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 60),
  new MeshStandardNodeMaterial({ color: 0x3b5224, roughness: 1 }));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

/* --- UI: two dropdowns + wind checkbox (built here so the html stays a shell) --- */
const ui = document.getElementById('ui')!;
const spSel = document.createElement('select');
for (const s of specs) spSel.add(new Option(`${s.name} (${presetOf(s.species)}, ${s.heightM} m)`, s.species));
const lvSel = document.createElement('select');
for (const l of LEVELS) lvSel.add(new Option(LEVEL_NAME[l], l));
// mean wind m/s, as the game's U.uWindSpeed (config/wind.ts default 6): the oak runs
// PT_OAK_STRENGTH_PER_MPS x it, ground plants GROUND_SWAY.perMps x it (forb rule)
const windIn = document.createElement('input');
windIn.type = 'range'; windIn.min = '0'; windIn.max = '12'; windIn.step = '0.5';
windIn.value = String(windStrength);
const windVal = document.createElement('span');
windVal.textContent = windStrength.toFixed(1) + ' m/s';
const windLbl = document.createElement('label');
windLbl.append(' wind ', windIn, windVal);
// stand-tree leaf size (user 12-18): rebuilds the tree - the size is part of the TreeGen grow
const leafSel = document.createElement('select');
for (const [v, t] of [[String(PT_OAK_LEAF.leafScale), `tree leaf ${PT_OAK_LEAF.leafScale}x, 2x count (game)`],
  ['0.5', 'tree leaf 0.5x, 2x count'], ['0.6', 'tree leaf 0.6x, 2x count'], ['old', 'tree leaf old (preset)']] as const) {
  leafSel.add(new Option(t, v));
}
leafSel.value = q.get('leafS') ?? String(PT_OAK_LEAF.leafScale);
const bwindOn = q.get('bwind') !== '0';
ui.append(spSel, lvSel, windLbl, leafSel);
const info = document.getElementById('info')!;
const refImg = document.getElementById('ref') as HTMLImageElement;
const refQ = q.get('ref') ?? 'auto';
// no reference photo for this species (404): hide the box instead of a broken image
refImg.onerror = (): void => { refImg.style.display = 'none'; };

/* --- state: one built species; its level groups are made once, swapped by visibility --- */
interface Shown {
  spec: LabSpec; built: PtBuildResult; mats: PtMaterials; levels: Map<Level, THREE.Object3D>;
  owned: Array<{ dispose(): void }>; leafS: string; branch: boolean;
}
let cur: Shown | null = null;
let busy = Promise.resolve();
const trisOf = (b: PtBuildResult, k: number): number => b.lods[k]!.woodTris + b.lods[k]!.leafTris;

function meshLevel(s: Shown, k: number): THREE.Object3D {
  const g = new THREE.Group();
  const lod = s.built.lods[k]!;
  const wood = new THREE.Mesh(lod.wood, s.mats.bark);
  // the oak stand draws L1/L2 leaves with leafLite (ptStand makeBuckets, ?ptLeafLite)
  // (?leafLite=0: the full leaf material on every level, the A/B for the lite shading)
  const lite = s.spec.stand && k >= 1 && q.get('leafLite') !== '0';
  const leaf = new THREE.Mesh(lod.leaf, lite ? s.mats.leafLite : s.mats.leaf);
  for (const m of [wood, leaf]) { m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; }
  wood.customDepthMaterial = s.mats.barkDepth; leaf.customDepthMaterial = s.mats.leafDepth;
  g.add(wood, leaf);
  return g;
}

/** The game's far path: bake the atlas, mount the impostor field with ONE site at the origin. */
async function impostorLevel(s: Shown): Promise<THREE.Object3D | null> {
  const t0 = performance.now();
  const L = s.built.lods;
  const baked = s.spec.tree
    // plantPtStand: the tree impostor is baked FROM L2
    ? await bakePtImpostor(renderer as unknown as THREE.WebGLRenderer, [L[Math.min(2, L.length - 1)]!, ...L.slice(1)],
      s.built.maps, s.spec.heightM)
    : await bakePtImpostor(renderer as unknown as THREE.WebGLRenderer, L, s.built.maps,
      s.spec.heightM, { refH: s.spec.refHM, kind: 'ptGround', radiusMinM: 0.35, cut: s.spec.farCut });
  if (!baked) { console.info(`[flab] ${s.spec.species}: impostor bake FAILED`); return null; }
  s.owned.push({ dispose: () => baked.dispose() });
  const rec = new Float32Array([0, 0, 0, 0, 1, 0]); // x, ground y, z, yaw, scale, layer
  const all = (): number => 1;
  const imp = await mountFieldImpostor({
    scene, owned: s.owned, packRoot: '', packVariant: 0, packOverride: baked.pack, recordsOverride: rec,
    heightAt: () => 0, seaLevel: -1e3, cut: () => false,
    treeScale: s.spec.tree ? s.spec.heightM / (s.spec.stand ? OAK_BUILD_M : 25) : 1, standParams: 1,
    density: { fullM: 1e4, edgeM: 2e4, vistaM: 3e4, midKeep: 1, beyondKeep: 1, bucketM: 64, scaleCap: 1.6, keep: all },
    farShade: false, cull: false
  });
  // ?impShade=<f>: measure the impostor relight against L0 (default: the game's look)
  const shadeQ = Number(q.get('impShade'));
  const u = ((imp as THREE.Mesh | null)?.material as THREE.ShaderMaterial | undefined)?.uniforms;
  if (u?.uShade && shadeQ > 0) u.uShade.value = shadeQ;
  else if (s.spec.tree) setPtTreeFarLook(u, s.spec.leafTint ?? [1, 1, 1]);
  console.info(`[flab] ${s.spec.species}: impostor bake+mount ${(performance.now() - t0).toFixed(0)} ms ${imp ? 'ok' : 'FAILED'}`);
  return imp;
}

function frame(s: Shown): void {
  const h = s.spec.heightM;
  const camQ = q.get('lcam'); // optional "x,y,z,tx,ty,tz" lab close-up override (shots only; 'cam' is fastshot's)
  if (camQ) {
    const [x = 0, y = 0, z = 0, tx = 0, ty = 0, tz = 0] = camQ.split(',').map(Number);
    camera.position.set(x, y, z);
    controls.target.set(tx, ty, tz);
    controls.update();
    return;
  }
  camera.position.set(h * 0.45, h * 0.8, h * 1.7 + 0.3);
  controls.target.set(0, h * 0.5, 0);
  controls.update();
}

function showRef(species: string): void {
  const src = refQ === 'auto' ? `ref_${species}.jpg` : refQ === 'off' ? '' : refQ;
  if (src) refImg.src = src;
  refImg.style.display = src ? 'block' : 'none';
}

async function select(species: string, level: Level): Promise<void> {
  const spec = specs.find((s) => s.species === species) ?? specs[0]!;
  if (!cur || cur.spec !== spec || (spec.stand && cur.leafS !== leafSel.value)) {
    if (cur) { for (const o of cur.levels.values()) scene.remove(o); for (const o of cur.owned) o.dispose(); }
    info.textContent = `growing ${spec.name}...`;
    const t0 = performance.now();
    const preset = presetOf(spec.species);
    const leafS = leafSel.value;
    const built = await buildPtAssets(spec.stand
      ? ptOakRecipe(worldSeed, preset, spec.heightM, { old: leafS === 'old', leafScale: leafS === 'old' ? undefined : Number(leafS),
        l1Keep: q.has('l1Keep') ? Number(q.get('l1Keep')) : undefined })
      : groundRecipe(worldSeed, preset, spec.heightM, isCard(preset), spec.tree));
    // the game's wind: per-branch sway on woody kinds (their grow carries 'bwind')
    const branch = bwindOn && built.lods[0]!.wood.hasAttribute('bwind') ? (spec.tree ? PT_OAK_WIND : PT_BUSH_WIND) : null;
    const mats = ptMaterials(built.maps, spec.heightM, { leafRoughFloor: leafRoughFloorFor(spec.species), branch,
      forb: branch || spec.tree || !bwindOn ? null : PT_FORB_SWAY, canopy: spec.tree,
      leafTint: spec.leafTint });
    mats.setSun(sun.position.clone().normalize(), sun.color, sun.intensity);
    mats.setAmbient(skyC, groundC);
    cur = { spec, built, mats, levels: new Map(), owned: [], leafS: leafSel.value, branch: branch !== null };
    console.info(`[flab] ${spec.species} h=${spec.heightM}m tris L0 ${trisOf(built, 0)} / L1 ${trisOf(built, 1)} / L2 ${trisOf(built, 2)}` +
      ` (build ${(performance.now() - t0).toFixed(0)} ms)`);
    frame(cur);
    showRef(spec.species);
  }
  const s = cur;
  if (!s.levels.has(level)) {
    const obj = level === 'imp' ? await impostorLevel(s) : meshLevel(s, Number(level));
    if (obj) { if (!obj.parent) scene.add(obj); s.levels.set(level, obj); }
  }
  for (const [l, o] of s.levels) o.visible = l === level;
  spSel.value = spec.species; lvSel.value = level;
  const b = s.built;
  info.textContent = `${spec.name} - ${presetOf(spec.species)} - ${spec.heightM} m - showing ${LEVEL_NAME[level]}` +
    `${s.levels.has(level) ? '' : ' (FAILED, see console)'}\n` +
    `tris L0 ${trisOf(b, 0)} | L1 ${trisOf(b, 1)} | L2 ${trisOf(b, 2)} | game lodM ${spec.lodM?.join('-') ?? '-'} m` +
    ` | wind ${s.branch ? 'per-branch' : spec.tree || !bwindOn ? 'height bend' : 'forb bend'}`;
}

const run = (): void => { busy = busy.then(() => select(spSel.value, lvSel.value as Level)); };
spSel.addEventListener('change', run);
lvSel.addEventListener('change', run);
leafSel.addEventListener('change', run);
windIn.addEventListener('input', () => { windStrength = Number(windIn.value); windVal.textContent = windStrength.toFixed(1) + ' m/s'; });

const lvQ = q.get('lod') ?? '0';
await select(q.get('sp') ?? specs[0]!.species, (LEVELS as readonly string[]).includes(lvQ) ? lvQ as Level : '0');

const tStart = performance.now();
// ?windT=<s>: freeze the wind clock (shot pairs at known phases)
const windT = q.has('windT') ? Number(q.get('windT')) : null;
let frames = 0;
renderer.setAnimationLoop(() => {
  controls.update();
  // as the game (ptStand tick / groundSystem.sway): oak flutter PT_OAK_FLUTTER, ground none
  const tree = cur?.spec.tree === true;
  const k = tree ? PT_OAK_STRENGTH_PER_MPS * windStrength : Math.min(GROUND_SWAY.max, GROUND_SWAY.perMps * windStrength);
  cur?.mats.wind.update(windT ?? (performance.now() - tStart) / 1000, k, { flutter: tree ? PT_OAK_FLUTTER : GROUND_SWAY.flutter });
  renderer.render(scene, camera);
  if (frames === 0) console.info(`[flab] frame1 tris=${renderer.info.render.triangles} calls=${renderer.info.render.calls}`);
  frames++;
});
installLabShotContract(camera, () => frames, renderer, () => renderer.render(scene, camera));
Object.assign(window, { __FLAB: { select: (sp: string, lod: Level) => select(sp, lod) } });
