/* forbBake.mjs - ONE copy of the forb cell bake that the CPU-only tools run.
 *
 * Purpose: tools/flower_map.mjs (the composition map) and tools/hab_heads.mjs
 * (head height over the sward) both need the plant list of a cell WITHOUT
 * importing src/render - the SSR module graph hangs on anything under render/.
 * Both used to carry a copy of `bakeForbCell`, and a checker rightly called the
 * duplication: two copies of the placement maths drift apart, and then a tool
 * measures a meadow that no longer exists. This is the single copy.
 *
 * Inputs: the world-only modules, passed in by the caller because the caller
 * owns the one vite SSR server that must be shared (the noise classes have to be
 * the same object in every module). Outputs: { x0, z0, h0, plants } with plants
 * exactly as src/world/scatter/forbs.ts `forbPlants` returns them - CELL-LOCAL
 * offsets around the cell centre.
 *
 * Invariant: this mirrors `bakeForbCell` in src/render/veg/forbCells.ts. If that
 * changes, change this, then re-measure before quoting any old number. It does
 * NOT apply the habitat lab's stem multiplier or the plot-keep filter - those are
 * the render bake's business; a tool that wants them asks
 * src/config/habitat/labLayerScore.ts `habitatForbStemMul` itself. */
export function bakeForbCell(deps, seed, height, flds, fcfg, cx, cz, cm, minSeatY, comp) {
  const { queryAt, splatWeights, flowerWeightsAt, forbDensityAt, forbPlants } = deps;
  const bx = (cx + 0.5) * cm;
  const bz = (cz + 0.5) * cm;
  const h0 = height.heightAt(bx, bz);
  const s = 1;
  const gx = (height.heightAt(bx + s, bz) - height.heightAt(bx - s, bz)) / (2 * s);
  const gz = (height.heightAt(bx, bz + s) - height.heightAt(bx, bz - s)) / (2 * s);
  if (h0 < minSeatY) return { x0: bx, z0: bz, h0, plants: [] };
  const q = queryAt(height, flds, bx, bz);
  const w = flowerWeightsAt(
    seed,
    bx,
    bz,
    { h: h0, slopeDeg: q.slopeDeg, moisture: q.moisture, curvature: q.curvature, gx, gz },
    comp
  );
  const dens = forbDensityAt(q, splatWeights(q), fcfg);
  return {
    x0: bx,
    z0: bz,
    h0,
    plants: forbPlants(seed, cx, cz, cm, dens, fcfg, { weights: w, cfg: comp })
  };
}
