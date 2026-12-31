/* grassLayerMeans.ts - the ground layer means a patch's soil colour comes from.
 *
 * A blade's root colour is the dirt under it: the layer's stored mean albedo,
 * the same `uMatAvgCol` the ground paints where it stops sampling textures. The
 * material library swaps its pack asynchronously at boot, so the means are
 * re-read per rebuild, and when they move every cached patch must be re-sampled
 * once (`changed`). In bench mode it also logs any drift after boot (the means
 * must be constant, or the cache churns). Follows the stored mean only, not the
 * terrain's per-layer GUI tint (that bag is the terrain material's own). */
import { MATERIALS_V1 } from '../../config/materials';
import { meanWrites } from '../../debug/meanWatch';
import { U } from '../shared/uniforms';

export class LayerMeans {
  /** rgb per material layer */
  readonly rgb = new Float32Array(MATERIALS_V1.length * 3);
  private key = 0;
  private prev = new Float32Array(MATERIALS_V1.length * 3);
  private dSum = 0;
  private dMax = 0;
  private dMaxLayer = -1;
  private writesAtLog = -1;
  private loggedMs = -1e9;
  /** false until the first drift window closes (the boot publish, see logDrift) */
  private armed = false;

  constructor(private readonly bench: boolean) {}

  /** Re-read from U; returns true when the sum moved (re-sample every patch). */
  refresh(): boolean {
    for (let l = 0; l < MATERIALS_V1.length; l++) {
      const c = U.uMatAvgCol.value[l]!;
      this.rgb[l * 3] = c.x;
      this.rgb[l * 3 + 1] = c.y;
      this.rgb[l * 3 + 2] = c.z;
    }
    if (this.bench) this.trackDrift();
    let sum = 0;
    for (let i = 0; i < this.rgb.length; i++) sum += this.rgb[i]!;
    if (Math.abs(sum - this.key) <= 1e-4) return false;
    this.key = sum;
    return true;
  }

  private trackDrift(): void {
    for (let i = 0; i < this.rgb.length; i++) {
      const d = Math.abs(this.rgb[i]! - this.prev[i]!);
      if (d > 0) {
        this.dSum += d;
        if (d > this.dMax) {
          this.dMax = d;
          this.dMaxLayer = (i / 3) | 0;
        }
      }
      this.prev[i] = this.rgb[i]!;
    }
  }

  /** Bench only, once per churn window: name the moving layer and whether its
   * slot was rewritten (writer stack) or mutated in place (writes unchanged). */
  logDrift(nowMs: number): void {
    if (!this.bench) return; // the drift line is a bench diagnostic, not prod log
    // boot window: the pack publish lands with the first rebuild and legitimately
    // moves the means once; logging it blamed a ghost (the bench error fired on
    // flags-off runs too). Only post-boot drift is a real writer.
    if (!this.armed) {
      this.armed = true;
      this.dSum = 0;
      this.dMax = 0;
      this.dMaxLayer = -1;
      return;
    }
    if (this.dSum === 0) return; // churn window closed clean: nothing moved, stay quiet

    const w = meanWrites();
    console.error(
      `meansΔ grass: maxL${this.dMaxLayer} Δ${this.dMax.toFixed(5)} sumΔ ${this.dSum.toFixed(5)} ` +
        `slotWrites ${w.writes} (was ${this.writesAtLog}) last: ${w.lastStack.split('\n').slice(1, 3).join(' | ')}`
    );
    this.loggedMs = nowMs;
    this.writesAtLog = w.writes;
    this.dSum = 0;
    this.dMax = 0;
    this.dMaxLayer = -1;
  }
}
