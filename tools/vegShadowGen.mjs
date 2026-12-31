/* vegShadowGen.mjs - build-time wiring for the plant shadow call sites.
 * The GLSL shadow chain uses sampler2DShadow and mat4 function parameters that
 * three's transpiler cannot lower. This module strips that block and rewires
 * vegKeyAt / vegShadowKey / bladeRootShade to the hand-written TSL twin, so the
 * GLSL stays authoritative without growing the generator past its line cap. */
import path from 'node:path';
const ROOT = path.join(import.meta.dirname, '..');

/** lib/shadow.glsl uses sampler2DShadow and mat4 function parameters, which the
 * GLSL->TSL transpiler cannot lower. Drop that whole block; the call sites are
 * replaced below with calls to the hand-written TSL twin (shadowTsl.ts). */
export function stripShadowChain(src) {
  const names = new Set(['shadowTaps', 'shadowMap', 'shadowPointInside',
    'shadowCascade', 'shadowInside', 'sunShadowAt', 'shadowProbe']);
  const out = [];
  let depth = -1;
  for (const line of src.split('\n')) {
    const t = line.trim();
    if (depth >= 0) {
      depth += (line.match(/\{/g) || []).length - (line.match(/\}/g) || []).length;
      if (depth <= 0) depth = -1;
      continue;
    }
    if (/^uniform\s+(?:highp\s+)?sampler2DShadow\b/.test(t)) continue;
    // FW2: a bare `uShadow` is the tree's GROUND MARK (radius/offset/strength),
    // not the sampler chain; only strip the uShadow* chain uniforms.
    if (/^uniform\s+(?:mat4|vec4|vec3)\s+uShadow(?!\s*;)/.test(t)) continue;
    const m = t.match(/^(?:float|vec[234]|void|int)\s+(\w+)\s*\(/);
    if (m && names.has(m[1])) {
      depth = (line.match(/\{/g) || []).length - (line.match(/\}/g) || []).length;
      if (depth <= 0) depth = -1;
      continue;
    }
    out.push(line);
  }
  return out.join('\n');
}

/** Replace one exported generated Fn with a hand-written TSL body. */
export function replaceExportedFn(js, name, body) {
  const start = js.indexOf(`export const ${name} = `);
  if (start < 0) return js;
  const next = js.indexOf('\nexport const ', start + 1);
  return js.slice(0, start) + body + '\n' + js.slice(next < 0 ? js.length : next + 1);
}

/** Route the generated plant shadow call sites to the terrain's compare-sampler
 * twin. Keeps the GLSL call sites authoritative while avoiding an untranspilable
 * sampler2DShadow chain. */
export function applyVegShadowTsl(js, defines = {}) {
  // A depth-only caster must not sample the map it is writing; its generated
  // variant omits this wiring, mirroring shaders/shadowDepth.frag.glsl.
  if ('SHADOW_PASS' in defines) return js;
  const touched = /\bvegKeyAt\b|\bvegShadowKey\b|\bbladeRootShade\b/.test(js);
  if (!touched) return js;
  const helper = path.join(ROOT, 'src/render/shared/vegShadowTsl.ts');
  js = js.replace(/^import \{/m, `import { vegSunShadow } from '${helper}';\nimport {`);
  js = replaceExportedFn(js, 'vegKeyAt', `export const vegKeyAt = /*@__PURE__*/ Fn( ( [ world, n, viewZ ] ) =>
  vegKeyLight( world.xz ).mul( vegSunShadow( world, n, viewZ ) ) );`);
  js = replaceExportedFn(js, 'vegShadowKey', `export const vegShadowKey = /*@__PURE__*/ Fn( ( [ key, world ] ) =>
  key.mul( vegSunShadow( world, vec3( 0.0, 1.0, 0.0 ),
    cameraViewMatrix.mul( vec4( world, 1.0 ) ).z.negate() ) ) );`);
  js = replaceExportedFn(js, 'bladeRootShade', `export const bladeRootShade = /*@__PURE__*/ Fn( ( [ bl ] ) => {
  const rootW = vec3( bl.xz.x, bl.groundY, bl.xz.y );
  return vegSunShadow( rootW, bl.gN,
    cameraViewMatrix.mul( vec4( rootW, 1.0 ) ).z.negate() );
}, { bl: 'Blade', return: 'float' } );`);
  return js;
}

