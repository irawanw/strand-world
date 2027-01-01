/* textureNodeFastUpdate.ts - keep TSL texture samples off three's per-draw update path.
 * Purpose: three r186 TextureNode.sample(uv) replaces the uv on a clone made with the
 *   base's null uvNode, so the constructor's `updateMatrix = (uvNode === null)` rule
 *   leaves the clone with updateMatrix=true even though it has an explicit uv. setup()
 *   then builds a uv-matrix uniform for every sample site (an extra mat3 multiply in
 *   every fragment shader) and marks updateType OBJECT, so NodeFrame.updateNode() calls
 *   TextureNode.update() for every texture of every draw of every pass (main, shadow
 *   cascades, sea mirror and refraction) - about 100k calls per frame on the WebGPU
 *   scene, even though a sampled node reads neither the matrix nor its uniform.
 * Inputs: TextureNode.prototype; installTextureNodeFastUpdate({check}) patches it once.
 * Outputs: sample() drops updateMatrix for explicit-uv clones unless the texture opts
 *   out with userData.keepUvMatrix; setup()/build() register matrix-less nodes that own
 *   a flip-Y uniform (WGSLNodeBuilder.isFlipY() is false in r186, so normally none are
 *   registered) and force their updateType to NONE after the uv graph has built;
 *   refreshTextureFlips() refreshes registered flip uniforms once per frame from n.value
 *   (which follows referenceNode's base value); textureNodeFastStats() feeds
 *   __STRAND.info(). With check=true (?tncheck=1) three's per-object path stays alive
 *   for registered nodes and update() counts flip-class mismatches per draw.
 * Invariants: the same values reach the GPU (nodes that own a matrix uniform keep
 *   three's original update; flipOf mirrors TextureNode.update's exact expression); the
 *   patch is idempotent and a missing private field leaves three's behaviour intact.
 * How to change safely: on a three upgrade re-read TextureNode sample/setup/build/update
 *   and keep flipOf() in step with TextureNode.update. */
import { TextureNode } from 'three/webgpu';

interface TexLike {
  image?: unknown;
  flipY?: boolean;
  isRenderTargetTexture?: boolean;
  isFramebufferTexture?: boolean;
  isDepthTexture?: boolean;
  userData?: { keepUvMatrix?: boolean };
}

interface TexNodeInternals {
  value: TexLike;
  uvNode: unknown;
  updateMatrix: boolean;
  updateType: string;
  _matrixUniform: unknown;
  _flipYUniform: { value: boolean } | null;
  __tnFlip?: boolean;
  __tnLastTex?: TexLike;
  __tnFrameFlip?: boolean;
}

interface NodeFrameLike {
  material?: { name?: string } | null;
}

interface ProtoPatch {
  sample(this: TexNodeInternals, uv: unknown): TexNodeInternals;
  setup(this: TexNodeInternals, builder: unknown): unknown;
  build(this: TexNodeInternals, builder: unknown, output?: unknown): unknown;
  update(this: TexNodeInternals, frame?: NodeFrameLike): void;
}

let installed = false;
let checkMode = false;
/** Weakly held: a node goes with its material. */
const flipNodes = new Set<WeakRef<TexNodeInternals>>(), flipRefs = new WeakMap<TexNodeInternals, WeakRef<TexNodeInternals>>();
function keepFlip(n: TexNodeInternals): void {
  if (flipRefs.has(n)) return;
  const r = new WeakRef(n);
  flipRefs.set(n, r); flipNodes.add(r);
}
const mismatchMaterials: string[] = [];
let tnMismatch = 0;
let lastRefreshMs = 0;

/** three's exact flip-class expression from TextureNode.update. */
function flipOf(t: TexLike): boolean {
  return (typeof ImageBitmap !== 'undefined' && t.image instanceof ImageBitmap && t.flipY === true) ||
    t.isRenderTargetTexture === true || t.isFramebufferTexture === true || t.isDepthTexture === true;
}

/** Refresh the cached flip-Y uniform when the node's current texture changed.
 *  n.value follows referenceNode, so a per-draw bag swap on the base is seen here. */
function refreshFlip(n: TexNodeInternals): void {
  const t = n.value;
  if (n.__tnLastTex !== t) {
    n.__tnLastTex = t;
    const flip = flipOf(t);
    n.__tnFrameFlip = flip;
    if (n._flipYUniform !== null) n._flipYUniform.value = flip;
  }
}

function builderFlips(b: unknown): boolean {
  const fn = (b as { isFlipY?: () => boolean } | null)?.isFlipY;
  return typeof fn === 'function' && fn.call(b) === true;
}

/** Refresh every registered flip-Y uniform once per frame, before any render pass. */
export function refreshTextureFlips(): void {
  if (flipNodes.size === 0) {
    lastRefreshMs = 0;
    return;
  }
  const t0 = performance.now();
  for (const r of flipNodes) { const n = r.deref(); if (n) refreshFlip(n); else flipNodes.delete(r); }
  lastRefreshMs = performance.now() - t0;
}

/** Debug counters exposed through __STRAND.info(); the mismatch count gates ?tncheck=1. */
export function textureNodeFastStats(): {
  tnMismatch: number;
  tnRefreshMs: number;
  tnFlipNodes: number;
  tnMismatchMaterials: string[];
} {
  return {
    tnMismatch,
    tnRefreshMs: +lastRefreshMs.toFixed(4),
    tnFlipNodes: flipNodes.size,
    tnMismatchMaterials: mismatchMaterials.slice()
  };
}

export function installTextureNodeFastUpdate(opts?: { check?: boolean }): void {
  if (installed) return;
  installed = true;
  checkMode = opts?.check === true;
  const proto = TextureNode.prototype as unknown as ProtoPatch;
  if (typeof proto.sample !== 'function' || typeof proto.setup !== 'function' ||
      typeof proto.build !== 'function' || typeof proto.update !== 'function') return;

  // 1. sample(uv): an explicit uv means the uv-matrix path is unused. Keep the matrix
  //    only for textures that opt out (repeat/offset/rotation read through .sample()).
  const origSample = proto.sample;
  proto.sample = function sampleFastUv(this: TexNodeInternals, uv: unknown): TexNodeInternals {
    const n = origSample.call(this, uv);
    if (n.value?.userData?.keepUvMatrix !== true) n.updateMatrix = false;
    return n;
  };

  // 2. setup(): a matrix-less node that owns (or will own) a flip-Y uniform keeps its
  //    flip refreshed per frame instead of per draw. updateType is corrected after the
  //    uv graph has built (build wrapper below), because TextureNode.setup's uv node is
  //    built lazily as a child and rewrites updateType during that build.
  const origSetup = proto.setup;
  proto.setup = function setupFastFlip(this: TexNodeInternals, builder: unknown): unknown {
    if (this.value?.userData?.keepUvMatrix === true) this.updateMatrix = true;
    const result = origSetup.call(this, builder);
    const noMatrix = this._matrixUniform === null && this.updateMatrix === false;
    if (noMatrix && (this._flipYUniform !== null || builderFlips(builder))) {
      if (this.__tnFlip !== true) {
        this.__tnFlip = true;
        keepFlip(this);
      }
    }
    return result;
  };

  const origBuild = proto.build;
  proto.build = function buildFastFlip(this: TexNodeInternals, builder: unknown, output?: unknown): unknown {
    const result = origBuild.call(this, builder, output);
    if (this.__tnFlip === true) {
      if (!checkMode && this._matrixUniform === null) this.updateType = 'none';
      refreshFlip(this);
    }
    return result;
  };

  // 3. update(): nodes with a matrix uniform keep three's original update unchanged.
  const original = proto.update;
  proto.update = function fastUpdate(this: TexNodeInternals, frame?: NodeFrameLike): void {
    if (!('_matrixUniform' in this) || this._matrixUniform !== null) {
      original.call(this, frame);
      return;
    }
    const f = this._flipYUniform;
    if (f === null) return;
    if (checkMode && this.__tnFlip === true) {
      const actual = flipOf(this.value);
      if (actual !== this.__tnFrameFlip) {
        tnMismatch++;
        const name = frame?.material?.name || '(unnamed)';
        if (!mismatchMaterials.includes(name) && mismatchMaterials.length < 12) mismatchMaterials.push(name);
      }
      original.call(this, frame);
      return;
    }
    f.value = flipOf(this.value);
  };
}
