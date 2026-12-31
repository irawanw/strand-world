/* forbTslFix.mjs - the two WebGPU-only fixes the forb vertex generator needs.
 * Purpose: keep glsl2tsl.mjs generic. The GLSL stays the single source of truth
 * for WebGL; these edits make the GENERATED TSL drawable on WebGPU.
 * Inputs: the generated module source for forb.vert.glsl.
 * Outputs: the same source with packed template attributes and inlined helpers.
 * How to change safely: re-run the paired flower plate after any shader edit. */
export function applyForbFix(js) {
  /* WebGPU caps vertex buffers at 8; the template has 9 attributes. The four
   * per-vertex scalars travel as one vec4; WebGL keeps its own layout. */
  js = js.replace(
    "export const aPart = attribute( 'aPart', 'float' );\nexport const aT = attribute( 'aT', 'float' );\nexport const aSide = attribute( 'aSide', 'float' );",
    "export const aTpl = attribute( 'aTpl', 'vec4' );\nexport const aPart = aTpl.x;\nexport const aT = aTpl.z;\nexport const aSide = aTpl.w;"
  );
  js = js.replace("export const aIdx = attribute( 'aIdx', 'float' );", 'export const aIdx = aTpl.y;');
  /* Fn() emits a WGSL function where attributes are out of scope (unresolved
   * aSeed). Zero-argument helpers must inline at the call site instead. */
  const inlines = [
    ['plantKey', 'fract( aSeed ).mul( 4096.0 )'],
    ['stemIndex', 'select( aPart.greaterThan( 1.5 ), floor( aIdx.div( uHeadQuads ) ), aIdx )'],
  ];
  for (const [name, body] of inlines) {
    const re = new RegExp(
      `export const ${name} = /\\*@__PURE__\\*/ Fn\\( \\(\\) => \\{[\\s\\S]*?\\n\\}(?:, \\{ return: 'float' \\})? \\);`
    );
    js = js.replace(re, `export const ${name} = () => ${body};`);
  }
  return js;
}
