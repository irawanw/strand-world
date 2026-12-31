/* hook.mjs - Node module-resolution hook for the ProcThreeTree scratch harnesses.
 * Purpose: resolve bare 'three' / 'three/*' imports from the ProcThreeTree clone
 * to STRAND's installed three (the clone's node_modules link is dangling).
 * Inputs: module specifiers + resolution context. Outputs: the next resolver's result.
 * Invariants: only 'three' specifiers are rewritten; everything else passes through.
 * How to change safely: registered by reg.mjs; run harnesses from the clone dir:
 *   node --no-deprecation --import <abs path>/reg.mjs <abs path>/oak.mjs */
export async function resolve(spec, ctx, next) {
  if (spec === 'three' || spec.startsWith('three/')) return next(spec, { ...ctx, parentURL: 'file:///home/user/voxel_3js/strand/x.js' });
  return next(spec, ctx);
}
