/* bushAssets.ts (V1a) - the shrub geometry, generated once at boot.
 * Purpose: turn `@dgreenheck/ez-tree` (MIT, procedural trees from a parameter
 * block) into what the instanced renderer needs: 4 bush-shaped variants, each as
 * ONE merged BufferGeometry (twigs + leaf cards, `aPart` says which) and ONE
 * 2-quad cross card carrying a baked picture of itself.
 * Inputs: the live WebGLRenderer (the atlas is baked with it, so no CPU readback).
 * Outputs: `BushAssets` - the variant geometries, the leaf alpha texture the leaf
 *   cards sample, the albedo/coverage atlas, and triangle counts for the stats.
 *
 * Layout:
 * - variant mesh: position / normal / uv / aPart (0 twig, 1 leaf), y = 0 at the
 *   root crown, ~1 m tall (the instance scale spans 0.4-1.8 m).
 * - variant card: two crossed quads, each 2*halfW wide and tall around the bush's
 *   bbox centre, uv = its own atlas cell. 4 triangles.
 * - atlas: 2 cells per variant (one per card quad, so each quad holds the picture
 *   taken from ITS own direction), 256 px cells, RGBA16F, LINEAR values.
 *
 * Invariants:
 * - The atlas is ALBEDO + COVERAGE, never lit colour: shading the bake would
 *   freeze this frame's sun on every shrub past R (see bush.frag.glsl).
 * - Generation is deterministic: ez-tree's own RNG is seeded per preset, so the
 *   same four variants exist on every machine and in every screenshot. The scatter
 *   core decides WHICH instance gets which variant (world/scatter), never this file.
 * - Nothing here is per-instance: `generate()` runs 4 times at boot, ~1 ms each.
 * - The leaf texture arrives as a data: URL inside the library bundle (verified:
 *   16 bark JPEGs + 4 leaf PNGs embedded, one remote URL in the whole build and it
 *   is a licence comment), so the COOP/COEP headers strand.example.com sends cannot
 *   block it. Its image still decodes asynchronously: `waitForImage` (textureReady.ts,
 *   shared with treeAssets.ts) is what makes the bake wait for it.
 *
 * How to change safely: the presets below are the only knob for shrub SHAPE (the
 * GUI knobs in config/scatter.ts are density, scale and distance). If you change a
 * preset, re-shoot `veg_bush_at` (2.4 m from one bush, the only frame where the
 * shape can be judged): the brief's range is 0.9-2.0 m, and a preset that bakes at
 * 3 m makes every instance a small tree. */
import * as THREE from 'three';
import { waitForImage } from './textureReady';
import { mergeParts } from './mergeParts';
import type { Tree as EzTree } from '@dgreenheck/ez-tree';
import { bakeOneMesh } from './bakeSession';

/** One shrub shape: ez-tree's parameter block, bush-shaped by hand.
 * `branch.length/radius` are per-level maps in ez-tree 1.1 (the README's older
 * `trunkLength`/`sectionCount` keys are silently ignored, which is how the first
 * spike grew a 42 m oak instead of a shrub). */
interface BushPreset {
  name: string;
  seed: number;
  /** ez-tree's leaf count per branch level; 3 -> ~400 leaf quads, 4 -> ~550 on a
   * three-level bush (the count multiplies through the twig levels). */
  leaves: number;
  /** Metres, per branch level. */
  length: readonly [number, number, number, number];
  levels: number;
  leafSize: number;
}

/* Three bush shapes, all THREE branch levels and a short trunk: the two-level
 * presets baked as 1.2-1.6 m saplings with a bare stem and a leaf ball on top
 * . A level-3 twigging
 * from 6 % up fills the whole volume, which is also what makes the silhouette read
 * at the 120 m LOD switch. `length` is per level in metres. */
const PRESETS: readonly BushPreset[] = [
  { name: 'bush_a', seed: 7, leaves: 3, length: [0.34, 0.3, 0.22, 0.14], levels: 3, leafSize: 0.17 },
  { name: 'bush_b', seed: 23, leaves: 3, length: [0.42, 0.26, 0.2, 0.13], levels: 3, leafSize: 0.15 },
  { name: 'bush_c', seed: 91, leaves: 4, length: [0.26, 0.24, 0.18, 0.11], levels: 3, leafSize: 0.19 }
];

/** One atlas cell's edge, in pixels (PLAN V1a: 256 px per view). Exported so the
 * system log can name the atlas it got. */
export const ATLAS_CELL_PX = 256;

/** The twig colour: the presets' oak bark, LIGHTENED ( called the
 * shrubs near-black). At 0.055 linear a 3 cm twig over a dawn-lit sward renders as a
 * black rod, because a twig this thin gets almost no sky/ground ambient and the key
 * grazes it; 0.16/0.13/0.095 is hazel in the same light. Exported because the live
 * shrub shader and the bake must not disagree about it. */
export const BUSH_BARK = new THREE.Color(0.16, 0.13, 0.095);

export interface BushVariant {
  name: string;
  mesh: THREE.BufferGeometry;
  card: THREE.BufferGeometry;
  heightM: number;
  acrossM: number;
  trisMesh: number;
}

export interface BushAssets {
  variants: BushVariant[];
  /** The leaf alpha texture the leaf cards sample. With one sprite for every
   * variant (the v1 shrubs, ez-tree 1.1) this is THE texture; the ez-tree v2
   * shrubs each wear their preset's OWN sprite, so this is variant 0's and the
   * per-variant truth is `leafByVariant`. */
  leaf: THREE.Texture;
  /** The sprite variant i actually samples - one per variant, same length as
   * `variants`. The material set builds one mesh material per entry (bushMaterial.ts). */
  leafByVariant: readonly THREE.Texture[];
  /** The baked albedo+coverage atlas (RGBA16F, linear). */
  atlas: THREE.Texture;
  trisMesh: number;
  trisCard: number;
  dispose(): void;
}

/** The two-quad cross, sized to the baked cell so the picture keeps its world
 * scale: the bake's orthographic half-extent is the same `half`, so a leaf that
 * was 20 cm wide in the bake is 20 cm wide on the card.
 *
 * Each quad samples the cell baked from ITS OWN side, and both cells were shot
 * with screen-right running along -X / -Z (that is what a camera at -Z / +X sees),
 * hence the mirrored `u`. */
/** Exported for bushEzAssets.ts (TE1): the ez shrubs bake the SAME two-quad card,
 * so the LOD hand-over law cannot drift between the two loaders. */
export function cardGeometry(
  box: THREE.Box3,
  columnIndex: number,
  columns: number
): THREE.BufferGeometry {
  const across = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
  const height = box.max.y - box.min.y;
  const half = 0.55 * Math.max(across, height);
  const cy = (box.min.y + box.max.y) * 0.5;
  const u0 = columnIndex / columns;
  const u1 = (columnIndex + 1) / columns;
  const yLo = cy - half;
  const yHi = cy + half;
  // Quad A lies in the XY plane (normal +-Z), quad B in the ZY plane (+-X).
  const position = new Float32Array([
    -half, yLo, 0, half, yLo, 0, half, yHi, 0, -half, yHi, 0,
    0, yLo, -half, 0, yLo, half, 0, yHi, half, 0, yHi, -half
  ]);
  const normal = new Float32Array([
    0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1,
    1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0
  ]);
  const uv = new Float32Array([
    u1, 0, u0, 0, u0, 1, u1, 1,
    u1, 0, u0, 0, u0, 1, u1, 1
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  return geo;
}

/** Unlit albedo + coverage, for the bake only: the atlas must not carry this
 * frame's lighting (see bush.frag.glsl's first invariant). */
const BAKE_VERT = /* glsl */ `
attribute float aPart;
varying vec2 vUv;
varying float vLeaf;
void main() {
  vUv = uv;
  vLeaf = aPart;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const BAKE_FRAG = /* glsl */ `
uniform sampler2D uLeaf;
uniform vec3 uBark;
varying vec2 vUv;
varying float vLeaf;
void main() {
  vec4 leaf = texture2D(uLeaf, vUv);
  if (leaf.a < 0.5) discard;
  gl_FragColor = vec4(mix(uBark, leaf.rgb, vLeaf), 1.0);
}`;

/** One orthographic camera per card side: side 0 sits at -Z, side 1 at +X, both
 * looking at the bbox centre, both framing the bush with 10 % margin. */
function bakeCamera(box: THREE.Box3, side: number): THREE.OrthographicCamera {
  const across = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
  const height = box.max.y - box.min.y;
  const half = 0.55 * Math.max(across, height);
  const cy = (box.min.y + box.max.y) * 0.5;
  const dist = half * 6 + 2;
  const eye: readonly [number, number, number] = side === 0 ? [0, cy, -dist] : [dist, cy, 0];
  const cam = new THREE.OrthographicCamera(-half, half, half, -half, 0.01, dist * 3);
  cam.position.set(eye[0], eye[1], eye[2]);
  cam.lookAt(0, cy, 0);
  return cam;
}

/** Render every variant twice into one RGBA16F target: albedo + coverage, no
 * lighting, no fog. The renderer's state is saved and restored around it.
 * `leafByVariant[i]` is the sprite variant i wears: the ez-tree v2 shrubs each name
 * their OWN leaf (bush_1 ash, bush_2 aspen, bush_3 pine), and a bake that used one
 * shared sprite would put ash leaves on the pine bush's card.
 * Exported for bushEzAssets.ts (TE1): ONE bake implementation for both shrub
 * loaders, so the atlas layout can never drift between them. */
export function bakeAtlas(
  renderer: THREE.WebGLRenderer,
  variants: BushVariant[],
  leafByVariant: readonly THREE.Texture[]
): THREE.Texture {
  const n = variants.length;
  const columns = n * 2;
  const rt = new THREE.WebGLRenderTarget(ATLAS_CELL_PX * columns, ATLAS_CELL_PX, {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true
  });
  rt.texture.name = 'bushAtlas';
  const mat = new THREE.ShaderMaterial({
    name: 'bush.bake',
    vertexShader: BAKE_VERT,
    fragmentShader: BAKE_FRAG,
    uniforms: { uLeaf: { value: leafByVariant[0]! }, uBark: { value: BUSH_BARK } },
    side: THREE.DoubleSide
  });
  const mesh = new THREE.Mesh(variants[0]!.mesh, mat);
  const { scene, session } = bakeOneMesh(renderer, rt, mat, mesh);
  for (let v = 0; v < n; v++) {
    const box = variants[v]!.mesh.boundingBox!;
    mat.uniforms.uLeaf!.value = leafByVariant[v] ?? leafByVariant[0]!;
    for (let side = 0; side < 2; side++) {
      const col = v * 2 + side;
      const x = col * ATLAS_CELL_PX;
      session.cell(x, 0, ATLAS_CELL_PX);
      mesh.geometry = variants[v]!.mesh;
      renderer.render(scene, bakeCamera(box, side));
    }
  }

  session.end();
  return rt.texture;
}

/** ez-tree's enum objects cross over under the keys the BUILD ships (the shipped
 * .d.ts is wrong about its own enums - see the note in treeAssets.ts). */
interface BushEnums {
  bark: { Oak: string };
  leaf: { Ash: string };
  bill: { Double: string };
}

/** One shrub shape -> ez-tree's live option block. Same 1.1 API keys as
 * treeAssets.applyPreset: per-level maps carry keys 0..3 whatever `levels` says,
 * because the trunk builder reads level 3 and a missing key throws inside
 * generate(). */
function applyBushPreset(o: EzTree['options'], preset: BushPreset, enums: BushEnums): void {
  o.seed = preset.seed;
  o.bark.type = enums.bark.Oak;
  // The bark map exists only so the leaf map comes with it; the shrub's twigs
  // are millimetres wide and draw flat bark (bush.frag.glsl).
  o.bark.textured = true;
  o.bark.flatShading = false;
  o.branch.levels = preset.levels;
  o.branch.length = { 0: preset.length[0], 1: preset.length[1], 2: preset.length[2], 3: preset.length[3] };
  o.branch.radius = { 0: 0.028, 1: 0.018, 2: 0.011, 3: 0.007 };
  o.branch.sections = { 0: 3, 1: 2, 2: 2, 3: 1 };
  o.branch.segments = { 0: 4, 1: 3, 2: 3, 3: 2 };
  // ez-tree 1.1 caps `children` at level 2 (a third level inherits level 2's).
  // Five level-0 branches from 6 % of the trunk up is what makes this a bush and
  // not a sapling: the crown starts at the ground, there is no bare stem.
  o.branch.children = { 0: 5, 1: 4, 2: 3 };
  o.branch.angle = { 1: 58, 2: 66, 3: 72 };
  o.branch.start = { 1: 0.06, 2: 0.28, 3: 0.4 };
  o.branch.taper = { 0: 0.7, 1: 0.7, 2: 0.7, 3: 0.7 };
  o.branch.twist = { 0: 0, 1: 0, 2: 0, 3: 0 };
  o.branch.gnarliness = { 0: 0.12, 1: 0.2, 2: 0.24, 3: 0.24 };
  o.branch.force.strength = 0.04;
  o.leaves.type = enums.leaf.Ash;
  o.leaves.billboard = enums.bill.Double;
  o.leaves.count = preset.leaves;
  o.leaves.start = 0.05;
  o.leaves.size = preset.leafSize;
  o.leaves.sizeVariance = 0.5;
  o.leaves.alphaTest = 0.5;
  o.trellis.enabled = false;
}

/** Wrap what a loader built into the asset record the shrub system consumes, and
 * own the teardown. ONE implementation for both shrub loaders (v1 and the ez-tree
 * v2 one), so the atlas, the counters and the dispose list cannot drift apart.
 * `ownedTextures` lists what the loader created itself and must free; a texture the
 * library owns (the v1 sprite, which lives inside ez-tree 1.1's material) is not
 * in it. */
export function packBushAssets(
  variants: BushVariant[],
  leafByVariant: readonly THREE.Texture[],
  atlas: THREE.Texture,
  ownedTextures: readonly THREE.Texture[] = []
): BushAssets {
  return {
    variants,
    leaf: leafByVariant[0]!,
    leafByVariant,
    atlas,
    trisMesh: variants.reduce((s, v) => s + v.trisMesh, 0),
    trisCard: variants.length * 4,
    dispose() {
      for (const v of variants) {
        v.mesh.dispose();
        v.card.dispose();
      }
      atlas.dispose();
      for (const t of ownedTextures) t.dispose();
    }
  };
}

/** Build the four variants and their atlas. Resolves once the leaf texture has
 * actually decoded, so the bake is never taken of an empty image.
 * TE1: this is the INVENTED v1 shrub (three hand-written parameter blocks on
 * ez-tree 1.1), kept one URL away at `?ezv1=1` per the brief. `loadBushAssets`
 * picks between it and the shipped presets. */
/** The shrub assets of the INVENTED v1 path; `bushSystem` picks between this and
 * `loadEzBushAssets` (the shipped presets). Exported for that dispatcher. */
export async function loadV1BushAssets(renderer: THREE.WebGLRenderer): Promise<BushAssets> {
  // EXCEPTION to static imports, on purpose: this bundle is 4 MB of embedded
  // textures decoded at module-evaluation time, so it is the app's only deferred
  // chunk - the literal specifier still code-splits it at build time.
  const { Tree, BarkType, LeafType, Billboard } = await import('@dgreenheck/ez-tree');
  const variants: BushVariant[] = [];
  let leaf: THREE.Texture | null = null;

  for (const preset of PRESETS) {
    const tree = new Tree();
    applyBushPreset(tree.options, preset, { bark: BarkType, leaf: LeafType, bill: Billboard });
    tree.generate();

    const branchGeo = tree.branchesMesh.geometry;
    const leafGeo = tree.leavesMesh.geometry;
    const mesh = mergeParts([
      { geo: branchGeo, part: 0 },
      { geo: leafGeo, part: 1 }
    ]);
    branchGeo.dispose();
    leafGeo.dispose();
    const box = mesh.boundingBox!;
    const tris = (mesh.index?.count ?? 0) / 3;
    variants.push({
      name: preset.name,
      mesh,
      card: cardGeometry(box, variants.length * 2, PRESETS.length * 2),
      heightM: box.max.y,
      acrossM: Math.max(box.max.x - box.min.x, box.max.z - box.min.z),
      trisMesh: tris
    });
    if (!leaf) {
      const lm = tree.leavesMesh.material as THREE.MeshPhongMaterial;
      const map = lm.map;
      if (!map) throw new Error('ez-tree gave the leaves no alpha texture');
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = renderer.capabilities.getMaxAnisotropy();
      leaf = map;
    }
  }

  // ez-tree's data-URL textures decode on a later task: sampling one with no image
  // binds three's empty texture (alpha 0) and this plant is alpha-CUTOUT at 0.5 -
  // every pixel discarded, the atlas bakes empty (the V1a symptom). Wait for the
  // decode; fail loudly, so the reason lands in Params.bush, not in a silent nothing.
  if (!leaf) throw new Error('ez-tree gave the leaves no alpha texture');
  await waitForImage(leaf);

  // One sprite repeated: the v1 shrubs are all ez-tree 1.1's Ash leaf. It is NOT
  // in `ownedTextures` - the library's material owns it.
  return packBushAssets(variants, variants.map(() => leaf),
    bakeAtlas(renderer, variants, variants.map(() => leaf)));
}
