/* fields.ts - the moisture and forest-density fields the splat rules read.
 * Purpose: two deterministic scalar fields over the world, sampled at any (x, z),
 * that answer "how wet is this ground" and "how closed is the canopy above it".
 * They are the contract between three systems that must never disagree: the
 * splat rules (this folder), the tree/bush scatter (PV1/PV5) and any future
 * Outputs: `MaterialFields.moistureAt(x, z)`, `.canopyAt(x, z)` and
 * `.forestAt(x, z, slopeDeg)` (= canopy x the slope cut), all 0..1.
 * Inputs: the world seed, a HeightField (for the rain-shadow and treeline terms)
 * and SPLAT_V1.fields. No three.js, so a worker or a Node test can bake them.
 * Layout: moisture = one fbm at ~1.8 km (weather-scale wet/dry) minus a
 * rain-shadow term proportional to height; forest = an fbm "stand" pattern at
 * ~900 m plus a patchy octave at ~220 m (clumping), shaped by an open/closed
 * ramp and multiplied by a habitability mask (no beach, no treeline, no cliff).
 * The mask splits in two: the height half is a pure function of (x, z) and
 * is what bakes into the field texture the terrain shader samples, while the slope
 * half is one `forestSlopeCut()` the shader applies per pixel - a face is steep AT
 * this texel and a 16 m bake cannot know it. `forestAt()` returns that same
 * product, so the CPU twin and the baked texture are one function, not two.
 * Invariants: both outputs are in [0, 1] for any input; the fields are pure
 * functions of (seed, x, z) - no per-frame state, no Math.random(); slope enters
 * `forestAt` as an ARGUMENT rather than being re-derived here, so the caller
 * pays one gradient sample and this module stays free of the splat module
 * (which imports it, never the other way).
 * How to change safely: the wavelengths set the size of a wet region / a stand -
 * keep moisture >= 5x the splat's own feature size or the ground pattern fights
 * the moisture pattern. Bumping forestPatchWeight makes forests patchier, which
 * PV will show as clearings; re-run splat.test.ts (it pins the range and the
 * treeline/slope cuts) and re-shoot after lands the textures. */

import { clamp, smoothstep } from '../../core/math';
import { hashString } from '../../core/rng';
import { SPLAT_V1 } from '../../config/splat';
import type { SplatConfig } from '../../config/splatTypes';
import { fbm2 } from '../noise/fields';
import { Simplex2 } from '../noise/simplex';
import type { HeightField } from '../height/height';
import { MacroRelief } from './relief';

export class MaterialFields {
  private readonly moist: Simplex2;
  private readonly stand: Simplex2;
  private readonly patch: Simplex2;
  private readonly dry: Simplex2;
  /** the band-limited landform the moisture field's relief term reads */
  private readonly reliefSurface: MacroRelief;

  constructor(
    seed: number,
    private readonly height: Pick<HeightField, 'heightAt' | 'macroAt' | 'drainageAt' | 'treesAt' | 'bandM'>,
    private readonly cfg: SplatConfig = SPLAT_V1,
    /** Optional override: `workers/fieldJob.ts` builds the relief on the REAL height
     * field rather than the texel cache it passes for the other samples, because the
     * cache holds the full field while the relief wants the macro term. Same numbers
     * either way - one lattice, one function - so the baked texture and a CPU query
     * cannot drift. */
    relief?: MacroRelief
  ) {
    this.reliefSurface =
      relief ??
      new MacroRelief((x, z) => height.macroAt(x, z), this.cfg.fields.moistureReliefRingM);
    // One stream per field: decorrelated, so a wet hollow is not automatically a
    // stand of trees (and the shader's wetness never reads as a canopy pattern).
    this.moist = new Simplex2(seed ^ hashString('material.moisture'));
    this.stand = new Simplex2(seed ^ hashString('material.forest'));
    this.patch = new Simplex2(seed ^ hashString('material.forestPatch'));
    this.dry = new Simplex2(seed ^ hashString('material.dryPatch'));
  }

  /** Wetness of the ground, 0 (baked dry) .. 1 (soaked). Rain-shadow only: the
   * transient wetness from rain is a separate uniform, not a field.
   * adds a RELIEF
   * term: ground that sits below its surroundings - a basin, a valley floor, a gully
   * head - collects water and reads wet, a crest reads dry. It reads the BAND-LIMITED
   * surface (materials/relief.ts), not the raw height, so the term follows landforms at
   * their own scale instead of inheriting their detail and drawing a hard wet/dry line.
   * `reliefM` may be passed by a caller that already has it; leaving it out derives it
   * from the same lattice, so the baked texture and a CPU splat query stay one function. */
  moistureAt(x: number, z: number, reliefM?: number, heightM?: number): number {
    return this.groundMoisture(x, z, this.vegMoistureAt(x, z, reliefM, heightM));
  }

  /** The weather + landform wetness ALONE - the field as it stood before the
   * 12-30 ground pass (no drainage lines, no dry patches). Trees and bushes gate on
   * this (SplatQuery.vegMoisture), so the ground pass moves earth and grass without
   * re-planting the forest. */
  vegMoistureAt(x: number, z: number, reliefM?: number, heightM?: number): number {
    const f = this.cfg.fields;
    const base =
      0.5 +
      0.5 *
        fbm2(this.moist, x / f.moistureWavelengthM, z / f.moistureWavelengthM, {
          octaves: f.moistureOctaves
        });
    // Higher ground is drier: the ridge throws the weather on its windward face
    // and every km above sea level is one step further from the moisture source.
    const dry = (f.moistureDryPerKm * Math.max(0, this.band(heightM ?? this.height.heightAt(x, z)))) / 1000;
    // The landform half, saturated at +/-reliefSatM metres so a 3 m dip in flat ground
    // counts as much as a 3 m dip under a 200 m wall.
    const relief = reliefM ?? this.reliefM(x, z);
    const flush =
      f.moistureReliefWeight * clamp(relief / Math.max(1, f.moistureReliefSatM), -1, 1);
    return clamp(base - dry - flush, 0, 1);
  }

  /** The ground's wetness from the vegetation wetness `raw`: where water runs (DEM
   * drainage lines) the ground is wet whatever the weather says, and the dry-patch
   * field is MIXED in after the clamp, not added before it - the height term drives
   * whole plateaus far below 0, and an added swing could never lift them (every high
   * flat clamped to one bare region). Mixed, the share of ground under the bare band
   * grows smoothly with dryness: the driest plateau is about half bare in patches,
   * middling ground a few, a wet meadow none. */
  groundMoisture(x: number, z: number, raw: number): number {
    const f = this.cfg.fields;
    const p01 =
      0.5 +
      0.5 *
        fbm2(this.dry, x / f.dryPatchWavelengthM, z / f.dryPatchWavelengthM, {
          octaves: f.dryPatchOctaves
        });
    const drain = f.drainageWet * (this.height.drainageAt?.(x, z) ?? 0);
    return clamp(raw * (1 - f.dryPatchAmp) + f.dryPatchAmp * p01 + drain, 0, 1);
  }

  /** How far this point stands above (positive) or sinks below (negative) the mean of
   * the four points one `moistureReliefRingM` away along the axes, measured on the
   * band-limited surface (materials/relief.ts) - so it is a landform, not a detail
   * ripple, and it is free of the field's own noise streams. */
  reliefM(x: number, z: number): number {
    return this.reliefSurface.relief(x, z);
  }

  private band(h: number): number { return this.height.bandM?.(h) ?? h; }

  /** Canopy density above (x, z) BEFORE the slope cut, 0 (bare ground) .. 1
   * (closed canopy). This is the half that depends on position only, so it is
   * what `workers/fieldJob.ts` bakes into the field texture the terrain shader
   * samples; a caller that already has a slope wants `forestAt` instead. */
  canopyAt(x: number, z: number, heightM?: number): number {
    const f = this.cfg.fields, seen = this.height.treesAt?.(x, z) ?? -1;
    if (seen >= 0) return seen; // a satellite looked: no need to guess
    const stand =
      0.5 +
      0.5 *
        fbm2(this.stand, x / f.forestWavelengthM, z / f.forestWavelengthM, {
          octaves: f.forestOctaves
        });
    const patchy = fbm2(this.patch, x / f.forestPatchWavelengthM, z / f.forestPatchWavelengthM, {
      octaves: 2
    });
    const raw = stand + f.forestPatchWeight * patchy;
    const h = this.band(heightM ?? this.height.heightAt(x, z));
    // Height habitability: nothing on the beach, nothing above the treeline -
    // the treeline ramp is the one the splat's grass row also stops at, so the
    // treeline and the grassline are one decision and not two.
    const habit =
      smoothstep(f.forestSeaCutM, f.forestSeaCutM + 40, h) *
      (1 - smoothstep(f.forestTopM - 150, f.forestTopM, h));
    return clamp(smoothstep(f.forestOpenAt, f.forestClosedAt, raw) * habit, 0, 1);
  }

  /** The slope half of the habitability mask: 1 on flat ground, 0 past the cut -
   * nothing stands on a flank. Static, and mirrored by `forestSlopeCut()` in
   * shaders/lib/ground.glsl from the same two config degrees, which is what lets
   * the baked canopy stay valid on a cliff the bake knew nothing about. */
  static forestSlopeCut(slopeDeg: number, cfg: SplatConfig = SPLAT_V1): number {
    const f = cfg.fields;
    return 1 - smoothstep(f.forestSlopeCutDeg, f.forestSlopeCutDeg + f.forestSlopeRampDeg, slopeDeg);
  }

  /** Canopy density above (x, z), 0 (bare ground) .. 1 (closed canopy).
   * `slopeDeg` comes from the caller (world/materials/splat.ts slopeAt) so the
   * gradient is sampled once for the whole splat query. */
  forestAt(x: number, z: number, slopeDeg: number, heightM?: number): number {
    return clamp(
      this.canopyAt(x, z, heightM) * MaterialFields.forestSlopeCut(slopeDeg, this.cfg),
      0,
      1
    );
  }
}
