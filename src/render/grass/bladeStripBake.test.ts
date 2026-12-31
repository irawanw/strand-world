/* bladeStripBake.test.ts - the invariants CP2.3 can prove without a GL context.
 * What is NOT here: the bake itself (a draw needs a renderer, so its proof is the
 * `[bladeStrip] baked in N ms` line the boot prints, and the pixels CP2.4 shows). */
import { describe, expect, it } from 'vitest';
import { GRASS_STRIP_OFF, GRASS_STRIP_REAL } from '../../config/realismGrass';
import { stripUniforms, STRIP_GAIN_ENCODE, STRIP_U_PX, STRIP_V_PX } from './bladeStripBake';
import FRAG_SRC from '../../shaders/bladeStripBake.frag.glsl?raw';
import VERT_SRC from '../../shaders/bladeStripBake.vert.glsl?raw';
import ALBEDO_SRC from '../../shaders/grass/bladeFragAlbedo.glsl?raw';

/** The bake shader's vein loop bound: `for (int i = 1; i <= N; i++)`. */
function loopBound(src: string): number {
  const m = /for \(int i = 1; i <= (\d+)(?:\.0)?; i\+\+\)/.exec(src);
  return m ? Number(m[1]) : -1;
}

/** Source without its line comments: these tests read the shader's DIALECT, and a
 * comment that quotes the very keyword under test must not answer the question. */
function code(src: string): string {
  return src.split('\n').filter((l) => !l.trimStart().startsWith('//')).join('\n');
}

describe('blade albedo strip (CP2.3 R2)', () => {
  it('is switched off in the OFF arm and on in the real arm', () => {
    expect(GRASS_STRIP_OFF.strength).toBe(0);
    expect(GRASS_STRIP_REAL.strength).toBe(1);
  });

  it('maps every config number onto the uniform the bake shader reads', () => {
    const u = stripUniforms(GRASS_STRIP_REAL);
    const rib = u.uRib.value;
    const vein = u.uVein.value;
    const tip = u.uTip.value;
    expect([rib.x, rib.y]).toEqual([GRASS_STRIP_REAL.midribW, GRASS_STRIP_REAL.midribLight]);
    expect([vein.x, vein.y, vein.z]).toEqual([
      GRASS_STRIP_REAL.veins, GRASS_STRIP_REAL.veinDark, GRASS_STRIP_REAL.veinW
    ]);
    expect([tip.x, tip.y, tip.z]).toEqual([
      GRASS_STRIP_REAL.tipBrownFrom, GRASS_STRIP_REAL.tipBrownRagged, GRASS_STRIP_REAL.rootYellowTo
    ]);
    expect(u.uSpeckle.value).toBe(GRASS_STRIP_REAL.speckle);
  });

  it('seeds the bake from core/rng, so the strip is the same texture every boot', () => {
    const a = stripUniforms(GRASS_STRIP_OFF).uSeed.value;
    const b = stripUniforms(GRASS_STRIP_OFF).uSeed.value;
    expect(a).toBe(b);
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThan(1);
  });

  it('never asks the bake shader for more veins than its loop can reach', () => {
    const bound = loopBound(FRAG_SRC);
    expect(bound).toBeGreaterThan(0);
    for (const t of [GRASS_STRIP_OFF, GRASS_STRIP_REAL]) expect(t.veins).toBeLessThanOrEqual(bound);
  });

  it('pairs two stages of the SAME dialect, so the program links', () => {
    // glsl_check compiles one file at a time and cannot see a vert/frag mismatch:
    // the first version of this bake borrowed the post composite's GLSL3 vertex
    // stage, failed to link on the GPU, and left the strip black. The bake is a
    // plain ShaderMaterial, so both stages must be GLSL1 and must agree on vUv.
    const v = code(VERT_SRC);
    const f = code(FRAG_SRC);
    expect(v).toContain('varying vec2 vUv;');
    // and the vertex stage must NOT declare its own attributes: glsl_check reads
    // `attribute vec3 position` as a self-declaring GLSL3 stage and compiles it as
    // one, where `attribute` is a reserved word. three injects them anyway.
    expect(v).not.toMatch(/(attribute|in)\s+vec3\s+position/);
    expect(f).toContain('varying vec2 vUv;');
    expect(f).toContain('gl_FragColor');
    expect(`${v}\n${f}`).not.toMatch(/^\s*(in|out)\s+(vec|float)/m);
  });

  it('encodes the gain so a bright midrib survives an 8-bit target', () => {
    // An RGBA8 texel clamps at 1.0, so the brief's raw `lum` would bake config's
    // midribLight 1.12 as 1.0 and the rib could never be lighter than the blade.
    // The bake halves, CP2.4 doubles; three places must agree or the sward is 2x
    // bright or half bright, so they are pinned here.
    expect(STRIP_GAIN_ENCODE).toBe(0.5);
    expect(code(FRAG_SRC)).toContain('lum * 0.5');
    // The identity texel is R = 0.5 x 255 rounded, and it is only ever READ while
    // nothing samples the strip; CP2.4's own OFF arm multiplies by strength 0.
    expect(Math.round(STRIP_GAIN_ENCODE * 255)).toBe(128);
  });

  it('is a strip, not a square: long along the blade, thin across it', () => {
    expect(STRIP_U_PX).toBeGreaterThan(STRIP_V_PX);
  });
});

/* CP2.4: the OTHER half of the encode - the blade's fragment shader that reads the
 * strip. A unit test cannot render, but it can pin the three places that must agree
 * (the bake's halving, the texel, the sampler's doubling) and the guards that keep
 * the OFF arm bit-exact. The look itself is the plate pair in the CP2.4 report. */
describe('blade strip sampling (CP2.4 R2)', () => {
  const src = code(ALBEDO_SRC);
  /** The strip block: from its `#if` to the matching `#endif`. */
  const block = src.slice(src.indexOf('#if defined(REAL_GRASS_STRIP)'), src.indexOf('return wetAlbedo'));

  it('decodes the gain the bake halved, so the sward is neither 2x nor half', () => {
    expect(STRIP_GAIN_ENCODE).toBe(0.5);
    expect(1 / STRIP_GAIN_ENCODE).toBe(2);
    expect(block).toContain('st.r * 2.0');
  });

  it('rides one strength for all three terms, so ?rk=STRIP is bit-exact', () => {
    // Each term must collapse to its identity at strength 0: a bare `mix(1.0, ...)`
    // and two `mix(x, y, 0.0)`. A term that forgot uStripK would still be live under
    // the kill arm and the cost probe would price the wrong build.
    expect(block).toMatch(/albedo \*= mix\(1\.0, rib, uStripK\.x\)/);
    expect(block).toMatch(/tipMask \* uStripK\.x\)/);
    expect(block).toMatch(/st\.b \* uStripK\.z\)/);
    expect(block).toContain('uStripK.y'); // the brown's darkening, also config-fed
  });

  it('never lets moss read a texture shaped like a leaf', () => {
    expect(block).toContain('!defined(MOSS)');
    expect(block.indexOf('!defined(MOSS)')).toBeLessThan(block.indexOf('texture2D(uBladeStrip'));
  });

  it('maps the strip u along the blade and v across it', () => {
    // vAcross is -1..1 at the fold (grass.vert.glsl), so the strip's half-width is
    // the right half of its v axis: * 0.5 + 0.5. Get this wrong and every blade
    // shows one side of itself mirrored, or the veins land on the rib.
    expect(block).toMatch(/vec2\(up, vAcross \* 0\.5 \+ 0\.5\)/);
  });

  it('keeps the two colours in the hue the gate allows', () => {
    const t = GRASS_STRIP_REAL;
    // A dead tip is a desaturated yellow-brown: R > G > B, all under 1 linear.
    expect(t.tipBrown[0]).toBeGreaterThan(t.tipBrown[1]);
    expect(t.tipBrown[1]).toBeGreaterThan(t.tipBrown[2]);
    expect(Math.max(...t.tipBrown)).toBeLessThan(1);
    // A dead tip also reflects LESS than the living blade it replaces.
    expect(t.tipBrownK).toBeLessThan(1);
    // Root yellow is a shift toward red, not toward green (the sward's G/R gate).
    expect(t.rootYellow[0]).toBeGreaterThan(t.rootYellow[2]);
    expect(t.rootYellow[1]).toBe(1);
  });
});
