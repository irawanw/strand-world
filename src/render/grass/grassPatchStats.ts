/* grassPatchStats.ts - telemetry about the patches a rebuild draws.
 *
 * Published in info().grass (Params.grass): the atlas-B ground colour range of
 * the drawn patches (0 max = an unfilled block, which would draw black blades),
 * the density channel mean (the CPU truth: black blades with density ~1 mean
 * the GPU fetch is at fault), and patches refused for having no colour. */
import type { Params } from '../../app/params';
import { GRID_CHANNELS, A_GRASS, censusAt } from '../../world/scatter/grass';
import type { GrassPatch } from '../../world/scatter/grassPatch';
import type { GRASS_V1 } from '../../config/grass';

export interface BlockColour {
  min: number;
  max: number;
  mean: number;
  r: number;
  g: number;
}

/** The rgb range of one atlas-B block (allocation-free: writes `out`). */
export function scanBlockColour(b: Float32Array, out: BlockColour): void {
  let min = Number.POSITIVE_INFINITY;
  let max = 0;
  let sum = 0;
  let sr = 0;
  let sg = 0;
  let n = 0;
  for (let i = 0; i < b.length; i += GRID_CHANNELS) {
    const r = b[i]!;
    const g = b[i + 1]!;
    const bl = b[i + 2]!;
    min = Math.min(min, r, g, bl);
    max = Math.max(max, r, g, bl);
    sum += (r + g + bl) / 3;
    sr += r;
    sg += g;
    n++;
  }
  out.min = min === Number.POSITIVE_INFINITY ? 0 : min;
  out.max = max;
  out.mean = n > 0 ? sum / n : 0;
  out.r = n > 0 ? sr / n : 0;
  out.g = n > 0 ? sg / n : 0;
}

/** Brightest grass and moss density of a patch, and its mean grass density.
 * The patch quality uses the BRIGHTEST value: the accept test is local to each
 * blade's own sample, so one lush corner is a real clump. */
export function patchDensity(a: Float32Array, b: Float32Array): { mean: number; grass: number; moss: number } {
  let den = 0;
  let grass = 0;
  let moss = 0;
  for (let i = A_GRASS; i < a.length; i += GRID_CHANNELS) {
    const d = a[i]!;
    den += d;
    if (d > grass) grass = d;
    if (b[i]! > moss) moss = b[i]!;
  }
  return { mean: den / (a.length / GRID_CHANNELS), grass, moss };
}

export class PatchStats {
  private colMin = 0;
  private colMax = 0;
  private colMean = 0;
  private colR = 0;
  private colG = 0;
  private denMean = 0;
  noColour = 0;
  /** horizon cull (`?gHorizon=1`): frustum-passing patches skipped as behind-ridge */
  horizonCulled = 0;
  private readonly scan: BlockColour = { min: 0, max: 0, mean: 0, r: 0, g: 0 };

  reset(): void {
    this.colMin = 0;
    this.colMax = 0;
    this.colMean = 0;
    this.colR = 0;
    this.colG = 0;
    this.denMean = 0;
    this.noColour = 0;
    this.horizonCulled = 0;
  }

  /** Add one drawn patch. */
  add(atlasB: Float32Array, densityMean: number): void {
    scanBlockColour(atlasB, this.scan);
    if (this.scan.max > this.colMax) this.colMax = this.scan.max;
    if (this.colMin === 0 || this.scan.min < this.colMin) this.colMin = this.scan.min;
    this.colMean += this.scan.mean;
    this.colR += this.scan.r;
    this.colG += this.scan.g;
    this.denMean += densityMean;
  }

  publish(g: Params['grass'], drawn: number): void {
    g.noColour = this.noColour;
    g.groundColMin = this.colMin;
    g.groundColMax = this.colMax;
    g.groundColMean = drawn > 0 ? this.colMean / drawn : 0;
    g.groundColR = drawn > 0 ? this.colR / drawn : 0;
    g.groundColG = drawn > 0 ? this.colG / drawn : 0;
    g.densityMean = drawn > 0 ? this.denMean / drawn : 0;
  }
}

/** The eye patch's near-tier census (coverIndex ~1 is where soil stops reading
 * through); all zero when the eye's patch is not cached. Writes `cover`. */
export function eyeCover(
  patch: GrassPatch | undefined,
  camX: number,
  camZ: number,
  cfg: typeof GRASS_V1,
  blades: number,
  cover: Params['grass']['cover']
): void {
  if (patch) {
    censusAt(patch, camX, camZ, cfg, cfg.grass, blades, cover);
    return;
  }
  cover.density = 0;
  cover.bladesPerM2 = 0;
  cover.meanHeightM = 0;
  cover.coverIndex = 0;
}
