/* ssrWorld.mjs - the one place a CPU-only tool loads the world modules.
 *
 * Purpose: several tools measure the meadow without a GPU (tools/flower_map.mjs
 * the composition map, tools/hab_heads.mjs head height over the sward). Each
 * needs the SAME handful of world-only modules through one vite SSR server - the
 * noise classes must be the same object in flowerField and in fields, or a mask
 * the tool computes is not the mask the world computes. Copying the load block
 * into every tool was already caught once as duplicated code that drifts.
 *
 * Outputs: the modules, plus `deps` in the shape tools/lib/forbBake.mjs wants,
 * plus the server, so the caller can load anything extra and then close it.
 * Invariant: nothing under src/render may be loaded here - the SSR graph hangs on
 * it. Node only, no GPU, no browser. */
export async function loadWorldModules() {
  const { createServer } = await import('vite');
  const srv = await createServer({ server: { middlewareMode: true }, logLevel: 'silent' });
  const { queryAt, splatWeights } = await srv.ssrLoadModule('/src/world/materials/splat.ts');
  const MaterialFields = await srv.ssrLoadModule('/src/world/materials/fields.ts');
  const ff = await srv.ssrLoadModule('/src/world/scatter/flowerField.ts');
  const fc = await srv.ssrLoadModule('/src/config/flowerComposition.ts');
  const fb = await srv.ssrLoadModule('/src/world/scatter/forbs.ts');
  const fcfg = await srv.ssrLoadModule('/src/config/forbs.ts');
  return {
    srv,
    queryAt,
    splatWeights,
    MaterialFields: MaterialFields.MaterialFields,
    ff,
    FLOWER_COMPOSITION_V1: fc.FLOWER_COMPOSITION_V1,
    forbDensityAt: fb.forbDensityAt,
    forbPlants: fb.forbPlants,
    FORBS_V1: fcfg.FORBS_V1
  };
}
