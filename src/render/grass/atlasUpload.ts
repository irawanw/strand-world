/* atlasUpload.ts - the partial-upload state machine for a paired atlas
 * (two DataTextures of identical size, written together, uploaded together).
 * Purpose: the 3060 CDP profile spent 288 ms/s of CPU in texSubImage2D of the
 * grass atlas (459x459 RGBA16F = 1.69 MB, twice a frame) - one new patch
 * re-uploaded the whole texture. So the dirty bookkeeping here is per TEXTURE
 * ROW: three's partial path (WebGLTextures.updateTexture) issues one
 * texSubImage2D per update range with height = 1 and UNPACK_ROW_LENGTH set,
 * which means a range may not spill past its own row, and one full row is the
 * largest legal range.
 * Inputs: the two textures (written by the atlas owner), their size, and
 * `markDirty(blockOriginY, blockRows)` from each block write.
 * Outputs: `flush()` raises needsUpdate with the range list (or empty = full
 * upload); `hasPending()` answers "is an upload still owed" from the
 * textures' own state, never from counters.
 * Invariants:
 *   - the upload is tracked through three's OWN callback: `texture.onUpdate`
 *     fires at the END of uploadTexture, after the bytes went out.
 *     `updateRanges.length === 0` is NOT proof an upload landed: a FULL flush
 *     also leaves the list empty, so a flush following a full flush with no
 *     draw in between saw "landed", went partial, and three then allocated the
 *     texture with texStorage2D (undefined contents) filling ONLY the listed
 *     rows - the rest of the atlas stayed white garbage (the white-turf
 *     plate: whether a draw lands between two flushes is pure timing, so
 *     frozen dup captures were byte-identical while runs differed in ~30 %
 *     of the pixels). `fullPending` says a full upload is owed; until it
 *     lands, every flush stays FULL (three's empty-ranges signal).
 *   - ranges are rebuilt from `pendingRows` on every flush, never appended:
 *     ranges three has not uploaded yet are still sitting in that list, and
 *     adding a row twice would only queue the same bytes a second time.
 * How to change safely: PARTIAL_ROW_FRACTION / STALE_FULL_FLUSHES are the only
 * tunables; the landing proof (onUpdate + version compare) must never be
 * replaced by a counter. */
import * as THREE from 'three';
import type { AtlasRowWriter } from './atlasGpuWrite';

/** Above this share of dirty texture rows a partial upload costs more calls than
 * the one full texSubImage2D it saves, so the flush falls back to a full upload. */
const PARTIAL_ROW_FRACTION = 0.35;
/** Consecutive flushes whose partial upload never landed (the atlas was not
 * drawn) before the flush stops carrying ranges and uploads the whole texture. */
const STALE_FULL_FLUSHES = 3;

export class AtlasUpload {
  private readonly elemsPerRow: number;
  private readonly dirtyRows: Uint8Array;
  private readonly pendingRows: Uint8Array;
  private dirtyRowCount = 0;
  private unconfirmed = 0;
  private firstFlush = true;
  private lastBytes = 0;
  private fullPending = false;
  private uploadedA = -1;
  private uploadedB = -1;
  /** WebGPU: dirty rows go straight to the GPU textures (atlasGpuWrite.ts), see flush(). */
  private direct: AtlasRowWriter | null = null;

  constructor(
    private readonly texA: THREE.DataTexture,
    private readonly texB: THREE.DataTexture,
    private readonly width: number,
    private readonly height: number,
    channels: number,
    private readonly totalElems: number
  ) {
    /* One texture row in Uint16 ELEMENTS: three's update ranges are element
     * indices into the data array (it divides by the 4-component stride to get
     * texels), so this is the unit of a partial upload. */
    this.elemsPerRow = width * channels;
    this.dirtyRows = new Uint8Array(height);
    this.pendingRows = new Uint8Array(height);
    const uploadLanded = (): boolean =>
      this.uploadedA === this.texA.version && this.uploadedB === this.texB.version;
    this.texA.onUpdate = (): void => {
      this.uploadedA = this.texA.version;
      if (uploadLanded()) this.fullPending = false;
    };
    this.texB.onUpdate = (): void => {
      this.uploadedB = this.texB.version;
      if (uploadLanded()) this.fullPending = false;
    };
  }

  /** One block was written: its `blockRows` texture rows starting at
   * `blockOriginY` need uploading. */
  markDirty(blockOriginY: number, blockRows: number): void {
    for (let j = 0; j < blockRows; j++) {
      const r = blockOriginY + j;
      if (this.dirtyRows[r] === 0) {
        this.dirtyRows[r] = 1;
        this.dirtyRowCount++;
      }
    }
  }

  /** WebGPU only: write dirty rows directly once the textures exist on the GPU (three's
   * WebGPU backend has no partial texture upload - it would send both whole atlases). */
  useDirectWrites(w: AtlasRowWriter | null): void {
    this.direct = w;
  }

  /** Queue the dirty rows (or everything) for the next draw. Returns true when
   * an upload was owed. */
  flush(): boolean {
    if (this.dirtyRowCount === 0) return false;
    if (this.direct && !this.firstFlush && !this.fullPending && this.flushDirect(this.direct)) return true;
    const landed =
      this.uploadedA === this.texA.version && this.uploadedB === this.texB.version;
    this.unconfirmed = landed ? 0 : this.unconfirmed + 1;
    if (landed) this.pendingRows.fill(0);
    this.texA.clearUpdateRanges();
    this.texB.clearUpdateRanges();
    let rowCount = 0;
    for (let r = 0; r < this.height; r++) {
      if (this.dirtyRows[r] !== 0) this.pendingRows[r] = 1;
      if (this.pendingRows[r] !== 0) rowCount++;
    }
    /* Upload everything when the texture has never been uploaded (three
     * allocates it with texStorage2D, whose contents are undefined), when a
     * full upload is still OWED (a previous full flush never saw onUpdate - no
     * draw happened, and a partial now would fill a texStorage2D texture only
     * partially), when most rows changed anyway, or when partial uploads have
     * failed to land for STALE_FULL_FLUSHES flushes running. Empty ranges at
     * upload time is three's "upload everything". */
    const full =
      this.firstFlush ||
      this.fullPending ||
      rowCount > this.height * PARTIAL_ROW_FRACTION ||
      this.unconfirmed >= STALE_FULL_FLUSHES;
    if (full) {
      this.fullPending = true; // owed until BOTH textures report the upload
      this.pendingRows.fill(0); // the full upload covers every row
      this.unconfirmed = 0;
      // RGBA16F = 2 bytes per Uint16 element, two textures.
      this.lastBytes = this.totalElems * 2 * 2;
    } else {
      for (let r = 0; r < this.height; r++) {
        if (this.pendingRows[r] === 0) continue;
        const start = r * this.elemsPerRow;
        this.texA.addUpdateRange(start, this.elemsPerRow);
        this.texB.addUpdateRange(start, this.elemsPerRow);
      }
      this.lastBytes = rowCount * this.elemsPerRow * 2 * 2;
    }
    this.dirtyRows.fill(0);
    this.dirtyRowCount = 0;
    this.firstFlush = false;
    this.texA.needsUpdate = true;
    this.texB.needsUpdate = true;
    return true;
  }

  /** Contiguous dirty-row runs written straight to both GPU textures. False (nothing
   * changed) when a texture has no GPU copy yet, so flush() takes the full path. */
  private flushDirect(w: AtlasRowWriter): boolean {
    let rows = 0;
    for (let r = 0; r < this.height; ) {
      if (this.dirtyRows[r] === 0) { r++; continue; }
      let e = r;
      while (e < this.height && this.dirtyRows[e] !== 0) e++;
      if (!w(this.texA, r, e - r) || !w(this.texB, r, e - r)) return false;
      rows += e - r;
      r = e;
    }
    this.lastBytes = rows * this.elemsPerRow * 2 * 2;
    this.dirtyRows.fill(0);
    this.dirtyRowCount = 0;
    return true;
  }

  /** Drop the upload bookkeeping so the next flush covers every texel: a WebGL
   * context restore re-creates the textures with undefined contents. */
  invalidate(): void {
    this.firstFlush = true;
    this.fullPending = false;
    this.uploadedA = -1;
    this.uploadedB = -1;
    this.dirtyRows.fill(0);
    this.pendingRows.fill(0);
    this.dirtyRowCount = 0;
    this.unconfirmed = 0;
    this.texA.clearUpdateRanges();
    this.texB.clearUpdateRanges();
  }

  /** Bytes the last flush pushed to the GPU (both textures): the number that
   * says whether a rebuild uploaded a few block rows or the whole atlas. */
  lastUploadBytes(): number {
    return this.lastBytes;
  }

  /** Rows not yet handed over, a full upload still owed, or ranges waiting for
   * a draw. The counters never appear here: the grassSystem still-camera guard
   * waits on this, and after the LAST flush of a fill only the texture state
   * keeps telling the truth. */
  hasPending(): boolean {
    return (
      this.dirtyRowCount > 0 ||
      this.fullPending ||
      this.texA.updateRanges.length > 0 ||
      this.texB.updateRanges.length > 0
    );
  }
}
