/* fieldJob.ts - bake the moisture/canopy field texture the ground shader reads
 * . Purpose: the splat rules need two continuous fields per fragment
 * (how wet, how shaded by canopy). Their source of truth is CPU code
 * (world/materials/fields.ts, shared with the PV scatter), and AGENTS forbids a
 * second implementation in GLSL - so the CPU bakes the field ONCE per seed into
 * an 8-bit texture and the shader only ever samples it.
 * Inputs: `{ seed, n?, worldSizeM? }`. `n` is the texel edge (SPLAT_V1.render
 * .fieldTexelN) covering the whole world, so one texture serves 16 km.
 * Outputs: `FieldBake { n, data, ms }` where `data` is `n*n` RGBA8 texels in row
 * order (row 0 = the most negative z, texel centres at `-half + (i+0.5)*step`):
 *   r = MaterialFields.moistureAt(x, z)   0..255 for 0..1
 *   g = MaterialFields.canopyAt(x, z)     BEFORE the slope cut, see fields.ts
 *   b = HeightField.drainageAt(x, z)      the DEM drainage lines (world/dem/drainage.ts)
 *   a = 0 (spare; RGB8 is not a WebGPU format)
 * The slope half of the canopy mask is applied per pixel in the shader, so the
 * bake stays valid on a cliff face.
 * Invariants: pure function of (seed, n, worldSizeM) - the same seed always
 * writes the same bytes (fieldJob.test.ts pins a checksum), so two machines and
 * two screenshots agree; every byte is a round of a value in [0,1] so no NaN or
 * wrap can enter the texture.
 * With a survey window (the DEM `dem`) the rule is the same for
 * (seed, n, worldSizeM, dem): the bytes move with the window, never with the machine.
 * Cost: ONE `heightAt` per texel, because the bake evaluates the height field into a
 * grid first and both fields then read their rain-shadow / treeline height out of it.
 * The moisture field's relief term is the one sample that is NOT served from that grid:
 * it needs a band-limited surface, so `MacroRelief` (world/materials/relief.ts) filters
 * on its own 240 m lattice - a few thousand nodes for the whole world, cached. Roughly
 * 0.5 s at n = 1024 on one core, which is why it is a worker job and not a startup loop.
 * How to change safely: raising `n` is free at draw time (one texture, mipmapped)
 * but costs the bake quadratically; changing the channel ORDER means editing
 * `groundShade()` in shaders/lib/ground.glsl and the tests in the same commit.
 * The quantisation step is the parity budget: a CPU splat and the GPU splat can
 * differ by up to 1/255 of a field, which no rule band is that narrow about. */

import { armReal } from '../config/realism';
import { SPLAT_V1 } from '../config/splat';
import { LOD_V1 } from '../config/terrain';
import { createHeightField } from '../world/height/createField';
import type { HeightField } from '../world/height/height';
import type { DemMap } from '../world/dem/demMap';
import { MaterialFields } from '../world/materials/fields';
import { MacroRelief } from '../world/materials/relief';

export interface FieldRequest {
  readonly seed: number;
  /** texels on a side (default SPLAT_V1.render.fieldTexelN) */
  readonly n?: number;
  readonly worldSizeM?: number;
  /** The realism mode of the page that asked (docs/realism/README.md 5): a worker has
   * no window. Required, so a new caller cannot forget it. */
  readonly real: boolean;
}

export interface FieldProgress {
  readonly rowsDone: number;
  readonly n: number;
}

export interface FieldBake {
  readonly n: number;
  /** n*n RGBA8 texels (moisture, canopy, drainage, 0), row 0 at the most negative z */
  readonly data: Uint8Array;
  readonly ms: number;
}

/** The bake itself, no worker plumbing: rows are written top-down so a caller
 * watching `onRow` can show progress or bail. */
export function bakeField(
  seed: number,
  n: number,
  worldSizeM: number,
  onRow?: (rowsDone: number) => void,
  dem: DemMap | null = null
): Uint8Array {
  const height = createHeightField(seed, dem);
  const half = worldSizeM / 2;
  const step = worldSizeM / n;
  // One height per texel instead of two: the fields ask for the height at the texel
  // centre twice (rain shadow, treeline) and a cache answers both. The relief term is
  // deliberately NOT served from the cache - it wants the MACRO surface (no walkable
  // detail), so MacroRelief reads the real field on its own 240 m lattice (a few
  // thousand nodes).
  const fields = new MaterialFields(
    seed,
    buildHeightGrid(height, n, worldSizeM),
    SPLAT_V1,
    new MacroRelief((x, z) => height.macroAt(x, z), SPLAT_V1.fields.moistureReliefRingM)
  );
  const data = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++) {
    const z = -half + (j + 0.5) * step;
    for (let i = 0; i < n; i++) {
      const x = -half + (i + 0.5) * step;
      const k = (j * n + i) * 4;
      // round(), not a bit shift: the value is a float in [0,1] and the fields
      // are documented to stay inside it, so the byte is exact and stable.
      data[k] = Math.round(fields.moistureAt(x, z) * 255);
      data[k + 1] = Math.round(fields.canopyAt(x, z) * 255);
      data[k + 2] = Math.round((height.drainageAt?.(x, z) ?? 0) * 255);
    }
    onRow?.(j + 1);
  }
  return data;
}

/** The bake's height cache: `heightAt` at every texel centre, so the two fields share
 * one evaluation. Anything that is not exactly a texel centre falls through to the
 * real field, so no caller can be served a wrong number by accident. `macroAt` is not
 * cached - only the relief uses it, on its own lattice, and it is a different term. */
function buildHeightGrid(
  height: HeightField,
  n: number,
  worldSizeM: number
): Pick<HeightField, 'heightAt' | 'macroAt' | 'drainageAt'> {
  const half = worldSizeM / 2;
  const step = worldSizeM / n;
  const grid = new Float64Array(n * n);
  const xOf = (i: number) => -half + (i + 0.5) * step;
  const zOf = (j: number) => -half + (j + 0.5) * step;
  for (let j = 0; j < n; j++) {
    const z = zOf(j);
    for (let i = 0; i < n; i++) grid[j * n + i] = height.heightAt(xOf(i), z);
  }
  return {
    // The macro map stores the ONE terrain (TERRAIN_GUIDE R1), so the bake never
    // asks for a filtered variant: the grid lookup answers every sample.
    heightAt: (x: number, z: number) => {
      const i = Math.round((x + half) / step - 0.5);
      const j = Math.round((z + half) / step - 0.5);
      if (
        i < 0 ||
        i >= n ||
        j < 0 ||
        j >= n ||
        Math.abs(xOf(i) - x) > 1e-6 ||
        Math.abs(zOf(j) - z) > 1e-6
      ) {
        return height.heightAt(x, z);
      }
      return grid[j * n + i]!;
    },
    macroAt: (x: number, z: number) => height.macroAt(x, z),
    drainageAt: (x: number, z: number) => height.drainageAt?.(x, z) ?? 0
  };
}

export function runFieldJob(
  req: FieldRequest,
  onProgress: (p: FieldProgress) => void,
  dem: DemMap | null = null
): FieldBake {
  armReal(req.real); // RL0.1: before any bake code reads a rule
  const n = req.n ?? SPLAT_V1.render.fieldTexelN;
  const t0 = performance.now();
  const data = bakeField(req.seed, n, req.worldSizeM ?? LOD_V1.worldSizeM, (rowsDone) =>
    onProgress({ rowsDone, n }),
    dem
  );
  return { n, data, ms: performance.now() - t0 };
}
