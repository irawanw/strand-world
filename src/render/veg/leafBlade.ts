/* leafBlade.ts - OAK3-N5: the kind-agnostic name for the geometry leaf blade. The old
 * oakLeaf.ts file stays as the implementation and is re-exported here so callers can use a
 * generic import without a rename churn in the game path. The blade SHAPE comes from the
 * selected species row (outline: lobed | ovate | needle), never from code. */
export { halfWidth, leafTemplate, tierRow, hash12, appendOakLeaves, appendOakLeavesFromInstances,
  buildOakMacroGeometry } from './oakLeaf';
export type { OakLeaf3d as LeafBladeRow } from '../../config/oakLab';
