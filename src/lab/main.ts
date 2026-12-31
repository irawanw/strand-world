/* main.ts - the plant lab (lab.html): one plant on a studio floor, nothing else.
 * Purpose: build and tune a plant model without the game: no terrain, grass, streaming
 *   or pose hunting. It boots in about a second and uses the game's REAL near-head
 *   geometry, shaders, colour config and light, so a look tuned here is the same model.
 * Inputs: URL ?view=<LAB_VIEWS name>, ?plant=daisy|dandelion, ?seed=<0..1>,
 *   ?t=<hours>. Drag to orbit, wheel to zoom, keys 1-7 pick a view.
 * Outputs: window.__LAB { ready, setView, views } for tools/lab_shots.sh.
 * Invariants: stem lean, head tilt and wind are zeroed through uniforms only, so the head
 *   sits at (0, headY, 0) facing up, and every view is exact. No game file changes.
 * How to change safely: shape and paint belong in each species' own config and
 *   shaders (config/forbNearHead.ts + forbHead.*, config/forbNearHeadDandelion.ts
 *   + forbHeadDandelion.*); this file only stages them. Views live in labViews.ts. */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { FORBS_V1 } from '../config/forbs';
import { LIGHT_V1 } from '../config/lighting';
import { SKY_V1 } from '../config/sky';
import { updateLightState } from '../render/light';
import { U } from '../render/shared/uniforms';
import { forbColourUniforms, forbShapeUniforms } from '../render/veg/forbUniforms';
import {
  createNearHeadCapsMaterial,
  createNearHeadDandelionMaterial,
  createNearHeadMaterial
} from '../render/veg/nearHeadMaterial';
import { createNearHeadTemplate } from '../render/veg/nearHeadGeometry';
import { createNearHeadDandelionTemplate } from '../render/veg/nearHeadDandelionGeometry';
import { createNearHeadYarrowMaterial } from '../render/veg/nearHeadYarrowMaterial';
import { createNearHeadYarrowTemplate } from '../render/veg/nearHeadYarrowGeometry';
import { createNearHeadPoppyMaterial } from '../render/veg/nearHeadPoppyMaterial';
import { createNearHeadPoppyTemplate } from '../render/veg/nearHeadPoppyGeometry';
import { NEAR_HEAD_POPPY_V1 } from '../config/forbNearHeadPoppy';
import { createNearHeadCapsTemplate } from '../render/veg/nearHeadCapsGeometry';
import { createForbMaterial } from '../render/veg/forbMaterial';
import { createForbTemplate, touchForbInstances } from '../render/veg/forbTemplate';
import { touchNearHeadInstances, type NearHeadDraw } from '../render/veg/nearHeadInstances';
import { hash22Cpu } from '../render/tsl/hashContract';
import { LAB_FLOOR_M, LAB_FOV_DEG, LAB_VIEWS, labCameraPose } from './labViews';

/* The studio's green. BACKDROP_COLOUR is the flat scene background and lands on
 * screen as exactly sRGB (28,42,28) - the dark green of the reference photos'
 * blurred background. GROUND_COLOUR is the floor's albedo: with STUDIO_GAIN the
 * lit floor reads sRGB (45,66,45), a little brighter than the backdrop near the
 * plant, the way the photos' ground is brighter than its background. Pick both
 * by measuring the plate, not by eye. */
const GROUND_COLOUR = 0x0b100b;
const BACKDROP_COLOUR = 0x1c2a1c;

const q = new URLSearchParams(location.search);
/* The species under study. The packed id is the integer part of aSeed, which is
 * how the shaders pick a species, so the lab's seed stays the game's number. */
type LabPlant = 'dandelion' | 'daisy' | 'yarrow' | 'poppy' | 'grassPlume';
const PLANT: LabPlant =
  q.get('plant') === 'dandelion'
    ? 'dandelion'
    : q.get('plant') === 'yarrow'
      ? 'yarrow'
      : q.get('plant') === 'poppy'
        ? 'poppy'
        : q.get('plant') === 'grassPlume'
          ? 'grassPlume'
          : 'daisy';
/* The poppy is not in the forb species table yet (it is a plant-lab species until
 * A1's field drifts land), so the studio borrows the daisy's row for the parts the
 * poppy does not model itself - the rosette - and takes its own sizes from
 * config/forbNearHeadPoppy.ts. */
const FORB = PLANT === 'poppy' ? 'daisy' : PLANT;
const SPECIES_ID =
  PLANT === 'dandelion' ? 0 : PLANT === 'yarrow' ? 2 : PLANT === 'poppy' ? 3 :
  PLANT === 'grassPlume' ? 4 : 1;
/* The plant's size, metres: a head as the game draws it (the species' own table,
 * at the top of its range, which is what the field lerps toward), on a stem short
 * enough to fit the frame. */
const HEAD_DIAM_M = PLANT === 'poppy' ? NEAR_HEAD_POPPY_V1.headDiamM[1] : FORBS_V1.species[FORB].headDiamM[1]!;
const STEM_M = 0.2;
const STEM_WIDTH_M = PLANT === 'poppy' ? NEAR_HEAD_POPPY_V1.stemWidthM : FORBS_V1.plant.stemWidthM[FORB]!;
const seed = SPECIES_ID + (Number(q.get('seed') ?? '0.37') % 1);
const hours = Number(q.get('t') ?? '8.4');

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(BACKDROP_COLOUR);
const camera = new THREE.PerspectiveCamera(LAB_FOV_DEG, 1, 0.005, 10);
const controls = new OrbitControls(camera, renderer.domElement);

updateLightState(hours / 24, LIGHT_V1, SKY_V1, 0);
renderer.toneMappingExposure = U.uExposure.value;

const uniforms = { ...U, ...forbShapeUniforms(), ...forbColourUniforms() } as unknown as Record<string, THREE.IUniform>;
const zero = new THREE.Vector3(0, 0, 0);
for (const name of ['uStemLeanMin3', 'uStemLeanRng3', 'uStemCurve3', 'uHeadTiltMin3', 'uHeadTiltMax3']) {
  uniforms[name] = { value: zero.clone() };
}
uniforms.uStemRingFrac = { value: 0 };
uniforms.uHeadTiltSpreadRad = { value: 0 };
uniforms.uSway = { value: new THREE.Vector2(0, 0) };

/* The studio's own plant parts: the head, its caps and the scape prop. The leaf view
 * hides them and shows the rosette instead - dan_leaf is ONE leaf close up, not a
 * star - so the head and side plates stay the clean studio shots they were. */
const studioParts: THREE.Object3D[] = [];
let rosette: THREE.Mesh | null = null;

/** Put one of the game's own near-head templates on the studio floor: armed, under the
 * sea gate, and never dissolving toward a far card a studio does not have. Every
 * species' branch used to repeat these thirteen lines, which is how the poppy's first
 * plate nearly shipped without the instance block touched. */
function studioPlant(tpl: NearHeadDraw, mat: THREE.ShaderMaterial): THREE.Mesh {
  mat.uniforms.uActive!.value = 1;
  mat.uniforms.uMinY!.value = -1000;
  mat.uniforms.uFade?.value.set(100, 101);
  tpl.iBase.set([0, 0, 0, 1]); // ground y, stem angle, unused, one stem
  tpl.iSize.set([0.1, STEM_M, HEAD_DIAM_M, 1]);
  tpl.iSeed[0] = seed;
  tpl.bgeo.instanceCount = 1;
  touchNearHeadInstances(tpl.bgeo);
  const part = new THREE.Mesh(tpl.bgeo, mat);
  part.frustumCulled = false;
  scene.add(part);
  studioParts.push(part);
  return part;
}

if (PLANT === 'poppy') {
  /* One poppy head: the game's own template, armed. The bud and its crook ride the
   * same draw; uBud shows them (config/forbNearHeadPoppy.ts). */
  studioPlant(createNearHeadPoppyTemplate(), createNearHeadPoppyMaterial(uniforms));
} else if (PLANT === 'yarrow') {
  /* One cluster: the game's own yarrow template (a studio has no far card to hand
   * over to yet). */
  studioPlant(createNearHeadYarrowTemplate(), createNearHeadYarrowMaterial(uniforms));
} else if (PLANT === 'dandelion') {
  /* One pompom. The dandelion has no second caps draw - its straps ARE the head. */
  studioPlant(
    createNearHeadDandelionTemplate(),
    createNearHeadDandelionMaterial(uniforms)
  );
} else {
  studioPlant(createNearHeadTemplate(), createNearHeadMaterial(uniforms));
  /* The dome's own caps are a second instanced draw in the game too
   * (nearHeadSystem.ts): the same instance, its own material. */
  studioPlant(createNearHeadCapsTemplate(), createNearHeadCapsMaterial(uniforms));
}

/* ONE instance of the FIELD template (forbTemplate.ts) wearing the game's own forb
 * material. Until round 6 job 2 the studio drew NO LEAF AT ALL - only the near-head
 * template - so the leaf plate could not show the carve. leafN 10, stemN 0: a plant
 * with no stem draws no head (the card's rule), so the leaf frame holds the rosette
 * and nothing else. The studio's stem prop below is untouched, so the head and side
 * plates keep their framing and only gain the rosette they always should have had.
 * It is VISIBLE ONLY IN THE LEAF VIEW (setView), so head and side stay as they were. */
{
  const leafTpl = createForbTemplate(FORBS_V1.geometry, 1);
  leafTpl.iXZ.set([0, 0]);
  leafTpl.iBase.set([0, 0, 6, 0]); // seat y, yaw, leafN, stemN - six leaves to study
  // leafLen from the species table, as the brief says; no stem, no head, no jitter
  leafTpl.iSize.set([FORBS_V1.species[FORB].leafLenM[1]!, 0, 0, 0]);
  leafTpl.iNrm.set([0, 0]); // a flat studio floor
  leafTpl.iSeed[0] = seed;
  leafTpl.bgeo.instanceCount = 1;
  touchForbInstances(leafTpl.bgeo);
  rosette = new THREE.Mesh(leafTpl.bgeo, createForbMaterial());
  rosette.frustumCulled = false;
  rosette.visible = false;
  scene.add(rosette);
}

/* makeStem jitters the stem per plant (plantKey() x uPlantJit.w), so the head
 * height comes from the same key: (seed % 1) * 4096 is the CPU mirror of
 * plantKey(), and the lab's seed is species + fract(seed) as in the game. */
const headY =
  STEM_M * (1 + (hash22Cpu((seed % 1) * 4096.0, 3)[0] - 0.5) * FORBS_V1.sway.stemHeightJit);

const stem = new THREE.Mesh(
  new THREE.CylinderGeometry(STEM_WIDTH_M / 2, STEM_WIDTH_M / 2, headY, 8),
  /* ROUND 6 item d, TRACED: this PROP is the stem in every plate. The game's
   * `colour.stem` / uStemCol / uStemRound3 / uStemAmb never fed it - the studio's
   * scape was a hard-coded Lambert green with sRGB blue 50, which is why the side
   * plate read mint with a white edge and the head plate measured (80,150,90) while
   * the config had no blue at all. Under STUDIO_GAIN a Lambert surface facing the key
   * comes back at its own albedo, so the albedo IS the screen number: the game's
   * FORBS_V1.colour.stem, sRGB (95,105,1), the dan_low3 median. */
  new THREE.MeshLambertMaterial({
    color: new THREE.Color().setRGB(
      FORBS_V1.colour.stem[0]!,
      FORBS_V1.colour.stem[1]!,
      FORBS_V1.colour.stem[2]!,
      THREE.LinearSRGBColorSpace
    )
  })
);
stem.position.y = headY / 2;
scene.add(stem);
studioParts.push(stem);
/* One continuous floor: a small patch put a hard edge through the middle of the
 * frame in every view. */
const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(LAB_FLOOR_M, LAB_FLOOR_M),
  new THREE.MeshLambertMaterial({ color: GROUND_COLOUR })
);
floor.rotation.x = -Math.PI / 2;
scene.add(floor);
/* The game's U.uKeyColor / uSkyColor / uGroundColor are pre-exposure linear
 * values (the terrain shader multiplies them by its own exposure), so used
 * directly as three.js light intensities they leave a Lambert surface at about
 * 3 % of its albedo - the patch read black and its edges stood out against the
 * backdrop. STUDIO_GAIN puts a surface facing the key back at its own colour;
 * measured on the plate (1,3,1) -> (28,42,28). The flower itself is unaffected:
 * its material wears the game's uniforms, not these lights. */
const STUDIO_GAIN = 36;
const sun = new THREE.DirectionalLight(U.uKeyColor.value.getHex(), STUDIO_GAIN);
sun.position.copy(U.uKeyDir.value);
scene.add(
  sun,
  new THREE.HemisphereLight(
    U.uSkyColor.value.getHex(),
    U.uGroundColor.value.getHex(),
    STUDIO_GAIN
  )
);

function setView(name: string): void {
  const view = LAB_VIEWS[name];
  if (!view) throw new Error(`no lab view ${name}`);
  /* the back-lit view stands opposite the key, wherever the hour put it */
  const az = view.followSun
    ? (Math.atan2(U.uKeyDir.value.z, U.uKeyDir.value.x) * 180) / Math.PI + 180
    : view.azimuthDeg;
  const { pos, look } = labCameraPose({ ...view, azimuthDeg: az }, headY);
  camera.position.set(...pos);
  controls.target.set(...look);
  controls.update();
  /* The leaf view is a leaf study: the rosette in, the head and the scape out. */
  const leafView = name === 'leaf';
  if (rosette) rosette.visible = leafView;
  for (const p of studioParts) p.visible = !leafView;
  (document.getElementById('info') as HTMLElement).textContent = q.has('shot')
    ? ''
    : `plant lab | ${name} | keys 1-${Object.keys(LAB_VIEWS).length} | drag to orbit, wheel to zoom`;
}

function fit(): void {
  const s = q.has('shot') ? Number(q.get('shot')) : 0;
  const w = s || window.innerWidth;
  const h = s || window.innerHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', fit);
window.addEventListener('keydown', (e) => {
  const name = Object.keys(LAB_VIEWS)[Number(e.key) - 1];
  if (name) setView(name);
});

fit();
setView(q.get('view') ?? 'head');
renderer.setAnimationLoop(() => renderer.render(scene, camera));
(window as unknown as { __LAB: unknown }).__LAB = {
  ready: true,
  setView,
  views: Object.keys(LAB_VIEWS),
  /** LINK_STATUS of every program the studio compiled - the same guard the game's
   * harness runs (docs/TUNING.md TOOL TRAP 3): a program ANGLE rejects draws
   * nothing and logs nothing, so a plate of an invisible plant looks fine. */
  programs: () => {
    const gl = renderer.getContext();
    const progs = (renderer.info.programs ?? []) as unknown as { name?: string; program?: WebGLProgram }[];
    const failedNames: string[] = [];
    for (const p of progs) {
      if (p.program && !gl.getProgramParameter(p.program, gl.LINK_STATUS)) failedNames.push(String(p.name ?? '?'));
    }
    return { total: progs.length, failed: failedNames.length, failedNames: failedNames.slice(0, 6) };
  }
};
