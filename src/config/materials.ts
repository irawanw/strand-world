/* materials.ts - the ground material table.
 * Purpose: the ONE source of truth for what the ground can be made of. Each row
 * is one CC0 texture set (albedo/height/normal/roughness/AO), its layer index in
 * three packed WebP texture arrays, its physical tiling, and the knobs the splat
 * rules and the terrain shader read. Adding a material = adding a row
 * here AND a row in tools/fetch_assets.mjs SOURCE.sets, in the same order.
 * Inputs: none (pure data; no three.js import so Node tests and workers can use it).
 * Outputs: `MATERIALS_V1` (ordered rows, index == texture-array layer),
 * `MAT_LAYER` (id -> layer), `MATERIAL_PACK_V1` (where the packed arrays live).
 * Invariants: layer index == position in MATERIALS_V1 == layer index inside
 * public/materials/<array>/<id>.webp; the packer writes public/materials/manifest.json with
 * the ids it packed and the loader throws if that list is not exactly the ids in
 * the order below. Never reorder casually: it silently re-skins the world unless
 * the pack is regenerated (`node tools/pack_materials.mjs`).
 * A row with `rule.realOnly` exists in REAL mode only (docs/realism/R3_ground.md
 * CP3.1): splat.ts scores it 0 and splatTable.ts encodes its preference 0 while
 * `!realOn()`, so the live splat and the live shader still see eight rows.
 * How to change safely: tune tileM/tint/roughness freely (a re-pack is only
 * needed when a texture or the ORDER changes). Rule bands are read by the
 * splat rule engine (world/materials/splat.ts) only.
 * Units: metres, degrees, linear-light colour (not sRGB), moisture 0..1. */

import { HEIGHT_V1 } from './terrain';
import { MATERIALS_REAL_V1 } from './materialsReal';
import type { MaterialDef, MatId, MatRule } from './materialsTypes';

/** The ROW SHAPE lives in config/materialsTypes.ts (R3 CP3.1 split it out so this table
 * keeps room for the reasoning, which is the point of the file). Re-exported here: every
 * importer has always read these types from this module. */
export type { MaterialDef, MatId, MatRule };

/** Ordered exactly as packed: index == DataArrayTexture layer == manifest entry. These
 * are the rows BOTH modes score; the REAL-only rows are in config/materialsReal.ts and
 * are appended below, so a live layer index never moves when a real-only row is added. */
export const MATERIALS_LIVE_V1: readonly MaterialDef[] = [
  {
    id: 'grass_ground',
    role: 'grass_ground',
    asset: 'sparse_grass',
    tileM: 2.4,
    farScale: 7,
    tint: [0.6, 1.22, 2.6], // the scan has almost no blue: mustard under thin grass
    roughness: 0.94,
    scanAlbedo: [0.081, 0.048, 0.008],
    heightBlend: 0.35,
    dispAmpM: 0.8,
    // Grass is the MOSS cover of gentle ground: the WET half of the moisture field,
    // since split the lowland with `dirt` (dry steppe) to get the Iceland/DS
    // palette - dominant muted moss/olive green and dry grass on low slopes, nothing
    // lime. sparse_grass measures 0.0826/0.0498/0.0089 linear (tools/measure_albedo.mjs:
    // dry soil with green tufts, R/G 1.66), so the tint is a HUE shift, not a cool-down:
    // 0.051/0.067/0.009 out, an olive moss at luma 0.059. Tinted only toward blue the
    // lowland stays rust, which is what the 10-30 close-up shot showed.
    // The moisture band stays open at 0 (see MOISTURE_MIN in world/materials/splat.ts)
    // on purpose: with a 0.05 floor and a narrow ramp, a rain-shadow basin scored ~0.14
    // for the only material that fits it, and a blend whose scores are all that small
    // is pure normaliser noise - the second layer on the podium decides the colour. A
    // dry flat now has somewhere to go (dirt), but grass must still answer it at full
    // strength so the normaliser never divides a handful of near-zero weights.
    // Height reaches 1250 m: past the 1200 m snow line's own ramp, so the plateau
    // between the old 900 m cut and the snow is covered, and the two ramps overlap
    // instead of leaving a bare 100 m contour between them (the coverage test caught
    // exactly that hole at 1150 m on a 25 deg slope). The floor is the sea floor, so
    // the band is OPEN downward (HEIGHT_FLOOR_M): grass is at full strength from the
    // seabed up, which is what lets the shoreline be a function of the beach's own
    // tight ramp instead of a 150 m coastal fade of everything else.
    rule: {
      // 36 deg, not 26 (: a 20-35 deg slope had no moss left in it,
      // so whichever row liked a hollow painted the whole hillside tan). Icelandic/DS
      // moss holds steep flanks; the ramp is its OWN override below (it scaled the
      // global) and puts the fade at 25-47 deg, so grass cannot claim a cliff face - and
      // cannot seed blades there either, because world/scatter/grass.ts reads the same
      // weights.
      slopeDeg: [0, 36],
      heightM: [HEIGHT_V1.seaFloorM, 1250],
      // 12-30 ground request: a DRY floor at 0.12 (0.1 ramp, so gone below ~0.07). The
      // open-at-0 rule above was for a dry flat with nowhere else to go; `dirt` now
      // answers moisture 0..0.27 at full strength (its band is open at 0), so the
      // driest ground is earth and stones instead of a 3-way blend that kept a full
      // sward on a bone-dry spur.
      moisture: [0.12, 1],
      // Any curvature. With the global curvature ramp now 0.85 wide, a 0.4 ceiling left
      // every convex hollow of the world outside ALL eight rows (the coverage test
      // counted 99 such places) and drew the fallback colour there. Grass is the cover
      // of gentle ground whatever the shape; `dirt` takes a place by SHAPE - a hollow.
      curvature: [-1, 1],
      // scaled every GLOBAL ramp by 1.5; this row opts out on slope,
      // because 14 here is not a texture border - it is the cliff cut, the end of the
      // fade at exactly 50 deg that splat.test.ts pins on the RAW rule. The warped path
      // (splatWarpS + the ragged fray, +-8 deg together) can still read a true 50 deg
      // flank as 42 and leave a 10 per cent tint of moss on it, which is what DS cliffs
      // actually look like; splat.test.ts pins that the tint never wins the layer. The
      // grass/rock BORDER did widen, because the crossover is this ramp plus the rock
      // row's, and the rock row's was scaled.
      soft: { slopeDeg: 14, moisture: 0.1 },
      forestMin: 0,
    },
  },
  {
    id: 'forest_floor',
    role: 'forest_floor',
    asset: 'mossy_rock',
    tileM: 2.6,
    farScale: 6,
    tint: [0.3, 0.42, 0.28],
    roughness: 0.81,
    scanAlbedo: [0.162, 0.155, 0.101],
    heightBlend: 0.4,
    dispAmpM: 0.35,
    // . PV has no
    // trees yet, so a canopy-masked row was drawing LEAVES on open ground, and the leaf
    // set tiles visibly at 1.4 m within 5 m of the camera. This row is now the DARK MOSS
    // of the ground under a future canopy: mossy_rock measures 0.1678/0.1609/0.1050
    // (tools/measure_albedo.mjs), so the tint pulls it to 0.050/0.068/0.029 - the SAME
    // luminance family as the moss on open ground, only cooler. (second
    // camouflage pass): a 2x luminance step between two rows that share every hillside IS
    // the jigsaw edge, and no rule placement hides it. When PV lands the trees, this is
    // the row to give a litter set again (and a smaller tileM).
    // It keeps its own tight moisture and curvature ramps: the canopy edge is decided by
    // the forest field, and at the global widths this row lost every tie to grass.
    rule: {
      slopeDeg: [0, 30],
      heightM: [0, 1100],
      moisture: [0.4, 1],
      curvature: [-1, 0.35],
      soft: { moisture: 0.12, curvature: 0.3 },
      forestMin: 0.5,
    },
  },
  {
    id: 'dirt',
    role: 'dirt',
    asset: 'stony_dirt_path',
    tileM: 2.0,
    farScale: 6,
    // The tint that lifts this dark brown scan toward dry straw; the old
    // 1.5/1.35/1.05 lift is what read as "sand on the hilltops" in the gate, so
    // earth sitting in a drainage line keeps the scan's own hue at
    // 0.084/0.042/0.018. This row is SHARED with the live world - it paints every
    // drainage line on the map - so the worn path's light warm earth is NOT here:
    // it is the composition's `trail.dirtTint`, applied in the terrain shader
    // (`trailDirtLook` x `uTrailDirtTint`) and weighted by the trail's own edge.
    // 12-30: 1.0/1.02/0.95 (was 1.15/1.0/0.8). With dry ground now bare in patches the
    // row covers whole hillside bays, and the old red lift (R/G 2.0) read mauve-pink
    // under the blue sky ambient from a kilometre; R/G 1.7 is the scan's own earth.
    tint: [0.86, 1.02, 1.2], // brown, not orange
    roughness: 0.87,
    scanAlbedo: [0.073, 0.042, 0.022],
    heightBlend: 0.3,
    dispAmpM: 1.0,
    // (TERRAIN_GUIDE section 11 item 2): placement by TERRAIN, not by noise blobs.
    // Dirt is what erosion LEAVES in a hollow - a drainage line, the floor of a bowl, a
    // worn track - so the band now thresholds on CONCAVE curvature (channel a of the
    // baked height lattice, the same value the ground pass reads) instead of the convex
    // crowns used. Convex ground is a scattered set of summits, which is what drew
    // the straw cow-print called camouflage; hollows are CONNECTED lines, so
    // the pattern reads as landform. Moss (`grass_ground`) keeps its open curvature band
    // and takes the wet end, so this row owns ground that is a DRY, STRONG hollow: the
    // moisture ceiling at 0.6 hands a damp basin back to moss, which is what a wet floor
    // of a corrie actually carries.
    // The height floor is the sea floor, not 0: a steep ridge under the water is outside
    // sand's slope band, so with a 0 floor nothing answered it and the fallback drew a
    // hard contour along the -50 m line.
    rule: {
      // 25 deg, not 34: a drainage line is a hollow in ground you
      // can walk, and the 5 deg ramp puts the whole fade at 20-30, so a 20 deg dry bowl
      // is still earth while a 30 deg flank belongs to scree and rock. The ramp has to
      // END above 20 or dirt loses the tie exactly where the hollow test puts it.
      slopeDeg: [0, 25],
      heightM: [HEIGHT_V1.seaFloorM, 1400],
      // Ground request 12-30 ("not full green ... for places that have enough watery it
      // can full green, for other I need dirt small rock"): the band is DRYNESS now,
      // not concavity. Hollows are where water collects (the moisture field's relief
      // term + the DEM drainage lines, world/dem/drainage.ts), so a concave-only dirt
      // row painted earth exactly where the ground should be wettest. Moisture <= 0.27
      // with the 70 m dry-patch mix on the field (SPLAT_V1.fields.dryPatch*)
      // breaks that fifth into bare patches inside grass instead of one tan region,
      // and the texture height cut (render.heightCut) frays each edge in centimetres.
      moisture: [0, 0.27],
      curvature: [-1, 1],
      soft: { moisture: 0.08, slopeDeg: 5 },
      forestMin: 0,
      trailGain: 3.0, // the walked strip: dirt wins the rule outright
    },
  },
  {
    id: 'gravel',
    role: 'gravel',
    asset: 'gravel_ground_01',
    tileM: 2.0,
    farScale: 5,
    tint: [0.22, 0.26, 0.4], // dark basalt-grey scree
    roughness: 0.87,
    scanAlbedo: [0.292, 0.23, 0.143],
    heightBlend: 0.45,
    dispAmpM: 0.5,
    // Loose rock is basalt gravel too, one step lighter than the bedrock: the scan
    // measures 0.292/0.230/0.143 (warm), so the tint greys it instead of shifting hue.
    // gravel is LOOSE ground: talus below a cliff and scree in a hollow (the rule:
    // gravel/scree on slopes past the steep line AND in hollows). It shares rock's
    // 30-45 deg belt and spans the whole curvature range - convex because a talus fan
    // is convex, concave because a bowl under a rock wall is the classic scree trap -
    // and loses the tie to rock everywhere except where rock's own curvature ceiling
    // gives the ground up, i.e. convex steep. Its old [20,40] convex-only band sat
    // inside dirt (0-34) and rock (30-45) while carrying the lowest preference in the
    // table, so it could not win anywhere: an entire packed material, shipped and
    // sampled, never drawn.
    rule: {
      slopeDeg: [30, 45],
      heightM: [HEIGHT_V1.seaFloorM, 1600],
      moisture: [0, 1],
      curvature: [-1, 1],
      forestMin: 0,
      trailGain: 1.2, // pebbles ride the worn margin, not the core
    },
  },
  {
    id: 'rock',
    role: 'rock',
    asset: 'rocky_terrain_02',
    tileM: 4.0,
    farScale: 4,
    tint: [0.9, 0.92, 1.6],
    roughness: 0.96,
    scanAlbedo: [0.082, 0.078, 0.013],
    heightBlend: 0.5,
    dispAmpM: 0.7,
    // rock is DARK BASALT - desaturated, near-black grey, no pink and no
    // tan. rocky_terrain_02 measures 0.082/0.078/0.013 linear (an olive sandstone with
    // no blue at all), so the tint's job is to cool it, not to darken it - the scan is
    // already the luminance of wet basalt. Measured per layer from the packed tiles,
    // not guessed.
    // Rock is bedrock: any steep flank that is PLANAR or CONCAVE. Convex steep ground is
    // talus (gravel), which is what the curvature ceiling of 0.5 hands over. This row
    // keeps its OWN tight curvature ramp (0.2 instead of the global 0.85): the rock/scree
    // line is a real geological boundary, and at the global width the ramp reached all the
    // way down to flat curvature, cost rock the tie against gravel at 38 deg, and every
    // mid-slope in the world turned to gravel.
    rule: {
      slopeDeg: [30, 45],
      heightM: [HEIGHT_V1.seaFloorM, Infinity],
      moisture: [0, 1],
      curvature: [-1, 0.5],
      soft: { curvature: 0.2 },
      forestMin: 0,
    },
  },
  {
    id: 'cliff_rock',
    role: 'cliff_rock',
    asset: 'dark_rock',
    tileM: 8.0,
    farScale: 3,
    tint: [3.4, 3.6, 4.2],
    roughness: 0.8,
    scanAlbedo: [0.016, 0.012, 0.009],
    heightBlend: 0.6,
    dispAmpM: 0.7,
    // Cliff faces get the same basalt treatment as rock, a shade lighter: dark_rock
    // measures 0.016/0.012/0.009 (near black), so here the tint has to LIFT it.
    // A cliff does not stop at the waterline: the floor is the sea floor, so the
    // wet rock at the base of a sea cliff stays rock instead of turning to sand.
    rule: {
      slopeDeg: [45, 90],
      heightM: [HEIGHT_V1.seaFloorM, Infinity],
      moisture: [0, 1],
      curvature: [-1, 1],
      forestMin: 0,
    },
  },
  {
    id: 'sand',
    role: 'sand',
    asset: 'coast_sand_01',
    tileM: 2.4,
    farScale: 6,
    // coast_sand_01 measures 0.225/0.172/0.108 linear - a real warm beach sand, so the
    // tint only takes the red edge off. The old row (Ground013) was a pale grey-brown
    // ground set that needed a 1.3 lift before it read as sand at all.
    tint: [1.0, 0.98, 0.92],
    roughness: 0.96,
    scanAlbedo: [0.225, 0.172, 0.108],
    heightBlend: 0.3,
    dispAmpM: 0.12,
    // Sand is the SHORE STRIP, not a coastal region. `bandScore` ramps CENTRED on the
    // bound, so the ceiling has to sit about a softness ABOVE the height a beach really
    // reaches: 3.5 m with a 5 m ramp is the primary row to about 2 m, a third of the
    // blend at 5 m and gone by 8 m. 6 m ceiling was the mistake the 10-30 `vista`
    // gate showed - the floor of the Ísafjörður plain sits at 3-8 m, so a pale beach
    // material covered the whole valley floor like snow patches, which is camouflage, not
    // a coast. The ramp cannot simply be narrowed to move the ceiling down: the anti-pop
    // guarantee walks 5 m of ground up the steepest coast the palette allows (1.06 m of
    // altitude a step) and pins the largest weight step under 0.12. Both pairs were
    // scanned against that test and the plain's share: 3.5/5 costs 0.065 and leaves 0.00
    // of sand at 8 m, while 2.5 m of softness costs 0.128 - a pop - and 6/8 leaves 0.28
    // of sand on the plain.
    // The floor is HEIGHT_V1.seaFloorM, not a literal: if the deep sea floor is ever
    // carved deeper, a stale band floor re-opens the same hole.
    rule: {
      slopeDeg: [0, 12],
      heightM: [HEIGHT_V1.seaFloorM, 3.5],
      moisture: [0, 1],
      // The whole curvature range: a sandbar and a dune are CONVEX, and below the
      // waterline sand is the row that can answer a convex seabed at all (dirt now
      // thresholds on a concave hollow, so it will not grow under the sea). Above the
      // height band the row is excluded, so this cannot put sand on a crest.
      curvature: [-1, 1],
      // The slope edge stays tight (a shore is flat by definition, and the global
      // 14 deg ramp would fade sand out where grass is at full strength); the height
      // edge takes the 5 m ramp argued above.
      soft: { heightM: 5, slopeDeg: 4 },
      forestMin: 0,
    },
  },
  {
    id: 'snow',
    role: 'snow',
    asset: 'Snow001',
    tileM: 3.0,
    farScale: 5,
    tint: [0.97, 0.98, 1.02],
    roughness: 0.62,
    scanAlbedo: [0.74, 0.817, 0.885],
    heightBlend: 1.0,
    dispAmpM: 0.6,
    // Curvature spans the whole range: snow collects in hollows, so a concave
    // bowl at the snow line must not fall out of the last band above the grass cut.
    // The snow line rides the global 150 m height ramp on purpose: a snow edge that
    // fingers into the grass line is what a real snow line looks like.
    rule: {
      slopeDeg: [0, 55],
      heightM: [1200, Infinity],
      moisture: [0, 1],
      curvature: [-1, 1],
      forestMin: 0,
    },
  },
];

/** The whole table, in pack order: the live rows, then the REAL-only rows
 * (config/materialsReal.ts, `rule.realOnly`). One list because the texture array, the
 * manifest and `MAT_LAYER` address every row by its position here; a real-only row is
 * excluded by SCORE (world/materials/realRows.ts), never by leaving the list, because
 * dropping it from the array would shift every live layer index and re-skin the world. */
export const MATERIALS_V1: readonly MaterialDef[] = [...MATERIALS_LIVE_V1, ...MATERIALS_REAL_V1];

/** id -> texture-array layer index. Every id in MatId appears exactly once. */
export const MAT_LAYER: Readonly<Record<MatId, number>> = Object.fromEntries(
  MATERIALS_V1.map((m, i) => [m.id, i]),
) as Record<MatId, number>;

export const MATERIAL_COUNT = MATERIALS_V1.length;

/** The three packed WebP arrays. `albedo`/`detail`/`srao` are directory names
 * under the site root (vite `public/`), one `<id>.webp` tile per layer; the loader
 * resolves them against `import.meta.env.BASE_URL`. The tile EDGE is read from
 * public/materials/manifest.json, never duplicated here. Layout, per layer:
 *  - albedo: RGB = sRGB-ENCODED albedo, alpha pinned to 255. A data channel in
 *    alpha loses precision through every lossy RGB path, and the texture uploads as
 *    plain RGBA8, so the shader decodes the RGB itself.
 *  - detail: RGB = OpenGL normal.xy encoded *0.5+0.5, plus the linear height ramp.
 *  - srao: RG = roughness, AO, at half the edge - that data carries no grain.
 * Per-layer tiles rather than one tall band image: WebP caps a dimension at 16383
 * px, so 8 layers at 2048 (16384 rows) cannot be encoded as a single image. */
export const MATERIAL_PACK_V1 = {
  format: 'strand-mat-3',
  albedo: 'materials/albedo',
  detail: 'materials/detail',
  srao: 'materials/srao',
  manifest: 'materials/manifest.json',
} as const;

/** Fallback roughness for a packed layer whose set shipped no roughness map.
 * The packer writes this constant into the B channel, so the shader never needs
 * to know which sets were incomplete. */
export function roughnessFor(id: MatId): number {
  return MAT_LAYER[id] !== undefined ? MATERIALS_V1[MAT_LAYER[id]]!.roughness : 0.85;
}
