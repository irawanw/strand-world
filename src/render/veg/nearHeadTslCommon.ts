/* nearHeadTslCommon.ts - the flower-side alias of the shared generated-stage
 * material helper. Purpose: the five near-head factories import from here so the
 * head code keeps its own vocabulary while the implementation lives in shared/.
 * Inputs/outputs/invariants: see render/shared/nodeMaterialTsl.ts. */
export {
  makeHeadTsl, type Bag, type HeadTslMaterial, type PairModule
} from '../shared/nodeMaterialTsl';
