/* wind.ts - the one global wind field: pure data, no three.js.
 * Purpose: every weather consumer reads wind through here - the sea's ripple
 * direction and steepness now, clouds, rain/snow slant () and
 * gameplay forces (P11) later - so "the wind" is one state, not one per system.
 * Inputs: world seed, a point (metres, XZ ground plane) and t (seconds since
 * boot, the same clock as `U.uTime`). Tuning lives in config/wind.ts and is
 * re-read per call, so a GUI slider changes the wind on the next sample.
 * Outputs: `windAt` -> velocity in world XZ (m/s) plus the raw gust -1..1;
 * `gustAt` -> the gust alone; `baseDir` -> the unit heading.
 * Model: velocity = base heading x mean speed x (1 + gustAmp * n), where n is a
 * seeded simplex field at `noiseScalePerM` cycles/m, sampled at the point pushed
 * UPWIND by mean speed x t. That advection is the whole animation: a gust cell
 * (1/noiseScalePerM ~ 250 m across) crosses a fixed point in ~42 s at 6 m/s, and
 * it is the same trick uses for the cloud UVs. The direction itself does not
 * wander - spec is gusting speed, and a steady heading is what makes the
 * water's crest lines legible.
 * Invariants: deterministic in (seed, x, z, t) - never Math.random(); the mean of
 * `windAt` over space or time equals `speedMps` because the simplex field is
 * zero-mean (wind.test.ts pins it over a 4 km grid to 2 %); speed never goes
 * negative since gustAmp <= 1; the velocity is always parallel to `baseDir`.
 * CPU/GPU twins: shaders/lib/wind.glsl repeats the constants and the advection,
 * but hashes its lattice instead of using this seeded permutation table, so the
 * CPU and GPU gust PATTERNS are decorrelated while their scale, speed and mean
 * match. That is fine while each effect reads one side only (the sea and the
 * clouds are GPU, gameplay and the GUI arrow are CPU); the first effect that
 * must agree exactly (rain hitting a specific puddle) needs the gust baked into
 * a texture both sides sample - do not fake it by re-seeding.
 * How to change safely: `noiseScalePerM` also exists in the GLSL twin (change
 * both); changing the noise type or the advection re-phases every saved shot. */
import { hashString } from '../core/rng';
import { WIND_V1, type WindTuning } from '../config/wind';
import { Simplex2 } from './noise/simplex';

const DEG = Math.PI / 180;

/** One wind sample: velocity in world XZ plus the raw gust, see the header. */
export interface WindSample {
  x: number;
  z: number;
  /** |velocity| in m/s: speedMps * (1 + gustAmp * gust). */
  speed: number;
  /** The gust field at this point and time, -1..1. */
  gust: number;
}

export class WindV1 {
  private readonly gustField: Simplex2;
  private readonly dir = { x: 0, z: 0 };

  constructor(
    readonly seed: number,
    readonly tuning: WindTuning = WIND_V1
  ) {
    this.gustField = new Simplex2(seed ^ hashString('wind.gust'));
  }

  /** Unit vector the wind blows TOWARD, world XZ (north = -Z, east = +X), so a
   * heading of 90 deg is +X. Writes into `out` to keep sampling allocation-free. */
  baseDir(out: { x: number; z: number } = this.dir): { x: number; z: number } {
    const h = this.tuning.dirDeg * DEG;
    out.x = Math.sin(h);
    out.z = -Math.cos(h);
    return out;
  }

  /** The gust field, -1..1, at a world point and time (seconds). The sample
   * point is pushed upwind by mean speed x t, which is what makes the gusts
   * travel downwind. */
  gustAt(x: number, z: number, t: number): number {
    const s = this.tuning.noiseScalePerM;
    const d = this.baseDir(this.dir);
    const adv = this.tuning.speedMps * t;
    return this.gustField.value((x - d.x * adv) * s, (z - d.z * adv) * s);
  }

  /** Wind velocity at (x, z) and time t. Pass an `out` object in a hot loop. */
  windAt(
    x: number,
    z: number,
    t: number,
    out: WindSample = { x: 0, z: 0, speed: 0, gust: 0 }
  ): WindSample {
    const gust = this.gustAt(x, z, t);
    const speed = this.tuning.speedMps * (1 + this.tuning.gustAmp * gust);
    const d = this.baseDir(this.dir);
    out.x = d.x * speed;
    out.z = d.z * speed;
    out.speed = speed;
    out.gust = gust;
    return out;
  }
}
