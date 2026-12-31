/* version.ts - the world model version (docs/ARCHITECTURE.md, "Caching").
 * Purpose: one integer that identifies the height model. Any change to the
 * height composition, the relief constraint, the LOD pre-filter, the macro-map
 * layout or the erosion model MUST bump it, because everything derived
 * (chunk height/normal textures, the macro bake, and from P2.3 the IndexedDB
 * cache keyed by `seed + WORLD_VERSION`) is only valid for one model.
 * Inputs: none. Outputs: WORLD_VERSION.
 * Invariants: monotonic; never reuse a number for a different field.
 * How to change safely: bump it in the same commit as the height change, and
 * re-pick any pose chosen by tools/scan_*.mjs if the relief moved. */

/** 1: HeightV1 v1 (continental + ridged + detail).
 *  2: + ridge octave band-limit (HEIGHT_V1.ridgeOctaveWeights) and crease
 *     rounding (ridgeCrease) from P2.0b2b, + per-LOD octave pre-filter in
 *     sampleGrid. Ridges lost their 85 deg needles, so every cached chunk from
 *     version 1 is stale.
 *  3: + PT2 strata: the terrace modifier (world/height/strata.ts) shapes the
 *     macro term on steep country inside the area noise, so the chunk textures
 *     AND the macro bake changed. 11.7 % of seed 7 moved, by up to (0.5 +
 *     dipWave) benches scaled by strength (47 m); the walk routes and the sea
 *     moved 0.00 m.
 *  4: T0 (TERRAIN_GUIDE R1/R2). The LOD band-limit stopped being a function of
 *     the ring's vertex step and became a function of the point's distance to the
 *     quantised camera, so a baked chunk is only valid for one camera cell - and
 *     the macro bake, which used `heightAt(x, z, filterStep)`, now samples the raw
 *     field (its relief term reads `macroAt` instead). Chunk textures, the macro
 *     map and the moisture/canopy bake all changed.
 *  5: T0b (TERRAIN_GUIDE R2 hotfix). The camera left the bake entirely: each chunk
 *     now uploads THREE fixed cut channels (`world/height/cuts.ts`: h_full, h_mid
 *     >= 64 m, h_low >= 160 m) at its own and the parent lattice, plus one normal
 *     grid per cut, and the vertex shader blends them by the live camera distance.
 *     `CUT_FULL` - the surface the player walks on - is unchanged; every cached
 *     chunk texture from version 4 is stale because its layout and its g/b channels
 *     are not.
 *  6: the DEM (TERRAIN_GUIDE section 7). Inside the 16 km Isafjordurdjup window the
 *     macro term IS surveyed elevation (`world/dem/demMap.ts`, mixed in by the one
 *     `height/createField.ts` factory), so the landforms moved - plateaus, fjord
 *     walls, the open coast and the lake replaced the procedural range. Chunk
 *     textures, the macro map and the moisture/canopy bake are stale, and any pose
 *     that tools/scan_*.mjs picked on the old relief must be re-picked.
 *  7: the DEM fix. The SDEM store went from whole metres to
 *     decimetres (version 2 of the file): the survey is sub-metre, and quantising
 *     it to 1 m put a straight riser on every gentle flank. Every texel inside the
 *     window moved by up to 0.05 m, so the macro map and every chunk texture baked
 *     from version 6 are stale.
 *  8: R1e shore ramp. Near the waterline the sampler answers
 *     from the floored stored field instead of the bicubic, ocean texels get a floor
 *     (`shoreOceanFloorM` below sea level) and the first 1.5 m above it blend up out of
 *     that floor. Every point within `shoreTopM` (4 m) of the waterline changed height,
 *     the splat's wet weight followed it, so the chunk textures, the macro/moisture bake
 *     and the scatter density there are stale.
 *  9: detail rings. The height-cut bands moved to 200/400/400/600 m
 *     and LOD k to 1.5625, so cutForStepM picks a different normal cut for some
 *     lattice steps: every cached chunk texture's normals are stale.
 *  10: hillside gullies. The survey's own gullies are cut deeper at load
 *     (dem/deepenGullies.ts), small branches stored on them (height/erosion.ts) and
 *     the far cuts sample one DEM level finer: every slope inside the window moved.
 *  11: the window is Loch Leven, Scotland (was Isafjordur): every landform moved. */
export const WORLD_VERSION = 11;
