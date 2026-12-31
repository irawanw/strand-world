/* farSward.ts - switch of the painted turf past the blades.
 * Purpose: an A/B switch only; its numbers are config/ground/groundSurface.ts MEADOW_FAR_V1.
 * Inputs: `?fs=0` (debug). Outputs: FAR_SWARD_V1.on.
 * How to change safely: keep it on by default. */
import { urlParam } from '../../core/urlQuery';

export const FAR_SWARD_V1 = {
  /** off = the node never enters the graph */
  on: urlParam('fs') !== '0'
} as const;
