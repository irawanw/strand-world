/* nearTile.ts - the near lattice's ground tile: a CPU-baked RGBA16F field,
 * double-buffered so the frame never sees a half-baked tile.
 * Purpose: the lattice needs, per texel, r = full-cut height - baseY,
 * gb = ground normal xz, a = the NEAR kind's own density rule
 * (densityAtQuery over splatWeights). The tile follows the camera: a rebake
 * starts when the camera passes 5.2 m from the tile centre (the old tile
 * still fully covers the window at that point), row by row under
 * `bakeBudgetMs`, into the BACK texture, swapped on completion.
 * Inputs: the height/material fields, GRASS_V1 (near rule + nearWindow), and
 * the three uniform slots the shader reads (uNearTile, uTileOrigin,
 * uTileBaseY) - written here so the tile is their only owner.
 * Outputs: `tileReady` (first bake landed - the system gates the draw on it),
 * bake telemetry (bakeMs, rows/rebakes drained per second).
 * Invariants: the window lies inside the tile by a 7.2 m margin at bake time,
 * so the tile clamp (edge texel centres) only bites while a rebake is late;
 * the swap keeps `front` valid while a new bake fills `back`.
 * How to change safely: the texel layout (r/gb/a) is read by
 * shaders/grass.vert.glsl's NEAR branch - change both together. */
import * as THREE from 'three';
import { queryAt } from '../../world/materials/splat';
import { placementWeights } from '../../world/materials/placementSplat';
import { soilGrassShare } from '../../world/groundSoil';
import { densityAtQuery } from '../../world/scatter/grass';
import { floatToHalf } from '../../core/half';
import { configureBakedTile } from '../shared/dataTexture';
import type { HeightField } from '../../world/height/height';
import type { MaterialFields } from '../../world/materials/fields';
import type { GRASS_V1 } from '../../config/grass';
import {
  habitatPlotWeight,
  habitatSplatConfigAt,
  habitatTrailGrassMul
} from '../../config/habitatLab';

type NearWindow = (typeof GRASS_V1)['nearWindow'];
type NearRule = (typeof GRASS_V1)['near'];

/** The material's uniforms bag; this tile writes uNearTile, uTileOrigin and
 * uTileBaseY (three's bag is an index signature, hence the `!` at each use). */
export type NearTileUniforms = { [uniform: string]: THREE.IUniform };

export class NearTile {
  /** True once the first full bake landed (before it there is no
   * height/density data to draw against). */
  ready = false;
  baking = false;
  /** Wall time of the last completed bake, ms. */
  bakeMs = 0;
  /** Tile centre of the tile being baked; NaN before the first. */
  centreX = Number.NaN;
  centreZ = Number.NaN;
  private readonly N: number;
  private readonly stepM: number;
  private readonly dataA: Uint16Array;
  private readonly dataB: Uint16Array;
  private readonly texA: THREE.DataTexture;
  private readonly texB: THREE.DataTexture;
  private front: THREE.DataTexture;
  private back: THREE.DataTexture;
  private backData: Uint16Array;
  private baseY = 0;
  private bakeRow = 0;
  private bakeStart = 0;
  private rowsThisSec = 0;
  private rebakesThisSec = 0;

  constructor(
    private readonly win: NearWindow,
    private readonly near: NearRule,
    private readonly height: HeightField,
    private readonly fields: MaterialFields,
    private readonly uni: NearTileUniforms
  ) {
    this.N = win.tileN;
    this.stepM = win.tileM / this.N;
    this.dataA = new Uint16Array(this.N * this.N * 4);
    this.dataB = new Uint16Array(this.N * this.N * 4);
    const makeTex = (data: Uint16Array): THREE.DataTexture =>
      configureBakedTile(
        new THREE.DataTexture(data, this.N, this.N, THREE.RGBAFormat, THREE.HalfFloatType)
      );
    this.texA = makeTex(this.dataA);
    this.texB = makeTex(this.dataB);
    this.front = this.texA;
    this.back = this.texB;
    this.backData = this.dataB;
    this.uni.uNearTile!.value = this.front;
  }

  /** Begin a bake centred on (cx, cz): re-point the uniforms, fill from row 0. */
  start(cx: number, cz: number): void {
    this.centreX = cx;
    this.centreZ = cz;
    this.baseY = this.height.heightAt(cx, cz);
    this.uni.uTileOrigin!.value.set(cx - this.win.tileM / 2, cz - this.win.tileM / 2);
    this.uni.uTileBaseY!.value = this.baseY;
    this.bakeRow = 0;
    this.baking = true;
    this.bakeStart = performance.now();
  }

  /** Bake rows until the budget expires; swap the completed back tile in. */
  step(budgetMs: number): void {
    const N = this.N;
    const t0 = performance.now();
    const originX = this.centreX - this.win.tileM / 2;
    const originZ = this.centreZ - this.win.tileM / 2;
    while (this.bakeRow < N && performance.now() - t0 < budgetMs) {
      const z = originZ + (this.bakeRow + 0.5) * this.stepM;
      for (let i = 0; i < N; i++) {
        const x = originX + (i + 0.5) * this.stepM;
        const h = this.height.heightAt(x, z);
        // Forward differences over one texel: the same slope rule the patch
        // atlas uses, at 0.375 m instead of 1 m.
        const nx0 = -(this.height.heightAt(x + this.stepM, z) - h) / this.stepM;
        const nz0 = -(this.height.heightAt(x, z + this.stepM) - h) / this.stepM;
        const inv = 1 / Math.sqrt(1 + nx0 * nx0 + nz0 * nz0);
        const q = queryAt(this.height, this.fields, x, z);
        const dens =
          densityAtQuery(q, placementWeights(q, habitatSplatConfigAt(x, z)), this.near) *
          soilGrassShare(x, z, q.moisture, q.slopeDeg) * // open soil between the grass
          habitatPlotWeight(x, z) * // habitat lab
          habitatTrailGrassMul(x, z); // the worn path: 0 in the core, short at the edge
        const o = (this.bakeRow * N + i) * 4;
        this.backData[o] = floatToHalf(h - this.baseY);
        this.backData[o + 1] = floatToHalf(nx0 * inv);
        this.backData[o + 2] = floatToHalf(nz0 * inv);
        this.backData[o + 3] = floatToHalf(dens);
      }
      this.bakeRow++;
      this.rowsThisSec++;
    }
    if (this.bakeRow < N) return;
    this.baking = false;
    this.bakeMs = performance.now() - this.bakeStart;
    this.rebakesThisSec++;
    this.back.needsUpdate = true;
    // Swap: the completed back tile becomes the front the shader reads.
    const done = this.back;
    this.back = this.front;
    this.front = done;
    this.backData = this.back === this.texA ? this.dataA : this.dataB;
    this.uni.uNearTile!.value = this.front;
    // The draw itself is gated in the system's update (ready AND AGL); this
    // only says the first bake landed.
    this.ready = true;
  }

  /** Take the per-second bake counters (and zero them). */
  drainCounters(): { rows: number; rebakes: number } {
    const out = { rows: this.rowsThisSec, rebakes: this.rebakesThisSec };
    this.rowsThisSec = 0;
    this.rebakesThisSec = 0;
    return out;
  }

  dispose(): void {
    this.texA.dispose();
    this.texB.dispose();
  }
}
