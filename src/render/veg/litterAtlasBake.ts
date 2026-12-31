/* litterAtlasBake.ts - RL3 CP3.3: the litter atlas, baked ONCE at boot (docs/realism/
 * R3_ground.md CP3.3, Recipe H).
 * Purpose: 16 cards - 6 twigs, 6 dead leaves, 4 pebbles - rendered unlit into a 1024²
 * RGBA8 plate, 4x4 cells of 256 px, albedo in RGB and coverage in A. CP3.4 places them;
 * tonight nothing draws them yet, which is why the plate is the review picture.
 * Inputs: the renderer, and optionally the leaf alpha texture ez-tree generated for the
 * shrubs (`bushAssets` already waits for it to decode) - the leaf SHAPE is ez-tree's leaf
 * texture generator's, the brown tones are the card's vertex colour.
 * Outputs: `LitterAtlas` - the texture, one mean colour per cell (Recipe H7: what the far
 * hand-over will draw instead of the card), the ms the bake took, and the card count.
 * Invariants:
 * - REAL ONLY. The caller gates on `realOn()`, so a live boot bakes nothing, spends no ms
 *   and uploads no texture: the shipped frame cannot move.
 * - ONE pass, not sixteen. The first version followed Recipe H4 literally - a viewport, a
 *   scissor and a `render()` per cell - and cost 47 ms of its 55 ms budget on those 16 calls
 *   (three.js re-binds, re-uploads and re-draws per `render()`, and the geometry build is
 *   only half of it). Every card now sits at its cell's position in ONE scene under ONE
 *   orthographic camera that spans the plate, so the bake is two draws (solid, cut-out), one
 *   clear, no viewport and no scissor. It also makes the plate's texel density CONSTANT -
 *   850 px/m everywhere, so no card can mip sharper than its neighbour.
 * - Recipe H state discipline: the render target, clear colour/alpha and tone mapping are
 *   saved and restored, because this runs on the live renderer in the middle of boot and a
 *   leaked clear colour is a wrong-looking frame, not a crash.
 * - `NoToneMapping` for the whole bake: albedo must land LINEAR. Baking through ACES would
 *   store a curve inside an albedo, and the lit pass would curve it a second time.
 * - Determinism: the shapes come from `core/rng.ts` only, so the plate is identical on every
 *   boot and every plate taken of it (`?dbg=litteratlas`).
 * How to change safely: the cell layout is `litterShapes.cellFor`, which CP3.4 addresses by
 * the same index - never reorder the cards. The budget is 30 ms and the boot line prints the
 * split; if it crosses, the levers are the tube rings and the icosahedron subdivision in
 * `litterShapes` (shapes), or the number of cards - NOT the plate size, which is the
 * density contract. */
import * as THREE from 'three';

import { realOn } from '../../config/realism';
import { U } from '../shared/uniforms';
import {
  LITTER_ATLAS_PX, LITTER_CARDS, LITTER_CELL_PX, LITTER_CELL_HALF_M, LITTER_GRID,
  cellFor, cardGeometry, kindOf
} from './litterShapes';

export interface LitterAtlas {
  texture: THREE.Texture;
  /** One linear RGB mean per cell, from a 4x4 read back at the cell centre (Recipe H7). */
  means: THREE.Color[];
  ms: number;
  /** Where the ms went: building the 16 shapes, drawing them, then the means pass and its
   * one readback. The split is in the boot line because the three halves have different
   * levers (shape detail, draw count, readback size) and one number invites guessing at
   * the wrong one. */
  shapeMs: number;
  drawMs: number;
  meanMs: number;
  cards: number;
  cellPx: number;
  dispose(): void;
}

/** The bake program: unlit vertex colour out, coverage 1 - or the leaf's alpha cut to a
 * hard 0/1, because the atlas stores COVERAGE, not a soft blend, and CP3.4 will draw these
 * as cutout decals where a half-covered texel is a halo. */
const BAKE_VERT = /* glsl */ `
varying vec3 vColor;
varying vec2 vUv;
void main() {
  vColor = color;
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const BAKE_FRAG = /* glsl */ `
uniform sampler2D uLeaf;
uniform float uUseLeaf;
varying vec3 vColor;
varying vec2 vUv;
void main() {
  float cover = 1.0;
  if (uUseLeaf > 0.5) {
    cover = texture2D(uLeaf, vUv).a > 0.5 ? 1.0 : 0.0;
    if (cover < 0.5) discard;
  }
  gl_FragColor = vec4(vColor, cover);
}`;

/** One bake material. TWO instances exist for the whole bake - the solid one (twigs,
 * pebbles) and the leaf cut-out - because the plate is drawn in two passes and every extra
 * `render()` is a full re-bind of the shared renderer, which is what the per-cell version
 * of this file paid 47 ms for. */
function bakeMaterial(leaf: THREE.Texture | null, useLeaf: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: BAKE_VERT,
    fragmentShader: BAKE_FRAG,
    uniforms: { uLeaf: { value: leaf }, uUseLeaf: { value: useLeaf } },
    vertexColors: true
  });
}

/** The camera over the whole plate: straight down, 4 cells wide, so one texel is always the
 * same 1.18 mm of ground whatever the card is (`litterShapes.frameExtentM` says why). */
function bakeCamera(half: number): THREE.OrthographicCamera {
  const cam = new THREE.OrthographicCamera(-half, half, half, -half, 0.001, 4);
  cam.position.set(0, 2, 0);
  cam.up.set(0, 0, -1); // the cards lie flat in XZ; this is what makes screen +Y point -Z
  cam.lookAt(0, 0, 0);
  return cam;
}

/** Where a card's cell sits in the bake scene's world, for one camera spanning the plate.
 * The camera looks down -Y with up = -Z, so screen +X is world +X and screen +Y is world -Z;
 * `cellFor` is GL-style (row 0 at the bottom), which is the same origin the plate's texels
 * have, so the mapping is the camera's own ndc range. */
function cellWorldCentre(index: number, camHalf: number): THREE.Vector3 {
  const { x, y } = cellFor(index);
  const nx = ((x + LITTER_CELL_PX / 2) / LITTER_ATLAS_PX) * 2 - 1;
  const ny = ((y + LITTER_CELL_PX / 2) / LITTER_ATLAS_PX) * 2 - 1;
  return new THREE.Vector3(nx * camHalf, 0, -ny * camHalf);
}

/* The means pass: a 16x16 plate whose texel (col,row) is the average of the 4x4 texels at
 * the centre of card (col,row). Reading THAT back is 1 KB, and one glReadPixels is the only
 * stall in the bake - reading the 1024² plate itself (4 MB, the shape Recipe H7 sketches)
 * measured 40 ms of the 65 ms boot bake, because a big readback waits for the whole GPU
 * queue and does it once per call, not once per byte. */
const MEANS_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0); // the quad is already in clip space
}`;

const MEANS_FRAG = /* glsl */ `
uniform sampler2D uAtlas;
uniform float uGrid;
varying vec2 vUv;
void main() {
  // One texel per card: the centre of its cell, four taps around it (the centre of a card
  // is its body; the rim is antialiasing and would drag every mean toward black).
  vec2 cell = (floor(vUv * uGrid) + 0.5) / uGrid;
  vec2 t = vec2(1.0 / (uGrid * 256.0)); // one texel of the plate, in uv (explicit vec2 ctor)
  vec4 s = texture2D(uAtlas, cell + vec2(-t.x, -t.y))
         + texture2D(uAtlas, cell + vec2(t.x, -t.y))
         + texture2D(uAtlas, cell + vec2(-t.x, t.y))
         + texture2D(uAtlas, cell + vec2(t.x, t.y));
  gl_FragColor = s * 0.25;
}`;

/** One 1 KB readback: the mean colour of every card, in cell order. */
function cellMeans(
  renderer: THREE.WebGLRenderer,
  atlas: THREE.WebGLRenderTarget,
  target: THREE.WebGLRenderTarget
): THREE.Color[] {
  const mat = new THREE.ShaderMaterial({
    vertexShader: MEANS_VERT,
    fragmentShader: MEANS_FRAG,
    uniforms: { uAtlas: { value: atlas.texture }, uGrid: { value: LITTER_GRID } },
    depthTest: false,
    depthWrite: false
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  const scene = new THREE.Scene();
  scene.add(quad);
  const cam = new THREE.Camera(); // clip-space quad: no transform to set up
  renderer.setRenderTarget(target);
  renderer.clear();
  renderer.render(scene, cam);
  const buf = new Uint8Array(LITTER_CARDS * 4);
  renderer.readRenderTargetPixels(target, 0, 0, LITTER_GRID, LITTER_GRID, buf);
  mat.dispose();
  quad.geometry.dispose();
  const means: THREE.Color[] = [];
  for (let i = 0; i < LITTER_CARDS; i++) {
    const px = (Math.floor(i / LITTER_GRID) * LITTER_GRID + (i % LITTER_GRID)) * 4;
    means.push(new THREE.Color(
      (buf[px] ?? 0) / 255, (buf[px + 1] ?? 0) / 255, (buf[px + 2] ?? 0) / 255
    ));
  }
  return means;
}

/** The two plates the bake writes: the RGBA8 atlas (depth for the card draws, mipmaps and
 * anisotropy because CP3.4 will read it from a distance - Recipe H3), and the 4x4 means
 * plate. Its own function because `bakeLitterAtlas` is at the structure_check fn cap. */
function makeAtlasTargets(renderer: THREE.WebGLRenderer): {
  atlas: THREE.WebGLRenderTarget;
  means: THREE.WebGLRenderTarget;
} {
  const atlas = new THREE.WebGLRenderTarget(LITTER_ATLAS_PX, LITTER_ATLAS_PX, {
    type: THREE.UnsignedByteType,
    depthBuffer: true,
    stencilBuffer: false
  });
  atlas.texture.minFilter = THREE.LinearMipmapLinearFilter;
  atlas.texture.magFilter = THREE.LinearFilter;
  atlas.texture.generateMipmaps = true;
  atlas.texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  atlas.texture.colorSpace = THREE.NoColorSpace; // albedo, linear
  return {
    atlas,
    means: new THREE.WebGLRenderTarget(LITTER_GRID, LITTER_GRID, {
      type: THREE.UnsignedByteType, depthBuffer: false, stencilBuffer: false
    })
  };
}

/** The whole plate: build 16 cards, draw them twice, read the means once. */
export function bakeLitterAtlas(
  renderer: THREE.WebGLRenderer,
  leaf: THREE.Texture | null = null
): LitterAtlas {
  const t0 = performance.now();
  const { atlas: rt, means: meansRT } = makeAtlasTargets(renderer);

  // Recipe H2: save what the bake is about to move on the shared renderer.
  const oldRT = renderer.getRenderTarget();
  const oldClear = renderer.getClearColor(new THREE.Color());
  const oldAlpha = renderer.getClearAlpha();
  const oldTone = renderer.toneMapping;
  const oldAutoClear = renderer.autoClear;
  renderer.toneMapping = THREE.NoToneMapping; // albedo stays LINEAR (Recipe H2)
  /* THE BUG THIS LINE IS THE FIX FOR: three's `autoClear` is true, so a SECOND `render()`
   * into the same target clears the first one out - the plate came back with only the leaf
   * cells on it and every twig and pebble gone. The bake clears the plate ONCE itself, so
   * auto-clearing is both wrong and the whole of the cost. */
  renderer.autoClear = false;
  renderer.setRenderTarget(rt);
  renderer.setClearColor(0x000000, 0); // coverage 0 outside every card
  renderer.clear(); // once - the cards cannot overlap, so one clear covers the plate

  const solid = bakeMaterial(null, 0);
  const cutout = bakeMaterial(leaf, 1);
  const solidScene = new THREE.Scene();
  const leafScene = new THREE.Scene();
  const camHalf = LITTER_CELL_HALF_M * LITTER_GRID;
  const geos: THREE.BufferGeometry[] = [];
  for (let i = 0; i < LITTER_CARDS; i++) {
    const geo = cardGeometry(i);
    geos.push(geo);
    const isLeaf = kindOf(i) === 'leaf' && leaf !== null;
    const mesh = new THREE.Mesh(geo, isLeaf ? cutout : solid);
    mesh.position.copy(cellWorldCentre(i, camHalf));
    (isLeaf ? leafScene : solidScene).add(mesh);
  }
  const tShapes = performance.now();
  const cam = bakeCamera(camHalf);
  renderer.render(solidScene, cam);
  if (leafScene.children.length > 0) renderer.render(leafScene, cam);
  const tDraw = performance.now();
  const means = cellMeans(renderer, rt, meansRT);
  const tMeans = performance.now();

  // Recipe H5: put the renderer back exactly as it was found.
  renderer.setRenderTarget(oldRT);
  renderer.setClearColor(oldClear, oldAlpha);
  renderer.toneMapping = oldTone;
  renderer.autoClear = oldAutoClear;
  for (const g of geos) g.dispose();
  solid.dispose();
  cutout.dispose();
  meansRT.dispose();

  const ms = performance.now() - t0;
  return {
    texture: rt.texture, means, ms,
    shapeMs: tShapes - t0, drawMs: tDraw - tShapes, meanMs: tMeans - tDraw,
    cards: LITTER_CARDS, cellPx: LITTER_CELL_PX, dispose: () => rt.dispose() };
}

/* ---- the boot arm ------------------------------------------------------------- */

let armed: LitterAtlas | null = null;

/** The plate, or null on a live boot. CP3.4's placement reads this; the debug view reads
 * `U.uLitterAtlas`, which is the same texture. */
export function litterAtlas(): LitterAtlas | null {
  return armed;
}

/** Boot entry, REAL ONLY (planner 04:25: "live never bakes it - gate the bake on `realOn()`
 * so live boot ms and pixels are unchanged"). Called from `bushSystem`'s loader because the
 * leaf cards want the shrub leaf silhouette, and that texture only exists - and has only
 * decoded - once `loadBushAssets` resolves. Idempotent. */
export function armLitterAtlas(renderer: THREE.WebGLRenderer, leaf: THREE.Texture | null): LitterAtlas | null {
  if (armed) return armed;
  if (!realOn()) return null;
  const a = bakeLitterAtlas(renderer, leaf);
  U.uLitterAtlas.value = a.texture;
  armed = a;
  // The number CP3.3 is gated on (< 30 ms) and the one the 3060 boot log is read from.
  console.info(`[litterAtlas] baked ${a.cards} cells of ${a.cellPx} px in ${a.ms.toFixed(2)} ms`
    + ` (shapes ${a.shapeMs.toFixed(2)}, draw ${a.drawMs.toFixed(2)}, `
    + `means ${a.meanMs.toFixed(2)})`);
  return a;
}
