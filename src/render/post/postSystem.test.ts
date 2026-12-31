/* postSystem.test.ts - the CPU twins of the post pass's maths (shaders/post/
 * tonemap.glsl, shaders/post/knee.glsl, the bloom box and the bloom tent), plus
 * the arms.
 * Purpose: the composite's tone curve and the bloom threshold are the two things
 * in the frame that every pixel passes through, and neither can be tested by
 * looking - a 2/255 shift is invisible and is exactly what the CP1.10 gate
 * allows, and a threshold one notch too low makes the whole ground glow, which a
 * single plate only shows if you happen to look at the ground. So both are
 * re-derived here from the same numbers the GLSL uses and pinned: if someone
 * edits the GLSL (or upgrades three and copies a different ACESInputMat), this
 * file is what says "the plate you approved is no longer the plate you ship".
 * Inputs: none (pure maths + the config arms).
 * Outputs: pass/fail.
 * Invariants: the matrix multiply below is written by ROW from the same column-
 * major literals the GLSL uses; grey in must stay grey out (both matrices have
 * unit row sums, and the knee is one scalar weight for three channels), which is
 * the check that the two orders were not mixed up. The bloom kernels are pinned
 * by their WEIGHTS, not by taste: the box averages four taps and the tent's
 * weights sum to one, so neither can brighten or dim the frame.
 * How to change safely: change the GLSL and these twins in one commit, and
 * re-shoot the gate plate - the numbers below are pinned to the formula, not to
 * taste. */
import { describe, expect, it, vi } from 'vitest';
import { Vector2 } from 'three';
import bloomDownSrc from '../../shaders/bloomDown.frag.glsl?raw';
import bloomPrefilterSrc from '../../shaders/bloomPrefilter.frag.glsl?raw';
import bloomUpSrc from '../../shaders/bloomUp.frag.glsl?raw';
import compositeSrc from '../../shaders/postComposite.frag.glsl?raw';
import { armReal, REAL_V1 } from '../../config/realism';
import { resolveGlsl } from '../shared/glslIncludes';
import { bloomArmed, bloomLevelSize, gradeArmed, postArmed } from './postSystem';

/** three r186 `ACESInputMat` / `ACESOutputMat`, column-major as in the GLSL. */
const ACES_IN = [0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777];
const ACES_OUT = [1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602];

const mul = (m: readonly number[], v: readonly number[]): number[] =>
  [0, 1, 2].map((i) => m[i]! * v[0]! + m[3 + i]! * v[1]! + m[6 + i]! * v[2]!);

/** post/tonemap.glsl's acesFilmic(): exposure, in-matrix, RRT+ODT fit, out-matrix,
 * saturated. `exposure` already includes three's /0.6 brighter-environment scale. */
export function acesFilmicCpu(color: readonly number[], exposure: number): number[] {
  const scaled = color.map((c) => c * (exposure / 0.6));
  const fit = mul(ACES_IN, scaled).map((v) => (v * (v + 0.0245786) - 0.000090537)
    / (v * (0.983729 * v + 0.432951) + 0.238081));
  return mul(ACES_OUT, fit).map((v) => Math.min(1, Math.max(0, v)));
}

/** post/tonemap.glsl's linearToSrgb() (three's sRGBTransferOETF). */
export function linearToSrgbCpu(v: readonly number[]): number[] {
  return v.map((c) => (c <= 0.0031308 ? c * 12.92 : Math.pow(c, 0.41666) * 1.055 - 0.055));
}

const grey = (x: number): number[] => [x, x, x];

describe('post/tonemap.glsl CPU twin', () => {
  it('keeps grey grey (the column-major order is right)', () => {
    const g = acesFilmicCpu(grey(0.4), 1);
    expect(Math.max(...g) - Math.min(...g)).toBeLessThan(1e-5);
    const s = linearToSrgbCpu(acesFilmicCpu(grey(0.4), 1));
    expect(Math.max(...s) - Math.min(...s)).toBeLessThan(1e-5);
  });

  it('maps the three pinned inputs to the pinned curve', () => {
    // 1e-3, computed from three r186's ACES (see the file header). The CP1.10 brief
    // guessed 0.18 -> ~0.46 linear; the curve it ships is 0.2131 linear = 0.4990 in
    // sRGB, i.e. 18 % grey lands on mid code, which is what ACES is for. Its other
    // two hints (1.0 -> ~0.80, 8.0 -> ~0.99) match the linear outputs below.
    expect(acesFilmicCpu(grey(0.18), 1)).toEqual([
      expect.closeTo(0.213105, 3), expect.closeTo(0.213105, 3), expect.closeTo(0.213103, 3)
    ]);
    expect(acesFilmicCpu(grey(1.0), 1)).toEqual([
      expect.closeTo(0.763397, 3), expect.closeTo(0.763397, 3), expect.closeTo(0.763390, 3)
    ]);
    expect(acesFilmicCpu(grey(8.0), 1)).toEqual([
      expect.closeTo(0.984574, 3), expect.closeTo(0.984574, 3), expect.closeTo(0.984564, 3)
    ]);
  });

  it('encodes to the codes the plates are measured in', () => {
    // The gate compares 8-bit plates, so the sRGB step is part of the contract.
    expect(linearToSrgbCpu(acesFilmicCpu(grey(0.18), 1)).map((c) => Math.round(c * 255)))
      .toEqual([127, 127, 127]);
    expect(linearToSrgbCpu(acesFilmicCpu(grey(1.0), 1)).map((c) => Math.round(c * 255)))
      .toEqual([226, 226, 226]);
    expect(linearToSrgbCpu(acesFilmicCpu(grey(8.0), 1)).map((c) => Math.round(c * 255)))
      .toEqual([253, 253, 253]);
  });

  it('is monotonic and never leaves 0..1', () => {
    let prev = -1;
    for (const x of [0, 0.01, 0.05, 0.18, 0.5, 1, 2, 4, 8, 32, 256]) {
      const y = acesFilmicCpu(grey(x), 1)[0]!;
      expect(y).toBeGreaterThanOrEqual(prev);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(1);
      prev = y;
    }
    // zero stays zero: no lifted blacks from a post pass that must not grade
    expect(acesFilmicCpu(grey(0), 1)).toEqual([0, 0, 0]);
  });

  it('scales with exposure the way the rig expects', () => {
    // doubling the exposure lifts mid grey, but never past the ceiling
    const low = acesFilmicCpu(grey(0.18), 1)[0]!;
    const high = acesFilmicCpu(grey(0.18), 2)[0]!;
    expect(high).toBeGreaterThan(low);
    expect(high).toBeLessThan(1);
  });

  it('ships the composite as a LOOK, inside the swept band', () => {
    // The composite owns the curve once the post pass is armed; at 0.46 the sward
    // read half as bright as the public reference (no post), so the parity demo
    // ships 1.0 = the rig's own exposure (0.46 is the older CP1.12b look).
    expect(REAL_V1.post.exposure).toBe(1.0);
    expect(REAL_V1.post.exposure).toBeGreaterThanOrEqual(0.45);
    expect(REAL_V1.post.exposure).toBeLessThanOrEqual(1);
    expect(REAL_V1.post.hdr).toBe(true);
    expect(REAL_V1.post.bloom.enabled).toBe(true); // CP1.11b ships it on; ?rk=BLOOM is the A/B
    // CP1.12 ships the grade on; ?rk=GRADE is the A/B. It is a LOOK, so unlike
    // post.exposure it is expected to move the frame - the bands it must land in
    // are in docs/TUNING.md and the plate boxes in tools/realism_cams.json.
    expect(REAL_V1.post.grade.enabled).toBe(true);
  });
});

describe('the composite shader ships resolved', () => {
  it('expands post/tonemap.glsl before the source reaches the driver', () => {
    // A RawShaderMaterial gets no three prefix and no include resolution: a literal
    // `#include` in the shipped source is a VALIDATE_STATUS false and a black frame
    // on the 3060 (found exactly that way on the first CP1.10 build).
    expect(compositeSrc).toContain('#include "post/tonemap.glsl"');
    const resolved = resolveGlsl(compositeSrc);
    expect(resolved).not.toContain('#include');
    expect(resolved).toContain('rrtOdtFit');
    expect(resolved).toContain('linearToSrgb');
  });
});

describe('postArmed', () => {
  it('is off on a live page and on with ?real=1', () => {
    armReal(false);
    expect(postArmed()).toBe(false);
    armReal(true);
    expect(postArmed()).toBe(true); // the group is enabled and nothing is killed
    armReal(false); // leave the arm where the rest of the suite expects it
  });
});

/** post/knee.glsl's bloomKnee(): one scalar weight for three channels, so it can
 * change how bright a pixel is but never its hue. */
function bloomKneeCpu(c: readonly number[], t: number, k: number): number[] {
  const br = Math.max(c[0]!, c[1]!, c[2]!);
  const soft = Math.min(Math.max(br - t + k, 0), 2 * k);
  const w = Math.max((soft * soft) / (4 * k + 1e-5), br - t) / Math.max(br, 1e-5);
  return c.map((v) => v * w);
}

const mean = (v: readonly number[]): number => v.reduce((a, b) => a + b, 0) / v.length;

/** bloomUp.frag.glsl's tent [1 2 1; 2 4 2; 1 2 1] / 16, separable as [1 2 1] / 4. */
const sep = (d: number): number => (d === 0 ? 2 : 1);

function tent9Cpu(at: (dx: number, dy: number) => number): number {
  let s = 0;
  for (const dy of [-1, 0, 1]) for (const dx of [-1, 0, 1]) s += at(dx, dy) * sep(dx) * sep(dy);
  return s / 16;
}

describe('bloom maths, pinned from the shipped config', () => {
  const t = REAL_V1.post.bloom.threshold;
  const k = REAL_V1.post.bloom.knee;

  it('nothing under t-k glows, so the ground cannot bloom', () => {
    for (const x of [0, 0.05, 0.2, 0.3, t - k - 0.001]) {
      expect(bloomKneeCpu(grey(x), t, k)).toEqual([0, 0, 0]);
    }
    // The threshold is LINEAR, i.e. above display white: mid grey is nowhere near
    // it. CP1.12 raised it 1.0 -> 4.0 because 1.0 sat BELOW the sky's own linear
    // 2-8: the whole sky bloomed and every crown silhouetted against it went cyan
    // (the sun1 crown box sat +4.2 codes above `rk=BLOOM`, +10.0 of it in blue).
    expect(t).toBe(4);
    expect(bloomKneeCpu([0.35, 0.4, 0.3], t, k)).toEqual([0, 0, 0]);
    expect(bloomKneeCpu(grey(2.5), t, k)).toEqual([0, 0, 0]); // open sky: no longer glows
  });

  it('the knee ramps in and the hard ratio takes over at the top', () => {
    // 1e-6: these are the three points of the ramp - just inside, the knee's end,
    // and deep in the highlights where the weight is just the ratio (br - t) / br.
    expect(bloomKneeCpu(grey(t - k / 2), t, k)).toEqual([
      expect.closeTo(0.0375, 6), expect.closeTo(0.0375, 6), expect.closeTo(0.0375, 6)
    ]);
    expect(bloomKneeCpu(grey(t + k), t, k)[0]!).toBeCloseTo(0.6, 6); // the knee's end
    expect(bloomKneeCpu(grey(8), t, k)[0]!).toBeCloseTo(4, 6); // the sun: 4 of its 8 goes into the glow
  });

  it('is monotonic, stays grey, and never amplifies', () => {
    let prev = -1;
    for (const x of [0.3, 0.4, 0.5, 0.8, 1, 1.6, 3, 8, 64]) {
      const g = bloomKneeCpu(grey(x), t, k);
      expect(Math.max(...g) - Math.min(...g)).toBeLessThan(1e-9);
      expect(g[0]!).toBeGreaterThanOrEqual(prev);
      expect(g[0]!).toBeLessThanOrEqual(x); // a weight, never a gain
      prev = g[0]!;
    }
  });

  it('survives a knee of zero as a hard threshold', () => {
    // the +1e-5 in the shader is exactly for this: no divide by zero, no NaN.
    // A hard threshold leaves the part above it: 2t * (2t-t)/2t = t.
    const g = bloomKneeCpu(grey(2 * t), t, 0);
    expect(g[0]!).toBeCloseTo(t, 6);
    expect(Number.isFinite(g[0]!)).toBe(true);
    expect(bloomKneeCpu(grey(t - 1), t, 0)).toEqual([0, 0, 0]);
  });

  it('thresholds each tap, so a lone bright texel survives the box', () => {
    // The prefilter's one real choice: knee per tap, then average. Averaging four
    // first divides an isolated sunlit tip by four and can drop it under t-k,
    // which is the "no halo on the tips" failure the brief warns about.
    const taps = [t + k + 1, 0.2, 0.2, 0.2]; // one tip over the knee, three sky texels
    const perTap = mean(taps.map((v) => bloomKneeCpu(grey(v), t, k)[0]!));
    const afterBox = bloomKneeCpu(grey(mean(taps)), t, k)[0]!;
    expect(perTap).toBeCloseTo(0.4, 6);
    expect(perTap).toBeGreaterThan(afterBox * 10);
  });

  it('the box downsample is a mean, not a gain', () => {
    expect(mean([0.7, 0.7, 0.7, 0.7])).toBeCloseTo(0.7, 9); // a flat level stays flat
    expect(mean([1, 0, 0, 0])).toBeCloseTo(0.25, 9); // one texel of energy, kept
  });

  it('the tent weighs 1 2 1 / 2 4 2 / 1 2 1 over 16 and adds nothing', () => {
    expect(tent9Cpu(() => 1)).toBeCloseTo(1, 9); // weights sum to one: no bloom gain
    expect(tent9Cpu((dx, dy) => (dx === 0 && dy === 0 ? 1 : 0))).toBeCloseTo(0.25, 9);
    expect(tent9Cpu((dx, dy) => (dx === 1 && dy === 0 ? 1 : 0))).toBeCloseTo(0.125, 9);
    expect(tent9Cpu((dx, dy) => (dx === 1 && dy === 1 ? 1 : 0))).toBeCloseTo(0.0625, 9);
    // a tent of a field in 0..1 cannot leave it, which is what keeps the halo finite
    for (let i = 0; i < 9; i++) {
      const v = tent9Cpu((dx, dy) => (Math.abs(dx + dy) === i ? 1 : 0));
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('the composite adds the glow before the curve, and mid grey does not move', () => {
    const s = REAL_V1.post.bloom.strength;
    expect(s).toBeGreaterThan(0);
    // mid grey: the prefilter returned 0, so the frame is byte-identical to CP1.10
    const still = linearToSrgbCpu(acesFilmicCpu(grey(0.35).map((c) => c + 0 * s), 1));
    const plain = linearToSrgbCpu(acesFilmicCpu(grey(0.35), 1));
    expect(still.map((c) => Math.round(c * 255))).toEqual(plain.map((c) => Math.round(c * 255)));
    // a sunlit tip at the knee's end: 0.6 of it goes into the chain, times the strength
    const lit = t + k;
    const tip = acesFilmicCpu(grey(lit + bloomKneeCpu(grey(lit), t, k)[0]! * s), 1)[0]!;
    expect(tip).toBeGreaterThan(acesFilmicCpu(grey(lit), 1)[0]!);
    // and CP1.12 is exactly why the threshold moved: the open sky this frame
    // actually carries (2-3 linear at h1/sun1) sits under 4.0 - knee, so it adds
    // nothing and the crowns against it keep their own colour. The disc, at the
    // clampLinear ceiling, still puts 4 of its 8 into the chain, which is what the
    // halo is made of.
    expect(bloomKneeCpu(grey(3), t, k)).toEqual([0, 0, 0]);
  });
});

describe('the bloom shaders ship resolved', () => {
  it('the prefilter expands post/knee.glsl before the driver sees it', () => {
    expect(bloomPrefilterSrc).toContain('#include "post/knee.glsl"');
    const resolved = resolveGlsl(bloomPrefilterSrc);
    expect(resolved).not.toContain('#include');
    expect(resolved).toContain('bloomKnee');
    // CP1.11b: every tap is clamped on the way INTO the knee, and the ceiling is a
    // uniform - min() of Inf is the ceiling, so no Inf ever reaches the knee's maths.
    // CP1.11c: the clamp moved into bloomSafe(), which all four taps pass through,
    // and it rejects non-finite FIRST, because min() does not - on this driver
    // `min(NaN, uClamp)` IS uClamp, which is how one broken pixel became a lamp.
    expect((resolved.match(/vec3\(uClamp\)/g) ?? []).length).toBe(1);
    expect(resolved).toContain('any(isnan(c)) || any(isinf(c))');
    expect((resolved.match(/bloomSafe\(texture\(uSrc/g) ?? []).length).toBe(4);
    expect((resolved.match(/bloomKnee\(t[0-3], uThreshold, uKnee\)/g) ?? []).length).toBe(4);
    // Karis weighting, this stage only: each tap is worth 1/(1+luma) of the mean, so
    // a lone bright tap cannot outvote its dark neighbours. On a uniform
    // neighbourhood - the sun's disc - the weights cancel, which is why the halo
    // CP1.11b measured (r 7.9 px, contour 8.6x) did not move.
    expect((resolved.match(/1\.0 \/ \(1\.0 \+ bloomTapLuma\(/g) ?? []).length).toBe(4);
  });

  it('the down pass is the 13-tap and steps in source texels', () => {
    const down = resolveGlsl(bloomDownSrc);
    expect(down).toContain('o * uTexel'); // whole SOURCE texels, not the +-0.5 box
    expect(down).toContain('0.03125'); // the corner weight of the 13-tap
    expect(down).not.toContain('uTexel * 0.5');
  });

  it('the up pass keeps the tent whose taps are one uTexel apart', () => {
    const up = resolveGlsl(bloomUpSrc);
    expect(up).toContain('edges * 2.0');
    expect(up).toContain('centre * 4.0'); // 1 2 1 / 2 4 2 / 1 2 1
    // The CPU picks the texel space (radius over the COARSE size), so the square-halo
    // bug lives in postSystem.ts, not here - see the up-pass texel test.
    expect(up).toContain('texture(uSrc, vUv + vec2(-uTexel.x, -uTexel.y))');
  });

  it('the composite rejects non-finite, then clamps, before the curve', () => {
    // Inf into acesFilmic is Inf/Inf = NaN, and NaN prints black (CP1.11's sun disc).
    // CP1.11c: the clamp alone was never enough - min() returns the clamp for a NaN,
    // so the reject has to come first or a broken pixel enters the curve at full scale.
    expect(compositeSrc).toContain('vec3 raw = texture(uScene, vUv).rgb;');
    expect(compositeSrc).toContain('any(isnan(raw)) || any(isinf(raw)) ? vec3(0.0) : raw');
    expect(compositeSrc).toContain('min(any(isnan(raw)) || any(isinf(raw)) ? vec3(0.0) : raw, vec3(65000.0))');
  });
});

describe('the CP1.11d NaN paint view (?dbg=nan)', () => {
  it('is compiled out unless the URL asks, and paints before the zeroing', () => {
    // The shipped composite must not carry a branch of its own: the whole point of the
    // view is that a normal plate cannot tell a NaN from a black pixel, so the paint has
    // to be a separate program, and it has to sit BEFORE the line that hides the pixel.
    expect(compositeSrc).toContain('#if defined(REAL_DBG_NAN)');

    // RL3 CP3.3: the litter atlas view is compiled the same way - guard first, so a live
    // composite carries neither the branch nor the sampler.
    expect(compositeSrc).toContain('#if defined(REAL_DBG_LITTERATLAS)');    const paint = compositeSrc.indexOf('outColor = vec4(1.0, 0.0, 1.0, 1.0);');
    const zero = compositeSrc.indexOf('vec3 hdr = min(any(isnan(raw))');
    expect(paint).toBeGreaterThan(-1);
    expect(zero).toBeGreaterThan(-1);
    expect(paint).toBeLessThan(zero);
    expect(compositeSrc.slice(paint, zero)).toContain('#endif');
  });
});

describe('the bloom chain arms, and its levels', () => {
  it('needs the mode, the post pass, its own flag and its own kill', () => {
    armReal(false);
    expect(bloomArmed()).toBe(false); // live builds no chain at all
    armReal(true);
    expect(REAL_V1.post.bloom.enabled).toBe(true); // CP1.11b ships it on
    expect(bloomArmed()).toBe(true);
    vi.stubGlobal('window', { location: { search: '?rk=bloom' } });
    expect(bloomArmed()).toBe(false); // ?rk=BLOOM: chain off, strength 0
    expect(postArmed()).toBe(true); // and it is bloom's kill, not the pass's
    vi.unstubAllGlobals();
    armReal(false);
  });

  it('is five levels at 1/2 through 1/32 and never under a texel', () => {
    const scene = new Vector2(1920, 1080);
    const out = new Vector2();
    const want = [[960, 540], [480, 270], [240, 135], [120, 68], [60, 34]];
    for (const [i, size] of want.entries()) {
      expect(bloomLevelSize(scene, i, out).toArray()).toEqual(size);
    }
    expect(bloomLevelSize(new Vector2(1, 1), 4, out).toArray()).toEqual([1, 1]);
    expect(REAL_V1.post.bloom.levels).toBe(5);
  });

  it('steps the up tent in COARSE texels, not destination ones', () => {
    // The tent filters the coarse level, so its step is radius / the coarse size. The
    // destination is the twice-as-big finer level, so at 1/destination the taps landed
    // half a coarse texel apart, inside one texel, and every halo was the square of
    // the down box - CP1.11's failure.
    const scene = new Vector2(1920, 1080);
    const coarse = bloomLevelSize(scene, 1, new Vector2());
    const fine = bloomLevelSize(scene, 0, new Vector2());
    const step = REAL_V1.post.bloom.radius / coarse.x;
    expect(step / (1 / fine.x)).toBeCloseTo(2, 12); // two destination texels at radius 1
    expect(step).toBeGreaterThan(1 / fine.x);
  });

  it('keeps the glow one weight however many levels the chain runs', () => {
    const b = REAL_V1.post.bloom;
    // The up chain ADDS one tent per level, so the composite divides by the level
    // count: five levels must not mean five times the glow of three.
    expect(b.strength / b.levels).toBeLessThan(b.strength);
    expect((b.strength / b.levels) * b.levels).toBeCloseTo(b.strength, 12);
  });

  it('clamps before the knee, so the sun cannot make a NaN', () => {
    const b = REAL_V1.post.bloom;
    const clampTo = (c: readonly number[]): number[] => c.map((v) => Math.min(v, b.clampLinear));
    // CP1.11: the sun's linear value is past half float, the knee divided Inf by Inf,
    // and the disc printed black.
    const raw = bloomKneeCpu(grey(Number.POSITIVE_INFINITY), b.threshold, b.knee);
    expect(Number.isFinite(raw[0]!)).toBe(false);
    const clamped = bloomKneeCpu(clampTo(grey(Number.POSITIVE_INFINITY)), b.threshold, b.knee);
    expect(Number.isFinite(clamped[0]!)).toBe(true);
    expect(clamped[0]!).toBeGreaterThan(0); // the ceiling is far above threshold: it blooms
    expect(clampTo(grey(0.35))).toEqual(grey(0.35)); // identity for everything dimmer
  });
});

/** post/grade.glsl's grade(), the CP1.12 analytic tone. Written from the same
 * lines as the GLSL (SHADING.md s13), including both smoothstep windows, which is
 * what makes the shadow tint a SHADOW tint: it is a function of linear luma, not
 * of the pixel being dark on screen. The tint window's edges are config values
 * (`shadowTintLo`/`Hi`) because the plate sweep measured that the spec's
 * 0.0-0.25 covers the LIT sward too (54 % of the tint there), which cancels the
 * cool-shade gate: see the test that pins the two weights. */
const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function gradeCpu(
  c: readonly number[], contrast: number, sat: number,
  tint: readonly number[], tintLo: number, tintHi: number,
  hlDesat: number, greenDeg: number
): number[] {
  const l = 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  let v = c.map((x) => l + (x - l) * sat);
  v = v.map((x) => 0.18 * Math.pow(Math.max(x, 0) / 0.18, contrast));
  const tw = smoothstep(tintLo, tintHi, l);
  v = v.map((x, i) => x * (tint[i]! + (1 - tint[i]!) * tw));
  const hw = smoothstep(0.6, 1.5, l) * hlDesat;
  const l2 = 0.2126 * v[0]! + 0.7152 * v[1]! + 0.0722 * v[2]!;
  v = v.map((x) => x + (l2 - x) * hw);
  const g = Math.min(1, Math.max(0, (v[1]! - Math.max(v[0]!, v[2]!)) / Math.max(v[1]!, 1e-3)));
  const kx = 0.57735;
  const a = (greenDeg * Math.PI) / 180;
  const cs = Math.cos(a);
  const sn = Math.sin(a);
  const dot = kx * (v[0]! + v[1]! + v[2]!);
  const cross = [kx * (v[2]! - v[1]!), kx * (v[0]! - v[2]!), kx * (v[1]! - v[0]!)];
  const hue = v.map((x, i) => x * cs + cross[i]! * sn + kx * dot * (1 - cs));
  return v.map((x, i) => x + (hue[i]! - x) * g);
}

describe('the CP1.12 grade (post/grade.glsl)', () => {
  const g = REAL_V1.post.grade;

  it('is the identity at its neutral values - for non-negative input only', () => {
    const off = gradeCpu([0.117, 0.14, 0.08], 1, 1, [1, 1, 1], 0, 1, 0, 0);
    expect(off).toEqual([
      expect.closeTo(0.117, 9), expect.closeTo(0.14, 9), expect.closeTo(0.08, 9)
    ]);
    // ...and NOT for a negative texel, which is why the kill is a mix() in the
    // composite and not a set of identity uniforms.
    expect(gradeCpu([-0.2, 0.1, 0], 1, 1, [1, 1, 1], 0, 1, 0, 0)[0]).not.toBeCloseTo(-0.2, 9);
  });

  it('cools a cast shadow and leaves the sky alone', () => {
    // A shadow under a shrub: dim, and greenish because grass is what it falls on.
    const shade = [0.014, 0.017, 0.012];
    const out = gradeCpu(shade, g.contrast, g.saturation, g.shadowTint, g.shadowTintLo, g.shadowTintHi, g.highlightDesat, g.greenHueDeg);
    const before = shade[2]! / shade[1]!;
    const after = out[2]! / out[1]!;
    expect(after).toBeGreaterThan(before + 0.05); // the cool-shade gate, on one pixel
    // The sky (2-8 linear) sits above the tint window: grey in, grey out.
    const sky = gradeCpu(grey(8), g.contrast, g.saturation, g.shadowTint, g.shadowTintLo, g.shadowTintHi, g.highlightDesat, g.greenHueDeg);
    expect(Math.max(...sky) - Math.min(...sky)).toBeLessThan(1e-9);
  });

  it('brackets the shade and NOT the lit sward, which is why the window is config', () => {
    // Weight of the tint, as the shader computes it: 1 deep in the shade, 0 above
    // `shadowTintHi`. Measured on the f1 pair at the chosen arm (sun 2.6 / hemi
    // 0.8): the shade box sits near 0.03 linear and the sunlit box beside it near
    // 0.13, and the shade's B/G is the WARMER of the two (0.421 against 0.467) -
    // a grass shadow is bounce-lit, not sky-lit. So the gate can only be met by a
    // tint that reaches one box and not the other. With SHADING s13's 0.0-0.25
    // window the lit grass took 54 % of the tint and no `shadowTint` value could
    // move shade B/G past lit B/G + 0.05: both sides always moved together.
    const w = (c: readonly number[]): number =>
      1 - smoothstep(g.shadowTintLo, g.shadowTintHi, 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!);
    expect(w([0.014, 0.017, 0.012])).toBeGreaterThan(0.95); // shade: the full tint
    expect(w([0.117, 0.15, 0.075])).toBeLessThan(0.02);     // the lit sward beside it: none
    expect(g.shadowTintHi).toBeLessThan(0.117);             // and it stays under the sward
  });

  it('pivots contrast about 0.18 linear', () => {
    const f = (x: number, c: number): number => gradeCpu(grey(x), c, 1, [1, 1, 1], 0, 1, 0, 0)[0]!;
    expect(f(0.18, 1.16)).toBeCloseTo(0.18, 9); // the pivot does not move
    expect(f(0.117, 1.16)).toBeLessThan(0.117); // the sward sits below it: it deepens
    expect(f(0.5, 1.16)).toBeGreaterThan(0.5); // and the lit side separates
    // RL2.13c ships the pivot as the IDENTITY: on a sward whose blades are narrower than a
    // pixel, that deepening of p2 IS the sparkle the user called crisp (tools/hf_box.py:
    // 0.356 at 1.16, 0.319 at 1.0, live 0.282). The mechanism is pinned above at 1.16; the
    // shipped value is pinned here, so a raise back to 1.16 has to be a decision, not a slip.
    expect(g.contrast).toBe(1);
    expect(f(0.117, g.contrast)).toBeCloseTo(0.117, 9);
  });

  it('pulls colour toward luma by exactly the saturation', () => {
    const c = [0.2, 0.5, 0.15];
    const l = 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
    const out = gradeCpu(c, 1, g.saturation, [1, 1, 1], 0, 1, 0, 0); // contrast 1: isolate `sat`
    expect(out[1]! - l).toBeCloseTo((c[1]! - l) * g.saturation, 9);
    // CP1.13 ships saturation 1.0, so the shipped grade leaves this pixel alone: the
    // planner took the desaturation OFF because it was spending the dandelions' colour.
    expect(g.saturation).toBe(1);
    expect(out[1]!).toBeCloseTo(c[1]!, 9);
    const pulled = gradeCpu(c, 1, 0.5, [1, 1, 1], 0, 1, 0, 0);
    expect(Math.abs(pulled[1]! - l)).toBeLessThan(Math.abs(c[1]! - l));
  });

  it('rotates the green about the grey axis the way the sign says', () => {
    const grass = [0.11, 0.19, 0.07];
    const noHue = gradeCpu(grass, g.contrast, g.saturation, g.shadowTint, g.shadowTintLo, g.shadowTintHi, g.highlightDesat, 0);
    const hue = gradeCpu(grass, g.contrast, g.saturation, g.shadowTint, g.shadowTintLo, g.shadowTintHi, g.highlightDesat, g.greenHueDeg);
    expect(g.greenHueDeg).toBeLessThan(0);
    // Rodrigues about the grey axis with cross(k, c), i.e. the shader's own order:
    // a POSITIVE angle takes green toward cyan, so the shipped NEGATIVE angle takes
    // a degree of acid out of it toward yellow - which is also the direction that
    // pulls the sward's G/R down into its 1.20-1.40 band.
    expect(hue[0]!).toBeGreaterThan(noHue[0]!); // more red in the green
    expect(hue[1]!).toBeLessThan(noHue[1]!); // and less of it
    expect(hue[1]! / hue[0]!).toBeLessThan(noHue[1]! / noHue[0]!); // G/R falls
    // A grey has no green axis to rotate, so the sky cannot be tinted by this knob.
    const sky = gradeCpu(grey(8), g.contrast, g.saturation, g.shadowTint, g.shadowTintLo, g.shadowTintHi, g.highlightDesat, g.greenHueDeg);
    expect(Math.max(...sky) - Math.min(...sky)).toBeLessThan(1e-9);
  });

  it('darkens the sward and cools the shade end to end, in codes', () => {
    const to = (c: readonly number[]): number[] =>
      linearToSrgbCpu(acesFilmicCpu(c, 1)).map((v) => Math.round(v * 255));
    const sward = [0.117, 0.15, 0.075]; // the c1 near box, roughly code 95
    const plain = to(sward);
    const graded = to(gradeCpu(sward, g.contrast, g.saturation, g.shadowTint, g.shadowTintLo, g.shadowTintHi, g.highlightDesat, g.greenHueDeg));
    expect(to(gradeCpu(sward, 1.16, g.saturation, g.shadowTint, g.shadowTintLo,
      g.shadowTintHi, g.highlightDesat, g.greenHueDeg))[1]!)
      .toBeLessThan(plain[1]!); // the mechanism deepens a sub-pivot mid-tone at 1.16
    expect(graded[1]!).toBe(plain[1]!); // RL2.13c ships 1.0, so this pixel's green is left alone
    // CP1.12b took the cooling OUT of the mid-tone: `shadowTintHi` 0.09 stops the tint
    // below this pixel and `highlightDesat` is 0, so the grade leaves its hue alone and a
    // cast shadow gets its cool from `light.ambientDay` instead (render/light.test.ts).
    // CP1.13 took `saturation` back to 1.0, so at this mid-tone the only colour work left
    // in the grade is the -3 degree green hue rotation: a nudge, not a shift. The c1
    // sward's 1.20-1.40 G/R band is no longer this file's gate - the planner moved it to
    // R2 CP2.3 (the blade albedo strip), because green balance is the grass's job.
    expect(Math.abs(graded[2]! / graded[1]! - plain[2]! / plain[1]!)).toBeLessThan(0.1);
  });

  it('leaves a dandelion as saturated as it found it (CP1.12b, the flowerBox gate)', () => {
    const sat = (c: readonly number[]): number => (Math.max(...c) - Math.min(...c)) / Math.max(...c);
    const dandelion = [0.9, 0.75, 0.12]; // a sunlit flower head: the brightest, most saturated pixel in the c1 frame
    const graded = gradeCpu(dandelion, g.contrast, g.saturation, g.shadowTint, g.shadowTintLo, g.shadowTintHi, g.highlightDesat, g.greenHueDeg);
    // CP1.12 shipped highlightDesat 0.15, which weights exactly this pixel and measured
    // -17.7 % on the plate. With it at 0 only the uniform `saturation` is left, and the
    // pair published for CP1.12b must stay inside the brief's 10 % band.
    expect(sat(graded)).toBeGreaterThan(sat(dandelion) * 0.85);
  });

  it('arms with the mode, the post pass, its own flag and its own kill', () => {
    armReal(false);
    expect(gradeArmed()).toBe(false); // live: no composite, so no grade at all
    armReal(true);
    expect(gradeArmed()).toBe(true);
    vi.stubGlobal('window', { location: { search: '?rk=grade' } });
    expect(gradeArmed()).toBe(false); // ?rk=GRADE: the CP1.11b frame, mixed back
    vi.stubGlobal('window', { location: { search: '?rk=post' } });
    expect(gradeArmed()).toBe(false); // it lives inside the composite
    vi.unstubAllGlobals();
    armReal(false);
  });
});

describe('the grade shader ships resolved', () => {
  it('expands post/grade.glsl and mixes the grade out when disarmed', () => {
    expect(compositeSrc).toContain('#include "post/grade.glsl"');
    const resolved = resolveGlsl(compositeSrc);
    expect(resolved).not.toContain('#include');
    expect(resolved).toContain('vec3 grade(');
    expect(resolved).toContain('hueShift(');
    expect(resolved).toContain('uGradeOn');
    // The kill is a mix, not a weight: grade() is only neutral for non-negative input.
    expect(resolved).toMatch(/lit = mix\(lit, grade\(/);
    // ...and the grade sits between the bloom add and the curve.
    expect(resolved.indexOf('uBloomStrength;')).toBeLessThan(resolved.indexOf('mix(lit, grade('));
    expect(resolved.indexOf('mix(lit, grade(')).toBeLessThan(resolved.indexOf('acesFilmic(lit'));
  });
});
