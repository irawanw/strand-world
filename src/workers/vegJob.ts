/* vegJob.ts - ground-cover PLACEMENT inside a worker (CPU1.4,:
 * "move placement sampling to a terrain worker only if p50 still > 33 ms").
 * The flight profile (bench/cpu/*cpu3*) put cell placement at ~30% of the main
 * thread: every candidate runs a full `queryAt` (5 height cuts + the moisture/
 * relief/canopy fbms + the splat rule bands) and it all ran on the render thread.
 *
 * The placement core is pure world code (`world/scatter/scatter.ts`), and the
 * worker rebuilds the SAME height field the main thread uses - same seed, same
 * DEM window (`dem:set` bootstrap), same `MaterialFields` - so a cell generated
 * here is BIT-IDENTICAL to one generated on main (pinned by vegJob.test.ts).
 * `generateCell(ix, iz)` draws its rng from (seed, ix, iz), never from call
 * order, so out-of-order worker replies are deterministic too.
 *
 * Inputs: `init` (seed + kind + model sizes + the SCATTER_V1 snapshot), then
 * `cells` messages of (ix, iz) pairs. Outputs: one packed run of 13-float
 * instance records per cell, plus a per-cell offset table.
 *
 * Known limit (deliberate): the cfg snapshot is taken at init. The lil-gui edits
 * SCATTER_V1 in place on main; worker-generated cells keep the snapshot until the
 * page reloads. Cached cells on main have always had the same property (a cell is
 * generated once), and no shot/bench edits the scatter GUI.
 *
 * How to change safely: any new input the placement reads (a new field, a new
 * model-size rule) must be constructed here EXACTLY like the main-thread system
 * does, or the two threads diverge and the identity test fails - that failure is
 * the feature. */
import type { DemMap } from '../world/dem/demMap';
import { createHeightField } from '../world/height/createField';
import { MaterialFields } from '../world/materials/fields';
import type { HeightV1 } from '../world/height/height';
import type { ScatterTuning } from '../config/scatter';
import { WATER_V1 } from '../config/water';
import { armHabitatLab } from '../config/habitatLab';
import { armReal } from '../config/realism';
import { habitatRockSink } from '../config/habitat/labLayerScore';
import { createRockScatter, createBushScatter } from '../world/scatter/flora';
import { createTreeScatter, defaultVariantCounts, type VariantIds } from '../world/scatter/trees';
import { createPalmScatter } from '../world/scatter/palms';
import {
  CellScatter,
  INSTANCE_STRIDE,
  type ModelSize,
  type ScatterProbe
} from '../world/scatter/scatter';

export type VegKind = 'rock' | 'bush' | 'tree' | 'palm';

export interface VegInit {
  readonly kind: VegKind;
  readonly seed: number;
  /** Variants the renderer loaded (the record's `aModel` index range). */
  readonly modelCount: number;
  /** Per-variant physical size, metres (heightM drives the sink). */
  readonly sizes: readonly ModelSize[];
  /** TE1 (planner 07:25): variants PER SPECIES, species-major - the prefix sum is
   * the `aModel` index space, because an ez-tree slot carries 3 or 6 presets, not
   * v1's fixed 2. Absent means v1's flat 2 per species (byte-identical shipped). */
  readonly variantCounts?: readonly number[];
  /** SC1-S3d: one stable id per variant, species-major, same order as `sizes`. When it
   * is there the variant pick rendezvous-hashes on it, so a new catalog row takes trees
   * and moves none. Absent means the invented v1 shapes, which keep `floor(roll * n)`. */
  readonly variantIds?: VariantIds;
  /** SCATTER_V1 at init (see the header note about the snapshot). */
  readonly cfg: ScatterTuning;
  /** The habitat lab's state, mirrored in here (docs/G13_HABITAT.md 5, H5c). The
   * composition decides WHERE a shrub belongs, and this worker is what places it,
   * so the lab has to be open on this side of the boundary too. Absent, or `on:
   * false`, means this worker is never armed - which is every shipped session, and
   * the reason the shipped scatter keeps its own density rule. */
  readonly habitat?: VegHabitat;
  /** The realism mode (docs/realism/README.md 5): this page's answer, handed over
   * because a worker has no window. Required, so a new caller cannot forget it. */
  readonly real: boolean;
}

export interface VegHabitat {
  readonly on: boolean;
  /** the `?plot=` preset the main thread is looking at */
  readonly plot: string;
}

export interface VegCellsResult {
  /** The requested cells, echoed as (ix, iz) pairs. */
  readonly keys: Int32Array;
  /** Per-cell start (in records) into `data`; length = keys/2 + 1. */
  readonly offsets: Uint32Array;
  /** Packed instance records, INSTANCE_STRIDE floats each. */
  readonly data: Float32Array;
}

interface KindState {
  readonly scatter: CellScatter;
  /** Worst case one cell can write (cfg.maxPerCell records). */
  readonly maxPerCell: number;
  scratch: Float32Array;
}

export class VegJob {
  private height: HeightV1 | null = null;
  private heightSeed = Number.NaN;
  private fields: MaterialFields | null = null;
  private probe: ScatterProbe | null = null;
  private readonly kinds = new Map<VegKind, KindState>();

  constructor(private readonly dem: DemMap | null) {}

  /** Lazily build the placement core for one kind. The height field and the
   * fields are shared across kinds (same seed) and rebuilt on a seed change. */
  init(init: VegInit): void {
    /* RL0.1: the realism flag first, before any placement code (docs/realism 5) - a
     * worker has no window, so the main thread's answer arrives in the init. */
    armReal(init.real);
    /* Before any kind is built: the lab is a module singleton on this side too,
     * and a kind's `densityLab` reads it live per candidate, so arming here is
     * enough for a kind built before the lab opened as well. */
    armHabitatLab(init.habitat?.on === true, init.habitat?.plot);
    if (this.heightSeed !== init.seed || this.height === null) {
      this.height = createHeightField(init.seed, this.dem);
      this.fields = new MaterialFields(init.seed, this.height);
      this.probe = { height: this.height, fields: this.fields, seaLevelM: WATER_V1.seaLevelM };
      this.heightSeed = init.seed;
      this.kinds.clear();
    }
    if (this.kinds.has(init.kind)) return;
    const probe = this.probe!;
    const cfg = init.cfg;
    const scatter =
      init.kind === 'rock'
        ? createRockScatter(init.seed, init.modelCount, init.sizes, probe, habitatRockSink(cfg.rock))
        : init.kind === 'bush'
          ? createBushScatter(init.seed, init.modelCount, init.sizes, probe, cfg.bush)
          : init.kind === 'tree'
            ? createTreeScatter(init.seed, init.modelCount, init.sizes, probe, cfg.tree, cfg,
              init.variantCounts ?? defaultVariantCounts(), init.variantIds)
            : createPalmScatter(init.seed, init.modelCount, init.sizes, probe, cfg.palm, cfg);
    this.kinds.set(init.kind, {
      scatter,
      maxPerCell: cfg[init.kind].maxPerCell,
      scratch: new Float32Array(0)
    });
  }

  /** Generate whole cells; the reply keeps the request order so the main side
   * can ingest without a second key scan. */
  cells(kind: VegKind, keys: Int32Array): VegCellsResult {
    const st = this.kinds.get(kind);
    if (st === undefined) throw new Error(`vegJob: kind ${kind} not initialised`);
    const n = keys.length / 2;
    const offsets = new Uint32Array(n + 1);
    let total = 0;
    for (let c = 0; c < n; c++) {
      // Room for this cell's worst case BEFORE generating: growth must COPY,
      // or the already-written cells vanish into the new buffer (rock cells are
      // dense enough to hit this - the identity test caught it).
      const want = (total + st.maxPerCell) * INSTANCE_STRIDE;
      if (st.scratch.length < want) {
        const grown = new Float32Array(want * 2);
        grown.set(st.scratch);
        st.scratch = grown;
      }
      const count = st.scatter.generateCell(
        keys[c * 2]!,
        keys[c * 2 + 1]!,
        st.scratch,
        total * INSTANCE_STRIDE
      );
      offsets[c] = total;
      total += count;
    }
    offsets[n] = total;
    const data = st.scratch.slice(0, total * INSTANCE_STRIDE);
    return { keys: keys.slice(), offsets, data };
  }
}

