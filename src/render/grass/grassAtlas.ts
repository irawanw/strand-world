/* grassAtlas.ts - the two float16 atlases that carry the ground under
 * every grass patch: one block (gridN x gridN texels) per live patch.
 * Purpose: the vertex shader needs the DRAWN height (three R2 cut channels),
 *   this kind's density and the ground's own albedo at each blade, and it needs
 *   them for up to `atlasBlocks` patches at once. Per-vertex attributes would be
 *   9 fetches-worth of data copied every rebuild; an atlas is one small texture
 *   the CPU fills once per patch and the GPU bilinear-samples for free.
 * Layout: RGBA16F, blocks laid out `blocksPerRow` to a row, block origin in
 *   texels = (slot % cols, slot / cols) * gridN. Atlas A is
 *   (hFull-base, hMid-base, hLow-base, grass density); atlas B is
 *   (r, g, b, moss density) - the two kinds therefore share one block per patch
 *   and one draw, and the patch's block index is the only per-patch number the
 *   GPU needs beyond its corner.
 * Inputs: `GrassPatch` blocks from world/scatter/grass.buildPatch.
 * Outputs: two DataTextures, a slot allocator, and `flush()` which raises
 *   needsUpdate once per rebuild (one upload, not one per patch) - the
 *   partial-upload state machine lives in atlasUpload.ts.
 * Invariants:
 *   - HALF float, not float: RGBA16F is core and linear-filterable in WebGL2,
 *     while RGBA32F needs OES_texture_float_linear to filter at all and RGBA16
 *     UNorm needs EXT_texture_norm16. Heights are stored PATCH-RELATIVE so 11
 *     mantissa bits buy millimetres instead of 0.35 m steps (see grass.vert).
 *   - no mips and ClampToEdge: the fetch is a bilinear inside one block, and the
 *     sample coordinates never leave the block's texel centres, so a neighbour
 *     block can never bleed into a patch.
 *   - a free slot is a slot whose block no patch reads; `allocate()` returns -1
 *     when full and the CALLER decides what to drop (the system drops the
 *     farthest patch, which the atlas cannot know).
 * How to change safely: `gridN` must equal GRASS_V1.gridN and the shader's
 *   uGridN; a different channel count means GRID_CHANNELS and both textures'
 *   formats move together. */
import * as THREE from 'three';
import { floatToHalf } from '../../core/half';
import { GRASS_V1 } from '../../config/grass';
import { GRID_CHANNELS, type GrassPatch } from '../../world/scatter/grass';
import { configureBakedTile } from '../shared/dataTexture';
import { AtlasUpload } from './atlasUpload';
import type { AtlasRowWriter } from './atlasGpuWrite';

export interface GrassAtlas {
  texA: THREE.DataTexture;
  texB: THREE.DataTexture;
  /** Atlas size in texels (square blocks, square grid of blocks). */
  width: number;
  height: number;
  /** Block capacity, and the texel edge of one block. */
  blocks: number;
  blockTexels: number;
  /** A free slot, or -1 when the atlas is full. */
  allocate(): number;
  free(slot: number): void;
  /** Block origin in texels of a slot, for the shader's `iBlockAB`. */
  originX: (slot: number) => number;
  originY: (slot: number) => number;
  /** Copy one patch's two blocks into its slot and mark the atlas dirty. */
  write(slot: number, patch: GrassPatch): void;
  /** Raise needsUpdate if anything was written since the last call. */
  flush(): boolean;
  /** Bytes the last flush pushed to the GPU (both textures): the number that says
   * whether a rebuild uploaded a few block rows or the whole atlas. */
  lastUploadBytes(): number;
  /** True while rows are written but not confirmed on the GPU: a flush is owed,
   * or the last partial upload has not landed. The still-camera guard in
   * grassSystem.ts waits for this before it stops rebuilding. */
  hasPending(): boolean;
  /** Drop the upload bookkeeping so the next flush covers every texel: a WebGL
   * context restore re-creates the texture with undefined contents. */
  invalidate(): void;
  /** WebGPU: send dirty rows straight to the GPU textures (atlasGpuWrite.ts). */
  useDirectWrites(w: AtlasRowWriter | null): void;
  /** Slots handed out right now (for the debug readout). */
  inUse(): number;
  dispose(): void;
}

/** Pack one gridN x gridN x channels block of halfs into the slot at its
 * (col, row) position in the atlas image. Row-major, both sides. */
function packHalfBlock(
  dst: Uint16Array,
  src: Float32Array,
  slot: number,
  cols: number,
  width: number,
  gridN: number
): void {
  const ox = (slot % cols) * gridN;
  const oy = Math.floor(slot / cols) * gridN;
  for (let j = 0; j < gridN; j++) {
    const rowDst = ((oy + j) * width + ox) * GRID_CHANNELS;
    const rowSrc = j * gridN * GRID_CHANNELS;
    for (let i = 0; i < gridN * GRID_CHANNELS; i++) {
      dst[rowDst + i] = floatToHalf(src[rowSrc + i]!);
    }
  }
}

export function createGrassAtlas(capacity = GRASS_V1.atlasBlocks, gridN = GRASS_V1.gridN): GrassAtlas {
  const cols = Math.max(1, Math.round(Math.sqrt(capacity)));
  const rows = Math.ceil(capacity / cols);
  const width = cols * gridN;
  const height = rows * gridN;
  const size = width * height * GRID_CHANNELS;
  const dataA = new Uint16Array(size);
  const dataB = new Uint16Array(size);

  const texture = (data: Uint16Array): THREE.DataTexture =>
    configureBakedTile(
      new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.HalfFloatType)
    );
  const texA = texture(dataA);
  const texB = texture(dataB);
  const upload = new AtlasUpload(texA, texB, width, height, GRID_CHANNELS, size);

  // Slot stack: popping is O(1), and reusing the most recently freed block
  // keeps the written region small while the field streams in.
  const free: number[] = [];
  for (let i = capacity - 1; i >= 0; i--) free.push(i);
  let used = 0;

  const originY = (slot: number): number => Math.floor(slot / cols) * gridN;

  const pack = (dst: Uint16Array, src: Float32Array, slot: number): void =>
    packHalfBlock(dst, src, slot, cols, width, gridN);

  return {
    texA,
    texB,
    width,
    height,
    blocks: capacity,
    blockTexels: gridN,
    allocate(): number {
      const slot = free.pop();
      if (slot === undefined) return -1;
      used++;
      return slot;
    },
    free(slot: number): void {
      free.push(slot);
      used--;
    },
    originX: (slot: number) => (slot % cols) * gridN,
    originY,
    write(slot: number, patch: GrassPatch): void {
      pack(dataA, patch.a, slot);
      pack(dataB, patch.b, slot);
      upload.markDirty(originY(slot), gridN);
    },
    flush: () => upload.flush(),
    invalidate: () => upload.invalidate(),
    useDirectWrites: (w) => upload.useDirectWrites(w),
    lastUploadBytes: () => upload.lastUploadBytes(),
    hasPending: () => upload.hasPending(),
    inUse: () => used,
    dispose(): void {
      texA.dispose();
      texB.dispose();
    }
  };
}
