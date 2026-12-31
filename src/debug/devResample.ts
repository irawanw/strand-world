/* devResample.ts - the two re-stream triggers the debug panel shares.
 * Purpose: per-layer densities and habitat knobs are baked into each cached
 * grass patch / scatter cell, so the sliders that change them bump the config
 * `resampleGen` counter on release and the owning system re-streams once.
 * Inputs: none (the counters live on the config objects). Outputs: a bumped
 * generation.
 * Invariants: bump only on onFinishChange (slider release), never onChange -
 * re-streaming mid-drag rebuilds the whole field per pixel of travel.
 * How to change safely: a new stream that caches baked density needs its own
 * gen counter in config and one line here. */
import { GRASS_V1 } from '../config/grass';
import { SCATTER_V1 } from '../config/scatter';

/** Re-stream every grass patch (grass + moss tufts). */
export const resampleGrass = (): void => {
  GRASS_V1.resampleGen++;
};

/** Re-stream every ground-cover cell (rocks, shrubs, trees, palms). */
export const resampleRocks = (): void => {
  SCATTER_V1.resampleGen++;
};
