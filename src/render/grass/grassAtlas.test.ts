/* grassAtlas.test.ts - the
 * atlas UPLOAD contract.
 * The 3060 CDP profile spent 288 ms/s of CPU inside texSubImage2D of this
 * 459x459 RGBA16F atlas: one new patch re-uploaded the whole thing, twice a
 * frame. The fix uploads only the texture rows a block was written into, which
 * is correct under these conditions pinned here:
 *  - the FIRST flush is full: three allocates the texture with texStorage2D,
 *    whose contents are undefined, so a partial first upload leaves garbage;
 *  - every later range is exactly one whole texture row: three's partial path
 *    (WebGLTextures.updateTexture) issues one texSubImage2D per range with
 *    height = 1 and UNPACK_ROW_LENGTH set, so a range that spills its own row
 *    writes past the texture's width;
 *  - an upload is tracked by three's OWN callback (texture.onUpdate, called at
 *    the end of uploadTexture), NOT by an empty updateRanges list - a full
 *    flush also leaves the list empty, and a flush that mistook that for a
 *    landed upload went partial on a texture whose first (full) upload had not
 *    happened: three filled only the listed rows of the texStorage2D texture
 *    and the rest stayed white garbage (the white-turf plates, 11-03);
 *  - a flush whose ranges were never consumed (the texture was not drawn)
 *    carries them, and one that never lands goes full, so a re-allocated
 *    texture - a context restore - can never be filled partially.
 * The `upload()` helper below simulates the draw that consumes an upload.
 * How to change safely: keep the row-alignment assertion. If gridN stops
 * dividing the atlas width, a block would span two block-rows and one texture
 * row would no longer be the right unit of upload. */
import { describe, expect, it } from 'vitest';
import { GRID_CHANNELS, type GrassPatch } from '../../world/scatter/grass';
import { createGrassAtlas, type GrassAtlas } from './grassAtlas';

const CAP = 64; // 8 x 8 blocks
const N = 9; // gridN, the shipped value (GRASS_V1.gridN)
const atlasSize = (CAP / Math.round(Math.sqrt(CAP))) * N; // width = height, texels
const elemsPerRow = atlasSize * GRID_CHANNELS; // Uint16 elements
const fullBytes = atlasSize * atlasSize * GRID_CHANNELS * 2 /* bytes */ * 2 /* textures */;

const makePatch = (): GrassPatch => ({
  ix: 0,
  iz: 0,
  baseY: 0,
  minY: 0,
  maxY: 1,
  a: new Float32Array(N * N * GRID_CHANNELS).fill(1),
  b: new Float32Array(N * N * GRID_CHANNELS).fill(2)
});

const rowsOf = (ranges: { start: number; count: number }[]): number[] =>
  ranges.map((r) => Math.floor(r.start / elemsPerRow));

/** One drawn frame: three uploads the pending bytes (full or per-range),
 * clears the range list, and fires `texture.onUpdate` (three.module.js:12417). */
const upload = (atlas: GrassAtlas): void => {
  atlas.texA.clearUpdateRanges();
  atlas.texB.clearUpdateRanges();
  atlas.texA.onUpdate?.(atlas.texA);
  atlas.texB.onUpdate?.(atlas.texB);
};

describe('grassAtlas upload ranges', () => {
  it('uploads the whole atlas on the first flush', () => {
    const atlas = createGrassAtlas(CAP, N);
    const slot = atlas.allocate();
    atlas.write(slot, makePatch());
    expect(atlas.flush()).toBe(true);
    // empty ranges is three's "upload everything" signal
    expect(atlas.texA.updateRanges).toHaveLength(0);
    expect(atlas.texB.updateRanges).toHaveLength(0);
    expect(atlas.lastUploadBytes()).toBe(fullBytes);
    atlas.dispose();
  });

  it('keeps the next flush FULL while the first upload has not happened', () => {
    // full flush, write, flush again with NO draw between
    // them. The empty range list of the first flush must not read as "landed"
    // - the second flush must stay full, or three allocates the texture with
    // texStorage2D and fills only the listed rows (white garbage elsewhere).
    const atlas = createGrassAtlas(CAP, N);
    atlas.write(atlas.allocate(), makePatch()); // slot 0
    atlas.flush(); // full
    atlas.write(atlas.allocate(), makePatch()); // slot 1, no draw yet
    atlas.flush();
    expect(atlas.texA.updateRanges).toHaveLength(0); // still "upload everything"
    expect(atlas.texB.updateRanges).toHaveLength(0);
    expect(atlas.lastUploadBytes()).toBe(fullBytes);
    // once the draw lands, partial uploads become legal again
    upload(atlas);
    atlas.write(atlas.allocate(), makePatch()); // slot 2 -> block-row 0, rows 0..8
    atlas.flush();
    expect(rowsOf(atlas.texA.updateRanges)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    atlas.dispose();
  });

  it('stays full until BOTH textures have landed, partial once both have', () => {
    // texA and texB are two textures of ONE material, so
    // three uploads them in the same frame - but the contract is per-texture:
    // a flush may not go partial while EITHER texture's last upload is
    // unconfirmed, or the other texture keeps drawing rows nobody wrote.
    const atlas = createGrassAtlas(CAP, N);
    atlas.write(atlas.allocate(), makePatch()); // slot 0
    atlas.flush(); // full
    atlas.texA.onUpdate?.(atlas.texA); // only texA lands
    atlas.write(atlas.allocate(), makePatch()); // slot 1
    atlas.flush();
    expect(atlas.texA.updateRanges).toHaveLength(0); // texB still unconfirmed
    expect(atlas.texB.updateRanges).toHaveLength(0);
    expect(atlas.lastUploadBytes()).toBe(fullBytes);
    atlas.texB.onUpdate?.(atlas.texB); // texB lands flush 2, texA does not
    atlas.write(atlas.allocate(), makePatch()); // slot 2
    atlas.flush();
    expect(atlas.texA.updateRanges).toHaveLength(0); // texA still unconfirmed
    atlas.texA.onUpdate?.(atlas.texA);
    atlas.texB.onUpdate?.(atlas.texB); // the full upload lands on both
    atlas.write(atlas.allocate(), makePatch()); // slot 3 -> block-row 0
    atlas.flush();
    expect(rowsOf(atlas.texA.updateRanges)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(rowsOf(atlas.texB.updateRanges)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    atlas.dispose();
  });
  it('uploads one full texture row per row a block touched', () => {
    const atlas = createGrassAtlas(CAP, N);
    atlas.write(atlas.allocate(), makePatch());
    atlas.flush(); // the first (full) upload
    upload(atlas);
    // Pretend block-row 2 was evicted: the free stack is LIFO, so the next patch
    // lands there and the test knows which texture rows must move (slot 20 is in
    // block-row 2 -> texture rows 18..26).
    atlas.free(20);
    const slot = atlas.allocate();
    expect(slot).toBe(20);
    atlas.write(slot, makePatch());
    expect(atlas.flush()).toBe(true);
    const ranges = atlas.texA.updateRanges;
    expect(rowsOf(ranges)).toEqual([18, 19, 20, 21, 22, 23, 24, 25, 26]);
    for (const r of ranges) {
      expect(r.start % elemsPerRow).toBe(0); // x = 0: the row's first texel
      expect(r.count).toBe(elemsPerRow); // and all of it, never a spill
    }
    expect(atlas.texB.updateRanges).toHaveLength(ranges.length);
    // 9 of 72 rows: a few KiB where a full flush is the whole texture.
    expect(atlas.lastUploadBytes()).toBe(9 * elemsPerRow * 2 * 2);
    expect(atlas.lastUploadBytes()).toBeLessThan(fullBytes / 4);
    atlas.dispose();
  });

  it('collapses blocks of one block-row and keeps block-rows in order', () => {
    const atlas = createGrassAtlas(CAP, N);
    // the free stack pops from its end, so allocation starts at slot 0
    atlas.write(atlas.allocate(), makePatch()); // slot 0
    atlas.flush(); // full
    upload(atlas);
    atlas.write(atlas.allocate(), makePatch()); // slot 1, block-row 0
    atlas.write(atlas.allocate(), makePatch()); // slot 2, block-row 0 again
    atlas.free(40); // a patch that was evicted: block-row 5 -> rows 45..53
    atlas.write(atlas.allocate(), makePatch());
    atlas.flush();
    expect(rowsOf(atlas.texA.updateRanges)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8, // slots 1 and 2 share these nine
      45, 46, 47, 48, 49, 50, 51, 52, 53
    ]);
    expect(atlas.lastUploadBytes()).toBe(18 * elemsPerRow * 2 * 2);
    atlas.dispose();
  });

  it('does nothing when no block was written', () => {
    const atlas = createGrassAtlas(CAP, N);
    atlas.write(atlas.allocate(), makePatch());
    atlas.flush();
    expect(atlas.flush()).toBe(false);
    expect(atlas.lastUploadBytes()).toBe(fullBytes); // unchanged: nothing was pushed
    atlas.dispose();
  });

  it('re-sends only the rows whose upload has not landed', () => {
    const atlas = createGrassAtlas(CAP, N);
    atlas.write(atlas.allocate(), makePatch()); // slot 0
    atlas.flush(); // full
    upload(atlas);
    atlas.free(40); // block-row 5 -> rows 45..53
    atlas.write(atlas.allocate(), makePatch());
    atlas.flush(); // partial
    expect(rowsOf(atlas.texA.updateRanges)).toEqual([45, 46, 47, 48, 49, 50, 51, 52, 53]);
    // the renderer drew the grass: those rows are on the GPU now (onUpdate
    // fired) and must not be pushed again.
    upload(atlas);
    atlas.write(atlas.allocate(), makePatch()); // slot 1 -> rows 0..8
    atlas.flush();
    expect(rowsOf(atlas.texA.updateRanges)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    atlas.dispose();
  });

  it('hasPending() reports atlas work that has not reached the GPU', () => {
    const atlas = createGrassAtlas(CAP, N);
    expect(atlas.hasPending()).toBe(false);
    atlas.write(atlas.allocate(), makePatch());
    expect(atlas.hasPending()).toBe(true); // rows written, no flush yet
    atlas.flush(); // the full first upload: owed until a draw takes it
    expect(atlas.hasPending()).toBe(true);
    upload(atlas); // the draw landed it
    expect(atlas.hasPending()).toBe(false);
    atlas.write(atlas.allocate(), makePatch());
    atlas.flush(); // partial: the ranges wait for a draw to consume them
    expect(atlas.hasPending()).toBe(true);
    // grassSystem.ts's still-camera guard waits on this, so it has to clear once
    // the draw has taken the rows - even if no further flush ever runs.
    upload(atlas);
    expect(atlas.hasPending()).toBe(false);
    atlas.dispose();
  });

  it('carries unlanded rows and goes full once they go stale', () => {
    const atlas = createGrassAtlas(CAP, N);
    atlas.write(atlas.allocate(), makePatch()); // slot 0
    atlas.flush(); // full
    upload(atlas);
    atlas.free(40);
    atlas.write(atlas.allocate(), makePatch()); // rows 45..53, never drawn
    atlas.flush();
    expect(atlas.texA.updateRanges).toHaveLength(N);
    atlas.write(atlas.allocate(), makePatch()); // slot 1 -> rows 0..8
    atlas.flush(); // must carry BOTH the old 45..53 and the new 0..8
    expect(rowsOf(atlas.texA.updateRanges)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8,
      45, 46, 47, 48, 49, 50, 51, 52, 53
    ]);
    atlas.write(atlas.allocate(), makePatch());
    atlas.flush(); // still carrying (unconfirmed 2)
    expect(atlas.texA.updateRanges).toHaveLength(2 * N);
    atlas.write(atlas.allocate(), makePatch());
    atlas.flush(); // third unlanded flush: stop carrying, send all
    expect(atlas.texA.updateRanges).toHaveLength(0);
    expect(atlas.lastUploadBytes()).toBe(fullBytes);
    // and it STAYS full until that upload lands, even for one new row
    atlas.write(atlas.allocate(), makePatch());
    atlas.flush();
    expect(atlas.texA.updateRanges).toHaveLength(0);
  });

  it('goes full when most rows changed anyway', () => {
    const atlas = createGrassAtlas(CAP, N);
    for (let s = 0; s < CAP; s++) atlas.write(atlas.allocate(), makePatch());
    atlas.flush(); // full
    upload(atlas);
    for (let s = 0; s < CAP; s++) atlas.write(s, makePatch());
    atlas.flush();
    expect(atlas.texA.updateRanges).toHaveLength(0);
    expect(atlas.lastUploadBytes()).toBe(fullBytes);
    atlas.dispose();
  });
});
