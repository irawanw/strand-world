// groundTables.glsl - the ground's CONSTANT per-layer tables, in ONE uniform buffer
// .
//
// Purpose: these 16 tables used to be 16 plain `uniform` arrays. three.js caches scalar
// and vector uniforms but NOT arrays (WebGLUniforms' PureArrayUniform flattens the value
// and calls gl.uniformNfv on every set), and the terrain draws ~55 CDLOD nodes with one
// material each, so every draw re-sent every table: the agreed CDP profile counted
// 518k of 553k array uploads (94%) as byte-identical repeats, about half the main thread
// at walk_path. A std140 uniform block is one GPU buffer: three re-uploads it at most
// once per frame (WebGLUniformsGroups.update gates on info.render.frame) and each draw
// only rebinds it, so the cost per draw goes from ~500 gl.uniformNfv calls to one.
// Inputs: `render/materials/groundTables.ts` packs the CPU buffers in THIS member order.
//   std140 rounds EVERY array element up to a 16-byte stride, so element i of ANY member
//   begins at byte 16*i and a float/vec2/vec3 element wastes the floats after its own -
//   the packer writes that padding (: packing the scalars tightly made
//   this block read its neighbours' bytes). `refreshGroundTables()` reruns the pack
//   whenever a source changes (materialLibrary.ts writes the scan means / variant pivots
//   when the texture array loads).
// Outputs: the member names below, in scope for the rest of the program from here on.
//   The block has no instance name on purpose: `uMatTint[i]` keeps working as before.
// Spaces: none - constants only, no world/view dependency, same in both stages.
// Invariants: include this chunk FIRST, before lib/splat.glsl and lib/ground.glsl: it
//   defines GROUND_LAYERS, which splat.glsl aliases to SPLAT_LAYERS, and a rule loop
//   must not reference a table the compiler has not declared yet. Member order and count
//   must equal groundTables.ts `MEMBERS` exactly - std140 offsets are positional, so a
//   reorder silently paints the ground with the wrong table.
// How to change safely: add the member to BOTH this block and MEMBERS in the same commit,
//   then run `npm run check` and boot once with `?gpucheck=1`. The test compares the block
//   text's member list and the 16-byte element stride with the packer's;
//   `verifyGroundTablesPrograms` compares the linked program's real UNIFORM_OFFSET /
//   UNIFORM_ARRAY_STRIDE with the same model. Both are needed: a wrong offset compiles
//   fine and only looks wrong on screen.
//
// Member meanings (unchanged from the old declarations; the headers of lib/splat.glsl and
// lib/ground.glsl still document the rules that read them):
//   uMatLo / uMatHi        band low/high bounds: x slope deg, y height m, z moisture, w curvature
//   uMatSoftLo / uMatHi    the softness each side ACTUALLY gets (0 = open there)
//   uMatForestMin/Soft     the canopy band a layer wants, and its softness
//   uMatPrefer             preference multiplier from SPLAT_V1.preference
//   uMatTile               metres per tile: x meso (detail), y far (macro)
//   uMatTint               linear albedo multiplier
//   uMatHBlend             per-layer height-blend contrast
//   uMatAvgCol             the layer's MEAN linear albedo rgb, mean AO in a
//   uMatAvgRough           the layer's mean roughness
//   uGrassDensityByLayer   the grass kind's density per RULE layer (0 on scree/sea)
//   uMatVar                per-rule-layer scan table: first variant slice, scan count
//   uMatVarGain/Bias       per ARRAY slice, the pivot onto the base layer's mean
//                          (config/materialVariants.ts MAT_SLICE_MAX == 27 here)

// GROUND_LAYERS is the ONLY literal layer count in the GLSL: lib/splat.glsl aliases
// SPLAT_LAYERS to it, so the tables and the rule loops cannot disagree about how many
// rows exist. MAT_SLICE_MAX in config/materialVariants.ts is the CPU twin of
// GROUND_SLICES; groundTables.test.ts pins both against MATERIALS_V1.length.
// R3 CP3.1: 11 rule layers = the 8 live rows + the 3 REAL-only rows (meadow_thatch,
// forest_litter, scree); 27 slices = those 11 + the 13 variant scans, 3 slots spare. The
// three extra rows cost 16 bytes a member in every layer-sized member and 3 more unrolled
// bands in the rule loop - and in LIVE mode they cannot win, because splatTable.ts
// encodes their uMatPrefer entry as 0 while `!realOn()`.
#define GROUND_LAYERS 11
#define GROUND_SLICES 27

layout(std140) uniform GroundTables {
  vec4 uMatLo[GROUND_LAYERS];
  vec4 uMatHi[GROUND_LAYERS];
  vec4 uMatSoftLo[GROUND_LAYERS];
  vec4 uMatSoftHi[GROUND_LAYERS];
  float uMatForestMin[GROUND_LAYERS];
  float uMatForestSoft[GROUND_LAYERS];
  float uMatPrefer[GROUND_LAYERS];
  vec2 uMatTile[GROUND_LAYERS];
  vec3 uMatTint[GROUND_LAYERS];
  float uMatHBlend[GROUND_LAYERS];
  vec4 uMatAvgCol[GROUND_LAYERS];
  float uMatAvgRough[GROUND_LAYERS];
  float uGrassDensityByLayer[GROUND_LAYERS];
  vec2 uMatVar[GROUND_LAYERS];
  // (slice, min strip cover): the walked strip's own scanned ground. Inside the strip this
  // layer samples that array slice instead of its variant pick; (0, .) = no override, which
  // is every live pixel. Packed by config/materialVariants.trailScanTable.
  vec2 uMatTrailScan[GROUND_LAYERS];
  vec3 uMatVarGain[GROUND_SLICES];
  vec3 uMatVarBias[GROUND_SLICES];
};
