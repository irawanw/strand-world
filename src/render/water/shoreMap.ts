/* shoreMap.ts - the GPU side of the shore bake: two RGBA16F fields, cross-faded.
 * Purpose: `shaders/lib/shore.glsl` needs a signed-distance/travel-time field around the
 * camera to draw breakers and the swash. This owns those two textures: it asks
 * `workers/shorePool.ts` for a window, uploads what lands, publishes the centre and
 * extent uniforms that go with THOSE BYTES, and fades the old window out over
 * `shoreMap.fadeS` so the surf zone slides instead of jumping when the window moves.
 * Inputs: the world seed, the elevation window, the camera position and
 * `WATER_V1.seaLevelM` every frame, and `WATER_V1.shoreMap` (texels, extent, re-bake
 * radius, fade time, coast gate).
 * Outputs: the eight shore slots of the shared uniform bag `U` - `uShore`/`uTravel` and
 * their previous bake, the two centres, the extent and the fade - plus telemetry for
 * `__STRAND.info()`. They live in `U` and not in the water material's private bag
 * because `terrain.frag` reads the SAME phase for the wet band and the foam line: one
 * writer (here), two readers, so the crest in the water and the line on the sand cannot
 * disagree.
 * Invariants: exactly one bake in flight (the pool's fixed key cancels a stale one); the
 * published centre always describes the bytes in the texture - `current` and `previous`
 * are either both real windows or both the sentinel, never one of each, which is what
 * lets the shader's `shorePair` pick one field while the other is "no coast"; a window
 * with no coastline publishes the sentinel pair (one texel of height -60 m / sdf 10 km
 * and zero travel time), which every gate in the chunk reads as "no breakers here";
 * nothing here blocks - the bake is hundreds of ms off-thread and the fade hides it.
 * How to change safely: the bytes arrive already encoded (`world/depth/shoreMap.ts`
 * `packShore`), so the two textures stay RGBA16F/LINEAR/ClampToEdge and the upload is a
 * pointer swap plus `needsUpdate`, never a per-texel loop on the render thread. The two
 * owned slots ping-pong so a re-bake refills a buffer no draw is reading; if a third
 * generation is ever needed (a longer fade), add a slot, do not reuse one mid-fade. */
import * as THREE from 'three';
import { isCancelled } from '../../workers/pool';
import { bakeShoreBytes, createShorePool } from '../../workers/shorePool';
import type { ShoreJobResult } from '../../workers/shoreJob';
import { needsRebake } from '../../world/depth/depthField';
import { configureBakedTile } from '../shared/dataTexture';
import { createNoCoastTexture, U } from '../shared/uniforms';
import type { DemSource } from '../../world/dem/demMap';

/** Sea-level move (m) that invalidates a baked shore window (the GUI slider). */
const SEA_REBAKE_M = 0.5;

export interface ShoreMapTuning {
  /** Texel edge of the two shore fields (4 m at 2048 m). */
  texelN: number;
  /** Texel edge of the height lattice the bake samples (coarser on purpose). */
  depthN: number;
  /** Window edge length, metres. */
  extentM: number;
  /** Camera move (m) past the baked centre that triggers a re-bake. */
  rebakeM: number;
  /** Cross-fade time, seconds. */
  fadeS: number;
  /** Least height above the sea line that counts as dry land, metres. */
  coastDepthM: number;
}

export interface ShoreMapInfo {
  bakes: number;
  lastMs: number;
  pending: boolean;
  hasCoast: boolean;
  centreX: number;
  centreZ: number;
}

export interface ShoreMap {
  /** Kick a re-bake if the camera (or the sea line) moved; upload what landed; advance
   * the cross-fade. `dt` is the frame's seconds. */
  update(dt: number, camX: number, camZ: number, seaLevelM: number): void;
  info(): ShoreMapInfo;
  dispose(): void;
}

/** One pair of textures plus the frame they describe. */
interface Slot {
  shore: THREE.DataTexture;
  travel: THREE.DataTexture;
  centreX: number;
  centreZ: number;
  /** Texel edge, 0 for the sentinel (one texel). */
  size: number;
  /** False for the sentinel, so dispose never frees a shared stand-in. */
  owned: boolean;
}

class ShoreMapSystem implements ShoreMap {
  private disposed = false;
  private pending = false;
  private bakes = 0;
  private lastMs = 0;
  private hasCoast = false;
  private seaLevelM = 0;
  /** The window last asked for. "No coast" is an answer too: inland it holds until the camera moves on. */
  private asked: { x: number; z: number; size: number; extentM: number } | null = null;
  private extentM: number;
  private readonly pool: ReturnType<typeof createShorePool>;

  // The upload buffers. `current` is always one of them once a coast exists, and while
  // a fade runs `previous` is another, so a third is needed: a re-bake must never refill
  // bytes the draw is still reading. Three pairs is 12 MB, and it makes the choice
  // "whichever slot nobody is looking at" always solvable.
  private readonly slots: (Slot | null)[] = [null, null, null];
  // Frame 1: no coast anywhere, which is the safe answer - every gate in shore.glsl
  // returns zero, so a bake that has not landed yet leaves the open ocean alone.
  private readonly miss: Slot = {
    shore: createNoCoastTexture(true),
    travel: createNoCoastTexture(false),
    centreX: 0,
    centreZ: 0,
    size: 0,
    owned: false
  };
  private current: Slot = this.miss;
  private previous: Slot = this.miss;
  private currentIdx = -1;

  constructor(
    private readonly seed: number,
    private readonly dem: DemSource | null,
    private readonly tuning: () => ShoreMapTuning
  ) {
    // Parameter properties land before this line, but NOT before field
    // initializers (ES2022 class fields), so the pool is built here.
    this.pool = createShorePool(this.dem);
    this.extentM = tuning().extentM;
  }

  private static newTexture(n: number): THREE.DataTexture {
    const t = new THREE.DataTexture(new Uint16Array(n * n * 4), n, n, THREE.RGBAFormat, THREE.HalfFloatType);
    return configureBakedTile(t);
  }

  private slotFor(size: number): Slot {
    // Neither the slot the draw is reading nor the one the fade is reading from.
    let nextIdx = 0;
    const busy0 = this.current.owned ? this.currentIdx : -1;
    const busy1 = this.previous.owned ? this.slots.indexOf(this.previous) : -1;
    while (nextIdx < this.slots.length && (nextIdx === busy0 || nextIdx === busy1)) nextIdx++;
    if (nextIdx === this.slots.length) nextIdx = 0; // unreachable with three slots
    const existing = this.slots[nextIdx]!;
    if (existing && existing.size === size) return existing;
    if (existing) {
      existing.shore.dispose();
      existing.travel.dispose();
    }
    const slot: Slot = {
      shore: ShoreMapSystem.newTexture(size),
      travel: ShoreMapSystem.newTexture(size),
      centreX: 0,
      centreZ: 0,
      size,
      owned: true
    };
    this.slots[nextIdx] = slot;
    return slot;
  }

  /** Point every uniform at `cur`/`prev`, in the frame those bytes were baked in. */
  private publish(cur: Slot, prev: Slot, fade: number): void {
    this.current = cur;
    this.previous = prev;
    U.uShore.value = cur.shore;
    U.uTravel.value = cur.travel;
    U.uShorePrev.value = prev.shore;
    U.uTravelPrev.value = prev.travel;
    U.uShoreCentre.value.set(cur.centreX, cur.centreZ);
    U.uShorePrevCentre.value.set(prev.centreX, prev.centreZ);
    U.uShoreExtent.value = this.extentM;
    U.uShoreFade.value = fade;
  }

  private upload(bake: ShoreJobResult): void {
    this.extentM = bake.extentM;
    this.hasCoast = bake.hasCoast;
    if (!bake.hasCoast || !bake.shore || !bake.travel) {
      // No coastline in this window: drop the surf zone outright. Fading toward the
      // sentinel would half-erase a real surf zone on the way, and there is nothing to
      // fade from - the new answer is "no breakers anywhere in range". The shared
      // stand-in is reused, never allocated: it is one texel and it lives forever.
      this.publish(this.miss, this.miss, 0);
      return;
    }
    const slot = this.slotFor(bake.size);
    (slot.shore.image as { data: Uint16Array }).data = bake.shore;
    (slot.travel.image as { data: Uint16Array }).data = bake.travel;
    slot.shore.needsUpdate = true;
    slot.travel.needsUpdate = true;
    slot.centreX = bake.centreX;
    slot.centreZ = bake.centreZ;
    const from = this.current.owned ? this.current : this.miss;
    this.currentIdx = this.slots.indexOf(slot);
    this.publish(slot, from, from.owned ? 1 : 0);
  }

  update(dt: number, camX: number, camZ: number, sea: number): void {
    if (this.disposed) return;
    const t = this.tuning();
    if (U.uShoreFade.value > 0) {
      U.uShoreFade.value = Math.max(0, U.uShoreFade.value - dt / Math.max(t.fadeS, 0.05));
    }
    if (this.pending) return;
    const stale =
      !this.asked ||
      t.texelN !== this.asked.size ||
      t.extentM !== this.asked.extentM ||
      needsRebake(this.asked.x, this.asked.z, camX, camZ, t.rebakeM) ||
      Math.abs(sea - this.seaLevelM) > SEA_REBAKE_M;
    if (!stale) return;
    this.seaLevelM = sea;
    this.asked = { x: camX, z: camZ, size: t.texelN, extentM: t.extentM };
    this.pending = true;
    bakeShoreBytes(this.pool, {
      seed: this.seed,
      seaLevelM: sea,
      centreX: camX,
      centreZ: camZ,
      extentM: t.extentM,
      depthN: t.depthN,
      size: t.texelN,
      coastDepthM: t.coastDepthM
    }).then(
      (bake) => {
        this.pending = false;
        if (this.disposed) return;
        this.lastMs = bake.ms;
        this.bakes++;
        this.upload(bake);
      },
      (err: unknown) => {
        this.pending = false;
        this.asked = null;
        if (!isCancelled(err)) throw err;
      }
    );
  }

  info(): ShoreMapInfo {
    return {
      bakes: this.bakes,
      lastMs: this.lastMs,
      pending: this.pending,
      hasCoast: this.hasCoast,
      centreX: this.current.centreX,
      centreZ: this.current.centreZ
    };
  }

  dispose(): void {
    this.disposed = true; // update() and the bake's resolve both check this
    this.pool.dispose();
    for (const s of this.slots) {
      s?.shore.dispose();
      s?.travel.dispose();
    }
    this.miss.shore.dispose();
    this.miss.travel.dispose();
  }
}

export function createShoreMap(
  seed: number,
  dem: DemSource | null,
  tuning: () => ShoreMapTuning
): ShoreMap {
  return new ShoreMapSystem(seed, dem, tuning);
}
