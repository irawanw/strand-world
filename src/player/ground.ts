/* ground.ts - collision queries against the single height source.
 * Purpose: the player rig needs H(x,z) and the local gradient every step;
 * this is the main-thread accessor. It calls HeightV1.heightAt directly
 * (same seed => bit-identical to the worker's streamed textures); a
 * bilinear cache over chunk data is a P13 optimisation, not needed at
 * ~0.5 M heightAt/s.
 * Inputs: the seed plus the optional elevation window; the field comes
 * from world/height/createField, so this IS the surface the mesh was baked from.
 * Invariants: gradient uses central differences with a fixed 0.5 m step on
 * the big terrain (no near relief), so slope is smooth and deterministic; slopeDeg is the angle of the steepest
 * descent (0 = flat).
 * How to change safely: keep gradient()/slopeDeg() consistent with
 * heightAt(); rig tests inject a synthetic Ground, so interface changes
 * break both. */
import { HeightV1 } from '../world/height/height';
import { createHeightField } from '../world/height/createField';
import type { DemMap } from '../world/dem/demMap';
import { reliefPlantCpu } from '../world/groundRelief';
import { treadAt } from '../world/stairs';
import { WATER_V1 } from '../config/water';

export interface Ground {
  heightAt(x: number, z: number): number;
  /** Partial derivatives dH/dx, dH/dz (metres per metre). */
  gradient(x: number, z: number): { gx: number; gz: number };
  /** Steepest slope at the point, degrees. */
  slopeDeg(x: number, z: number): number;
}

const FD = 0.5; // finite-difference half-step, metres

export class HeightGround implements Ground {
  private readonly h: HeightV1;

  /** `dem` is the survey window: inside it the feet stand on the real ground. */
  constructor(seed: number, dem: DemMap | null = null) {
    this.h = createHeightField(seed, dem);
  }

  /** The feet stand on the drawn near-ground relief too (user 12-28 bumps), and on stairs. */
  heightAt(x: number, z: number): number {
    return Math.max(this.bareAt(x, z), treadAt(x, z, this.bare));
  }
  private readonly bare = (x: number, z: number): number => this.bareAt(x, z);
  /** The ground alone. */
  bareAt(x: number, z: number): number {
    const h = this.h.heightAt(x, z);
    return h + reliefPlantCpu(x, z, h, WATER_V1.seaLevelM);
  }

  /** Slope of the big terrain only: the small relief lifts the feet but must
   * not slow the walk or slide the player (user 12-29). */
  gradient(x: number, z: number): { gx: number; gz: number } {
    const h = treadAt(x, z, this.bare) > -Infinity ? this : this.h;
    return {
      gx: (h.heightAt(x + FD, z) - h.heightAt(x - FD, z)) / (2 * FD),
      gz: (h.heightAt(x, z + FD) - h.heightAt(x, z - FD)) / (2 * FD)
    };
  }

  slopeDeg(x: number, z: number): number {
    const { gx, gz } = this.gradient(x, z);
    return (Math.atan(Math.hypot(gx, gz)) * 180) / Math.PI;
  }
}
