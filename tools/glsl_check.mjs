/* glsl_check.mjs - compile every src/shaders/*.glsl entry LOCALLY before the
 * 3060 round trip.
 * Resolves the `#include "lib/x.glsl"` markers exactly like
 * src/render/shared/glslIncludes.ts (flat concat, no recursion), prepends the
 * three.js-style WebGL2 prefix stub, and runs glslangValidator. Catches the
 * two failure classes that cost real shots: missing parens/semicolons AND
 * undeclared identifiers inside a chunk (the `pf` bug). NOT a full three
 * compile - if a shader starts using another three builtin, extend COMPAT_*.
 * Usage: node tools/glsl_check.mjs [--quiet]   (exit 1 on any error) */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const SHADERS = path.join(ROOT, 'src', 'shaders');

/* The resolver of glslIncludes.ts, fs-backed: RECURSIVE with a seen-set (a
 * chunk requested twice expands to nothing the second time). Bare `#include`
 * tokens in chunk COMMENTS (macro.glsl) are rewritten away - glslang's
 * preprocessor trips on them without GL_GOOGLE_include_directive. */
const resolve = (src, seen = new Set()) =>
  src
    .replace(/#include(?!\s*")/g, '//include')
    .replace(/#include "([^"]+)"/g, (_m, name) => {
      if (seen.has(name)) return '';
      seen.add(name);
      return resolve(readFileSync(path.join(SHADERS, name), 'utf8'), seen);
    });

/* What three's WebGL2 prefix does for a GLSL1 ShaderMaterial: three ALWAYS
 * compiles #version 300 es and compat-defines the GLSL1 tokens (that is why
 * textureSize/fwidth just work in production). Same trick here. Files that
 * already carry a #version (the render passes, THREE.GLSL3) get NO prefix -
 * they declare their own builtins. */
const COMPAT_V = `#version 300 es
#define attribute in
#define varying out
#define texture2D texture
#define textureCube texture
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DArray;
precision highp samplerCube;
in vec3 position;
in vec3 normal;
in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform mat4 viewMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
`;
const COMPAT_F = `#version 300 es
#define varying in
#define texture2D texture
#define textureCube texture
#define gl_FragColor pc_fragColor
out highp vec4 pc_fragColor;
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DArray;
precision highp samplerCube;
uniform mat4 viewMatrix;
uniform vec3 cameraPosition;
`;

const tmp = mkdtempSync('/tmp/glslchk-');
const files = readdirSync(SHADERS).filter((f) => f.endsWith('.glsl'));
let bad = 0;
let checked = 0;
/* three's GLSL3 passes (glslVersion: GLSL3) declare their own builtins and get
 * #version from three, not the source text - detect and skip the stub. */
const selfDeclared = (src) => /(^|\n)\s*(in|attribute) vec3 position/.test(src);
/* Program variants each material compiles (its `defines`): every one is checked,
 * because a stage can break only under one define (grass MOSS / NEAR). Keep in
 * step with the materials' `defines:` objects. Debug views compile in the
 * terrain's STRAND_DEBUG_VIEWS variant. */
const VARIANTS = {
  // tuft fans / row-snap LOD / sward shade: G_TUFT (?gTuft), G_LOD (?gLod),
  // G_SHADE (?gShade) on the blade/turf and NEAR programs, incl. their combinations.
  'grass.vert.glsl': ['', 'MOSS', 'NEAR', 'G_TUFT', 'NEAR G_TUFT', 'G_LOD', 'NEAR G_LOD', 'G_TUFT G_LOD', 'G_SHADE', 'NEAR G_SHADE', // CP1.6: the sward receives the sun's shadow at the blade root
    'REAL_SHADOW', 'REAL_SHADOW SHADOW_PCF=5', 'G_SHADE REAL_SHADOW SHADOW_PCF=5', 'REAL_SHADOW KILL_REAL_SHADOW',
    // RL2.2e: the tangent normal compiles with the shape group and not without it.
    'REAL_GRASS_SHAPE', 'REAL_GRASS_SHAPE REAL_GRASS_TNORMAL', 'REAL_CARDS', 'REAL_SHADOW REAL_CARDS'],
  // CP2.6: the plume card bake (no defines - one program).
  'plumeCardBake.frag.glsl': [''],
  'grass.frag.glsl': ['', 'MOSS', 'NEAR', 'G_SHADE', 'NEAR G_SHADE', 'REAL_SHADOW', 'REAL_SHADOW SHADOW_PCF=5', 'G_SHADE REAL_SHADOW SHADOW_PCF=5', 'REAL_SHADOW KILL_REAL_SHADOW',
    // CP2.4: the blade strip is its own define; both dialects must compile.
    'REAL_GRASS_STRIP', 'G_SHADE REAL_GRASS_STRIP', 'REAL_GRASS_STRIP KILL_REAL_GRASS_STRIP',
    // CP2.4b PROPOSAL: the blade tint, with and without its kill.
    'REAL_GRASS_TINT', 'REAL_GRASS_TINT KILL_REAL_GRASS_TINT'],
  // CP1.4: the caster depth fragment. '' is the stone caster (no cut at all); ALPHA_TEX
  // names the coverage sampler of the kind - the leaf sprite for a crown or a shrub mesh,
  // the baked atlas for a shrub card - and ALPHA_LEAF gates the cut on `vLeaf`, because the
  // same mesh carries solid bark (cutting a trunk on the leaf map is the V1a bug).
  'shadowDepth.frag.glsl': ['', 'ALPHA_TEX=uLeaf', 'ALPHA_TEX=uLeaf ALPHA_LEAF',
    'ALPHA_TEX=uAtlas'],
  // SHADOW_PASS is the depth variant of the same vertex shader (CP1.4: the ground mark
  // under a crown must not cast); REAL_SHADOW is the receive path through lib/vegFrag.glsl.
  'bush.vert.glsl': ['', 'CARD', 'SHADOW_PASS', 'CARD SHADOW_PASS'],
  'bush.frag.glsl': ['', 'CARD', 'REAL_SHADOW', 'CARD REAL_SHADOW'],
  // TE1: the grove's ez-tree materials compile the TB1 HERO terms (PBR bark + the
  // leaf sprite's own colour) as the DEFAULT real-mode tree, so the HERO combos are
  // compile-checked here, not just by the hero lab.
  // TE1: the grove's ez-tree materials compile the TB1 HERO terms (PBR bark + the
  // leaf sprite's own colour) as the DEFAULT real-mode tree, so HERO is
  // compile-checked here and not only by the hero lab. The shadow depth program
  // builds its OWN defines (vegKindShadowCast.ts) and never inherits HERO, so no
  // HERO+SHADOW_PASS combo exists - and `t3LeafNormal` writes vLeafHue, which only
  // the colour program declares.
  'tree.vert.glsl': ['', 'IMPOSTOR', 'SHADOW_PASS', 'IMPOSTOR SHADOW_PASS', 'HERO', 'TREE3D', 'TREE3D HERO'],
  'tree.frag.glsl': ['', 'IMPOSTOR', 'REAL_SHADOW', 'IMPOSTOR REAL_SHADOW', 'HERO', 'REAL_SHADOW HERO', 'TREE3D', 'TREE3D HERO'],
  // The billboard's own vertex shader. CP1.5 draws it into the two far cascades, so the
  // depth variant must compile - and its SHADOW_PASS branch reads uSunDir, which the colour
  // variant never declares, so the two variants are genuinely different programs.
  'impostor.vert.glsl': ['', 'IMPOSTOR', 'SHADOW_PASS', 'IMPOSTOR SHADOW_PASS'],
  // ground shell + sward shade: the shell needs G_SHELL; the grass floor shade needs G_SHADE.
  // FARBAKE = the far-colour bake pass (?farCol=1, render/terrain/farColourBake.ts).
  'terrain.vert.glsl': ['', 'FARBAKE'],
  'terrain.frag.glsl': ['', 'STRAND_DEBUG_VIEWS', 'G_SHELL', 'G_SHADE', 'G_SHELL G_SHADE', 'FARBAKE',
    // the cost-probe kill arms (`?tk=`, debug/kills.ts): a stage can break only
    // under one of them, and a broken one shows up as a lost boot on the 3060.
    'KILL_ALLFRAG', 'KILL_ALL', 'KILL_CLOUD', 'KILL_FOG', 'KILL_SPEC', 'KILL_STRATA', 'KILL_NOHEX',
    'KILL_NOTRI', 'KILL_LAY2', 'KILL_NOTEX', 'KILL_NORM', 'KILL_SRAO', 'KILL_RULES', 'KILL_MICRO',
    'KILL_BIOME', 'KILL_MOSS', 'KILL_STREAK',
    // the real-mode shadow (`?real=1`, docs/realism/R1): the chunk must compile with one tap,
    // with the five, and killed by `?rk=shadow`.
    'REAL_SHADOW', 'REAL_SHADOW SHADOW_PCF=5', 'REAL_SHADOW KILL_REAL_SHADOW',
    // CP1.7: the sward cavity floor. Its uniform is declared INSIDE the guard, so the guard
    // and the term must compile together, with and without the shadow, and killed.
    'REAL_SWARD', 'REAL_SHADOW REAL_SWARD', 'G_SHADE REAL_SWARD', 'REAL_SWARD KILL_REAL_SWARD',
    // R3 CP3.2: the thatch floor under the sward. Its uniform is declared INSIDE its own
    // guard (like uFloorDark), so both arms must compile - the real one alone, killed by
    // `?rk=GROUND`, and riding alongside the two terms it reads next to (SWARD's cavity
    // multiply and the shadow).
    'REAL_GROUND', 'REAL_GROUND KILL_REAL_GROUND', 'REAL_GROUND REAL_SWARD REAL_SHADOW',
    // CP2.5c: the ground's canopy stand-in (lib/bladeCover.glsl + groundGrassFloor). It runs
    // in live as well (user 09:50), so '' compiles the ON arm; these are the real arm and the
    // two kill arms (`?tk=STANDIN` compiles it out, `?rk=STANDIN` pins cover to 1).
    'KILL_STANDIN', 'REAL_STANDIN', 'REAL_STANDIN KILL_REAL_STANDIN',
    // RL2.5c-3: the baked mottle inside the stand-in (`?tk=MOTT`), on its own and with the
    // whole stand-in gone (the nested guard must compile in both orders).
    'KILL_MOTT', 'KILL_STANDIN KILL_MOTT',
    // the realism debug views (61 probes the shadow lookup) only exist with both defines.
    'STRAND_DEBUG_VIEWS REAL_SHADOW SHADOW_PCF=5'],
  // the scanned stones receive the same term (lib/vegLight.glsl `vegKeyAt`) and cast through
  // shadowDepth.frag.glsl; '' is the live program, which must stay compilable alone.
  'scatter.frag.glsl': ['', 'REAL_SHADOW', 'REAL_SHADOW SHADOW_PCF=5', 'REAL_SHADOW KILL_REAL_SHADOW'],
  // CP1.6: the forbs and their near heads receive the same term (forb.frag / forbHead*.frag).
  'forb.frag.glsl': ['', 'REAL_SHADOW', 'REAL_SHADOW SHADOW_PCF=5', 'REAL_SHADOW KILL_REAL_SHADOW'],
  'forbHead.frag.glsl': ['', 'REAL_SHADOW', 'REAL_SHADOW SHADOW_PCF=5', 'REAL_SHADOW KILL_REAL_SHADOW'],
  'forbHeadDandelion.frag.glsl': ['', 'REAL_SHADOW', 'REAL_SHADOW SHADOW_PCF=5', 'REAL_SHADOW KILL_REAL_SHADOW'],
  'forbHeadPoppy.frag.glsl': ['', 'REAL_SHADOW', 'REAL_SHADOW SHADOW_PCF=5', 'REAL_SHADOW KILL_REAL_SHADOW'],
  'forbHeadYarrow.frag.glsl': ['', 'REAL_SHADOW', 'REAL_SHADOW SHADOW_PCF=5', 'REAL_SHADOW KILL_REAL_SHADOW']
};
const jobs = files.flatMap((f) => (VARIANTS[f] ?? ['']).map((def) => ({ f, def })));
for (const { f, def } of jobs) {
  const stage = f.endsWith('.vert.glsl') ? 'vert' : f.endsWith('.frag.glsl') ? 'frag' : null;
  if (!stage) continue;
  checked++;
  const src = (def ? `${def.split(' ').map((d) => {
    // `NAME` defines it empty; `NAME=VALUE` (a knob, e.g. SHADOW_PCF=5) gives it the value.
    const at = d.indexOf('=');
    return at < 0 ? `#define ${d}` : `#define ${d.slice(0, at)} ${d.slice(at + 1)}`;
  }).join('\n')}\n` : '') +
    resolve(readFileSync(path.join(SHADERS, f), 'utf8'));
  const prefix = src.includes('#version')
    ? ''
    : selfDeclared(src)
      ? '#version 300 es\n'
    : stage === 'vert'
      ? COMPAT_V
      : COMPAT_F;
  const p = path.join(tmp, `${f}${def ? `.${def.replace(' ', '+')}` : ''}.${stage}`);
  writeFileSync(p, prefix + src);
  try {
    execFileSync('glslangValidator', [p], { stdio: 'pipe' });
    if (!process.argv.includes('--quiet')) console.log(`ok   ${f}${def ? ` [${def}]` : ''}`);
  } catch (e) {
    bad++;
    console.log(`FAIL ${f}${def ? ` [${def}]` : ''}`);
    console.log(String(e.stdout).trim().split('\n').slice(0, 12).join('\n'));
  }
}
console.log(
  bad === 0 ? `glsl_check: ${checked} entries clean` : `glsl_check: ${bad} FAILED`
);
process.exit(bad === 0 ? 0 : 1);
