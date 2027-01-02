/* ptImpostorBake.ts - PT.8c: runtime-bake the PT oak's far impostor atlas.
 * Purpose: the far field must never load an SC oak pack in PT mode (user directive:
 * "impostor old oak still show... remove it completely"). A procedural species gets
 * a procedural impostor: the PT L0 tree (wind OFF, yaw 0) is rendered at boot into
 * the LEGACY hemi-oct atlas layout (bakePackAtlas's fallback path: 8x8 frames,
 * map A premultiplied albedo + coverage, map B vec3 normal + aux depth - the
 * BAKE_PASS 1/2/3 layout the blend material reads, PT.8g),
 * and handed to mountFieldImpostor as a LoadedPack-shaped object. No pack files.
 * Inputs: the WebGPU renderer, the built PT L0/l2 geometries + wire maps (ptBuild).
 * Outputs: a LoadedPack (meta + RT textures + L2 wood for woodBaseRadius) or null
 * on failure (the caller falls back to the file pack - never a broken field).
 * Invariants: the bake reproduces bakePackAtlas exactly where it matters - same
 * frame dirs (hemiOct frameDir/frameBasis), same pivot (bbox centre ->
 * (0, R*0.9, 0)), same depth encoding (hs clamped [0,1], legacy), single-sample
 * RTs cleared to transparent black (the MSAA resolve readback throws in three's
 * WebGPU copy path, PT.8c probe). TWO WebGPU divergences from renderFrames
 * (planner H1/H4, verified in three r186): WebGPUBackend.clear() IGNORES the
 * scissor, so the per-cell clear in renderFrames wipes the whole atlas every
 * frame (only the last cell survived) - this bake clears ONCE per target and
 * draws every cell under scissor+viewport with autoClear off; and an RT with
 * generateMipmaps=true re-mints the chain after EVERY render, so mips are
 * built once after the loop. The tree is
 * baked at the 25 m reference height (the runtime scale chain expects it:
 * worldH = 25 * treeScale(0.48) * recordScale = 12 m at scale 1).
 * How to change safely: the vec3/aux encodings are shared with the runtime
 * blend shader (impostorBlendTsl) and tree.frag's BAKE_PASS - change both.
 * TSL node materials only (onBeforeCompile does not exist
 * on WebGPU); the GLSL bake in bakePackAtlas cannot run on this renderer. */
import { pageSearch } from '../../core/pageSearch';
import * as THREE from 'three';
import { forgetDraws } from '../../render/shared/forgetDraws';
import { MeshBasicNodeMaterial, type Node } from 'three/webgpu';
import * as T from 'three/tsl';
import { atlasPng } from '../../render/veg/pack/bakePackAtlas';
import { frameDir, frameBasis } from '../../render/veg/pack/hemiOct';
import { coverageThresholds } from '../../render/veg/pack/coverageThresholds';
import { saveRendererState, restoreRendererState } from '../../render/shared/rendererState';
import type { LoadedPack } from '../../render/veg/pack/packLoader';
import { IMPOSTOR_BAKE } from '../../config/impostorBake';
import type { PtLod, PtWireMaps } from './ptBuild';
import { ptMapTexture } from './ptMaterials';

const GRID = 8;
// 256 px cells (vs the file packs' 320): the whole 2048^2 atlas renders +
// reads back inside the 400 ms boot budget on the 3060 (PT.8c gate; the 320
// layout measured 464 ms). The runtime reads px/grid from pack meta.
const CELL = 256;
const REF_H = 25; // runtime scale-chain reference height (packs bake at 25 m)
const COV_SUB = 4; // covThr measured on a 1/4-res alpha subsample (budget)

const vN = T.varying(T.vec3(), 'vPtN') as unknown as Node<'vec3'>;
const uFrame = T.uniform(new THREE.Vector3(0, 1, 0));
const uRadius = T.uniform(15);

/** Frame depth hs = 1.05 - t/R clamped [0,1] (tree.frag BAKE_PASS 3's b channel;
 * the march bake's depth used the same value). */
function hsNode() {
  const hs = T.float(1.05).sub(T.positionView.z.negate().div(uRadius));
  return T.clamp(hs, 0, 1);
}

/** PT.8g vec3 normal pass (tree.frag BAKE_PASS 2): the shading normal flipped
 * toward the frame, stored plain n*0.5+0.5 - mips average it linearly and the
 * shortened length is the leaf spread the blend relight reads. Replaces the
 * PT.8c oct pass: with normalEnc 'vec3' the runtime picks the 3-view blend
 * material (one parallax step) instead of the 40-step march, which PT.8f
 * profiled as the 8c step's GPU cost (SC vec3 packs always took blend). */
function vec3NormalNode() {
  return T.Fn(() => {
    const nIn = T.normalize(vN);
    const n = T.select(T.dot(nIn, uFrame).lessThan(0), nIn.negate(), nIn);
    return T.vec4(n.mul(0.5).add(0.5), T.float(1));
  })();
}

/** PT.8g aux pass (tree.frag BAKE_PASS 3): r = crown depth shadeTree reads,
 * g = leaf flag, b = frame depth hs, a = coverage. PT has no crown-depth
 * attribute, so r is the flat mid value 0.5 (the relight's depth term becomes
 * a constant crown tint instead of a gradient - accepted PT.8g trade). */
function auxNode(leaf: boolean) {
  return T.Fn(() => T.vec4(T.float(0.5), T.float(leaf ? 1 : 0), hsNode(), T.float(1)))();
}

/**
 * Per-mip coverage cut from a 1/COV_SUB-res alpha subsample of the albedo atlas
 * (exact thresholds on the full readback cost more than the bake budget; the cut
 * is soft). Sub-mip l maps to full-atlas mip l+2, hence the level shift.
 */
/** WebGPU r186 readback: no buffer argument — the promise resolves with the pixel
 * array (passing a Uint8Array is read as textureIndex and throws WeakMap-key
 * errors in copyTextureToBuffer). The WebGLRenderer .d.ts still declares the
 * old buffer form, hence the structural cast. */
function readPixels(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget,
  width: number, height: number): Promise<Uint8Array> {
  const reader = renderer as unknown as {
    readRenderTargetPixelsAsync(rt: THREE.WebGLRenderTarget, x: number, y: number,
      w: number, h: number): Promise<Uint8Array>;
  };
  return reader.readRenderTargetPixelsAsync(target, 0, 0, width, height);
}

async function subsampledCovThr(renderer: THREE.WebGLRenderer, targetA: THREE.WebGLRenderTarget,
  width: number, height: number): Promise<number[]> {
  const px = await readPixels(renderer, targetA, width, height);
  const subW = width / COV_SUB, subH = height / COV_SUB;
  const sub = new Uint8Array(subW * subH * 4);
  for (let y = 0; y < subH; y++) for (let x = 0; x < subW; x++) {
    const si = ((y * COV_SUB) * width + x * COV_SUB) * 4, di = (y * subW + x) * 4;
    sub[di + 3] = px[si + 3]!;
  }
  const subThr = coverageThresholds(sub, subW, subH, IMPOSTOR_BAKE.coverageRef, IMPOSTOR_BAKE.coverageLevels);
  const covThr: number[] = [];
  for (let l = 0; l < IMPOSTOR_BAKE.coverageLevels; l++) {
    covThr.push(l < 2 ? IMPOSTOR_BAKE.coverageRef : (subThr[l - 2] ?? subThr[subThr.length - 1] ?? IMPOSTOR_BAKE.coverageRef));
  }
  return covThr;
}

/** Draw the hemi-oct frames from number `from` on into their cells of the bound target until the clock reads
 * `until`; returns the next frame to draw (H1 loop: the caller cleared once; no per-cell clear). On WebGPU a render target's
 * viewport/scissor come from target.viewport/scissor (renderer.setViewport
 * only moves the canvas), so the cell rect is set on the target itself. */
function renderAtlasFrames(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget,
  scene: THREE.Scene, cam: THREE.OrthographicCamera, centre: THREE.Vector3, dist: number, cell: number, from: number, until: number): number {
  for (let fi = from; fi < GRID * GRID; fi++) {
    if (performance.now() >= until) return fi;
    const gx = fi % GRID, gy = Math.floor(fi / GRID);
    const f = frameDir(gx, gy, GRID);
    cam.position.copy(centre).addScaledVector(f, dist);
    cam.up.copy(frameBasis(f).u);
    cam.lookAt(centre); cam.updateMatrixWorld();
    uFrame.value.copy(f);
    target.viewport.set(gx * cell, gy * cell, cell, cell);
    target.scissor.copy(target.viewport);
    target.scissorTest = true;
    renderer.render(scene, cam);
  }
  target.viewport.set(0, 0, target.width, target.height);
  target.scissorTest = false;
  return GRID * GRID;
}

/** Assemble the LoadedPack-shaped object mountFieldImpostor consumes. */
function makePack(lods: readonly PtLod[], bounds: [number, number, number, number, number, number],
  covThr: number[], albedo: THREE.Texture, normal: THREE.Texture, aux: THREE.Texture,
  refH: number, kind: string, radius: number, ptOrm: [number, number] | null, cell: number): LoadedPack {
  // covThr + normalEnc ride in meta.atlas at runtime (impostorInstances reads
  // them: vec3 picks the blend material); the declared shape lacks both.
  // PT.8g: neutral crownLook (the oak-lab defaults washed PT crowns pale lime
  // under the blend relight - heroCrownSun/heroBack terms tuned for SC albedo).
  // uLeafAo 1/1 + uLabCrown 0 + thickness 0 reduce impShadeSpread to plain
  // hemiLambert + wrap/transmit, the march look the PT.8c shots matched.
  const crownLook = { uLeafAo: [1, 1], uLabCrown: [0, 0, 0, 0], uHero: [1, 0, 0, 1], uHeroTint: [1, 1, 1], uLeaf3d: [0, 0, 0, 0] };
  const atlas = { url: '', normalUrl: '', frames: GRID * GRID, px: cell, grid: GRID, format: 'rgba8' as const, covThr, normalEnc: 'vec3' as const, crownLook,
    // user 12-18: a PT TREE pack relights with the PT leaf mesh maths (impostorPtLight.ts)
    ...(ptOrm !== null ? { ptAo: ptOrm[0], ptRough: ptOrm[1] } : {}) };
  return {
    meta: {
      kind, variant: 0, kindClass: 'tree', height: refH, radius,
      bounds, lodScale: 1, cull: 0, texelScale: 1, parts: [],
      atlas: atlas as LoadedPack['meta']['atlas'],
      wind: { axes: 0, url: '' },
      leaves: { count: 0, l1Prefix: 0, l2Prefix: 0 },
      genHash: 'pt8c', pack: 'pt'
    },
    wood: lods[2]!.wood,
    leaves: { pos: new Float32Array(0), quat: new Float32Array(0), data: new Float32Array(0), count: 0 },
    albedo, normal, aux
  };
}

/** user 12-18: the leaf ORM's mean occlusion (r) over the leaf's opaque texels - the factor the
 *  PT mesh's aoMap puts on its hemisphere fill, and mean roughness (g), for the impostor's PT relight. */
function leafOrmMean(maps: PtWireMaps): [number, number] {
  const orm = maps.leaf.orm.data, alb = maps.leaf.albedo.data;
  let ao = 0, rough = 0, n = 0;
  for (let i = 0; i < orm.length; i += 4) if (alb[i + 3]! > 110) { ao += orm[i]!; rough += orm[i + 1]!; n++; }
  return n > 0 ? [ao / n / 255, rough / n / 255] : [1, 1];
}

/** H4: mint one texture's mip chain now (never per bake render). */
function buildMipsOnce(renderer: THREE.WebGLRenderer, tex: THREE.Texture): void {
  tex.generateMipmaps = true;
  try {
    (renderer as unknown as { backend: { textureUtils: { generateMipmaps(t: THREE.Texture): void } } })
      .backend.textureUtils.generateMipmaps(tex);
  } catch { /* first runtime sample re-mints via needsMips; bake stays valid */ }
}

/** The three pass materials + their source textures (H5: rgb against alpha 1,
 * binary coverage after alphaTest; bark alpha forced). */
function makeBakeMaterials(barkTex: THREE.Texture, leafTex: THREE.Texture) {
  const barkMap = T.texture(barkTex, T.uv()), leafMap = T.texture(leafTex, T.uv());
  const woodAlb = new MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  woodAlb.colorNode = T.Fn(() => {
    const c = barkMap;
    return T.vec4(c.rgb, T.float(1));
  })() as never;
  const leafGain = T.uniform(1);
  const leafAlb = new MeshBasicNodeMaterial({ alphaTest: 0.43, side: THREE.DoubleSide });
  leafAlb.colorNode = T.Fn(() => {
    const c = leafMap;
    // PT.8g: no x2 (that was tuned for the march look; the blend relight's
    // wrap/spec terms washed x2-clamped texels pale lime).
    // PT.10f: alpha MUST be the texture alpha, not forced 1 - alphaTest reads
    // this node's alpha, so forcing 1 disabled the discard and baked each
    // card quad's transparent padding as opaque black (whole-plant card/fern
    // species: giant black squares; tight shrub leaf cards hid it).
    return T.vec4(c.rgb.mul(T.vertexColor().rgb).mul(leafGain), c.a);
  })() as never;
  const normalMat = new MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  normalMat.positionNode = T.Fn(() => {
    (vN as Node<'vec3'> & { assign: (v: unknown) => void }).assign(T.attribute('normal', 'vec3'));
    return T.positionLocal;
  })() as never;
  normalMat.colorNode = vec3NormalNode() as never;
  const auxWood = new MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  auxWood.colorNode = auxNode(false) as never;
  const auxLeaf = new MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  auxLeaf.colorNode = auxNode(true) as never;
  return { barkMap, leafMap, leafGain, woodAlb, leafAlb, normalMat, auxWood, auxLeaf };
}
/** One material set for every bake: its shaders build once, each bake only points the two texture
 *  nodes at its own maps (safe: bakes run one after the other). */
let bakeMats: ReturnType<typeof makeBakeMaterials> | null = null;
/** three frees a shader with its last user, so the newest bake's meshes live until the next bake. */
let kept: THREE.Mesh[] = [];

/** A bake copy with only what the bake reads: one attribute layout = one pipeline for all plants. */
function bakeGeometry(src: THREE.BufferGeometry, scale: number): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setIndex(src.index);
  for (const name of ['position', 'normal', 'uv', 'color']) {
    const a = src.getAttribute(name);
    if (a) g.setAttribute(name, name === 'uv' || name === 'color' ? a : a.clone());
  }
  g.scale(scale, scale, scale);
  g.computeBoundingBox();
  return g;
}

export interface PtImpostorBakeResult {
  pack: LoadedPack;
  dispose(): void;
}

/** refH = bake height; cut = alpha cut of mips 0 and 1; cellPx = pixels per view (absent = CELL). */
export interface BakeOpts {
  refH?: number; kind?: string; radiusMinM?: number;
  cut?: readonly [number, number] | undefined; cellPx?: number | undefined;
  /** leaf brightness baked into the picture (woodMix.ts farGain) */
  leafGain?: number | undefined;
}

/** Work on a bake in one frame: behind the loading screen, and once the player sees the game, ms. */
const HURRY_MS = 250, SLICE_MS = 8;
/** Pause between two plants while the player watches, ms. */
const REST_MS = 400;
const sliceMs = (): number => document.getElementById('loader') ? HURRY_MS : SLICE_MS;
const frame = (): Promise<void> => new Promise((r) => { requestAnimationFrame(() => r()); });

let last: Promise<void> = Promise.resolve();
/** Bake the PT L0 atlas on the WebGPU renderer, a few views a frame, one plant drawn after the other (they
 * share their materials). Null on any failure. */
export function bakePtImpostor(renderer: THREE.WebGLRenderer, lods: readonly PtLod[], maps: PtWireMaps, heightM: number,
  opts: BakeOpts = {}): Promise<PtImpostorBakeResult | null> {
  const before = last;
  let drawn = (): void => undefined;
  last = new Promise((r) => { drawn = r; });
  const p = before.then(() => bakeNow(renderer, lods, maps, heightM, opts, drawn));
  p.then((r) => { if (!r) drawn(); }, drawn);
  return p;
}
async function bakeNow(renderer: THREE.WebGLRenderer,
  lods: readonly PtLod[], maps: PtWireMaps, heightM: number,
  opts: BakeOpts, drawn: () => void): Promise<PtImpostorBakeResult | null> {
  const t0 = performance.now();
  const REF = opts.refH ?? REF_H;
  const R = Math.max(REF * 0.6, opts.radiusMinM ?? 4);
  uRadius.value = R;
  const cell = opts.cellPx ?? CELL, W = GRID * cell, H = W;
  // Single-sample RTs: the 4x MSAA resolve readback throws in three's WebGPU
  // copyTextureToBuffer (WeakMap key error, PT.8c probe). Coverage still comes
  // from the alpha channel (binary at mip 0; covThr keeps mip coverage constant).
  // generateMipmaps stays false during the 128 frame renders (three would
  // re-mint the chain after every render - planner H4); one build after.
  const rtOpts = { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, samples: 0,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false } as const;
  const targetA = new THREE.WebGLRenderTarget(W, H, rtOpts);
  const targetB = new THREE.WebGLRenderTarget(W, H, rtOpts);
  const targetX = new THREE.WebGLRenderTarget(W, H, rtOpts);
  const k = REF / heightM;
  const woodSrc = bakeGeometry(lods[0]!.wood, k), leafSrc = bakeGeometry(lods[0]!.leaf, k);
  const bb = new THREE.Box3().union(woodSrc.boundingBox!).union(leafSrc.boundingBox!);
  const cen = bb.getCenter(new THREE.Vector3());
  const centre = new THREE.Vector3(0, R * 0.9, 0);
  const dx = -cen.x, dy = centre.y - cen.y, dz = -cen.z;
  woodSrc.translate(dx, dy, dz);
  leafSrc.translate(dx, dy, dz);

  const barkTex = ptMapTexture(maps.bark.albedo, true, true), leafTex = ptMapTexture(maps.leaf.albedo, true, false);
  bakeMats ??= makeBakeMaterials(barkTex, leafTex);
  const { woodAlb, leafAlb, normalMat, auxWood, auxLeaf } = bakeMats;
  bakeMats.barkMap.value = barkTex; bakeMats.leafMap.value = leafTex; bakeMats.leafGain.value = opts.leafGain ?? 1;

  const scene = new THREE.Scene();
  const woodMesh = new THREE.Mesh(woodSrc, woodAlb);
  const leafMesh = new THREE.Mesh(leafSrc, leafAlb);
  woodMesh.frustumCulled = leafMesh.frustumCulled = false;
  scene.add(woodMesh, leafMesh);
  // H2: top/bottom swapped vs the GL bake. A WebGPU RT stores row 0 = framebuffer
  // top, while the runtime's atlas UVs follow the file packs' GL convention
  // (uv.y=1 = tree top = last GPU row); rendering with the frustum flipped puts
  // the crown at those rows. (The ?ptBakeDump PNG then shows trees upside-down
  // - correct for this convention; the field is the real test.)
  const cam = new THREE.OrthographicCamera(-R * 1.05, R * 1.05, -R * 1.05, R * 1.05, 0.01, R * 1.05 + R * 1.5);
  const dist = R * 1.05;
  // The renderer's state goes back before every await: the game draws in between, and must not draw with the
  // bake's (nor a later bake save it as the game's). The pixel ratio is left alone: a target's viewport is
  // in its own pixels, and changing it re-allocates the canvas.
  let saved: ReturnType<typeof saveRendererState> | null = null;
  const borrow = (): void => { saved = saveRendererState(renderer); renderer.setClearColor(0x000000, 0); renderer.autoClear = false; };
  const giveBack = (): void => { if (saved) { restoreRendererState(renderer, saved); saved = null; } };
  try {
    // H1: WebGPUBackend.clear() ignores the scissor (whole-attachment loadOp), so
    // renderFrames' per-cell clear wiped every previous cell. Clear ONCE per
    // target, then draw all 64 cells under scissor+viewport with autoClear off.
    for (const [target, pass] of [[targetA, 0], [targetB, 1], [targetX, 2]] as const) {
      if (pass === 0) { woodMesh.material = woodAlb; leafMesh.material = leafAlb; }
      else if (pass === 1) { woodMesh.material = normalMat; leafMesh.material = normalMat; }
      else { woodMesh.material = auxWood; leafMesh.material = auxLeaf; }
      for (let next = 0; next < GRID * GRID;) {
        borrow();
        renderer.setRenderTarget(target);
        if (next === 0) renderer.clear(true, true, false);
        uRadius.value = R;
        next = renderAtlasFrames(renderer, target, scene, cam, centre, dist, cell, next, performance.now() + sliceMs());
        renderer.setRenderTarget(null);
        giveBack();
        if (sliceMs() === SLICE_MS) await frame();
      }
    }
    borrow();
    // H4: build each mip chain ONCE now (not per render).
    buildMipsOnce(renderer, targetA.texture);
    buildMipsOnce(renderer, targetB.texture);
    buildMipsOnce(renderer, targetX.texture);
    giveBack();
    // each finished plant brings meshes and pictures the card must take in: not all of them at once
    setTimeout(drawn, document.getElementById('loader') ? 0 : REST_MS);
    const covThr = await subsampledCovThr(renderer, targetA, W, H);
    // PT.8g: the blend's coverage cut discards fragments whose 3-view weighted
    // alpha falls under cut(lod); at grid 8 a near crown texel seen mainly by
    // one view weights ~0.33 against the 0.5 mip-0 cut and the crown vanished
    // (pale trunk-only ghosts at c1). The subsampled table's first levels are
    // lowered so near impostors keep their crowns; far mips unchanged.
    // ?ptCov=a,b (DIAGNOSTIC, user 12-18 "impostor too dense"): the mip-0/1 cuts.
    const covQ = new URLSearchParams(pageSearch()).get('ptCov')?.split(',').map(Number) ?? [];
    // user 12-18: 0.12/0.2 let every partial texel through - the crown read 1.09-1.16x the L2
    // mesh's coverage (flowerlab 30/60 m); 0.45/0.5 measured 1.01-1.03x. Ground packs keep the old.
    const [c0, c1] = opts.cut ?? ((opts.kind ?? 'ptOak') === 'ptOak' ? [0.45, 0.5] : [0.12, 0.2]);
    covThr[0] = Number.isFinite(covQ[0]) ? covQ[0]! : c0;
    if (covThr.length > 1) covThr[1] = Number.isFinite(covQ[1]) ? covQ[1]! : c1;
    // H3 probe: ?ptBakeDump=1 publishes both atlases as PNG data URLs for
    // fastshot --evalJs (rows are top-down on WebGPU: no atlasPng flip).
    if (new URLSearchParams(pageSearch()).get('ptBakeDump') === '1') {
      const pa = await readPixels(renderer, targetA, W, H);
      const pb = await readPixels(renderer, targetB, W, H);
      const px = await readPixels(renderer, targetX, W, H);
      (globalThis as unknown as { __ptBakeDump?: unknown }).__ptBakeDump =
        { a: atlasPng(pa, W, H, false), b: atlasPng(pb, W, H, false), x: atlasPng(px, W, H, false) };
    }
    const bounds: [number, number, number, number, number, number] =
      [bb.min.x, bb.min.y, bb.min.z, bb.max.x, bb.max.y, bb.max.z];
    const pack = makePack(lods, bounds, covThr, targetA.texture, targetB.texture, targetX.texture,
      REF, opts.kind ?? 'ptOak', R, (opts.kind ?? 'ptOak') === 'ptOak' ? leafOrmMean(maps) : null, cell);
    console.info(`[pt] impostor bake ${(performance.now() - t0).toFixed(0)} ms (${GRID}x${GRID}@${cell}, R=${R.toFixed(1)})`);
    return {
      pack,
      dispose(): void {
        targetA.dispose(); targetB.dispose(); targetX.dispose();
      }
    };
  } catch (e) {
    console.error('[pt] impostor bake FAILED', String((e as Error)?.stack ?? e).slice(0, 900));
    targetA.dispose(); targetB.dispose(); targetX.dispose();
    return null;
  } finally {
    giveBack();
    barkTex.dispose(); leafTex.dispose();
    forgetDraws(...kept);
    for (const m of kept) m.geometry.dispose();
    kept = [woodMesh, leafMesh];
  }
}
