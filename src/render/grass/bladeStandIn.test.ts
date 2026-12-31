/* bladeStandIn.test.ts - CP2.5c (docs/realism/R2_grass.md): the ground stands in for the
 * canopy where the blades stop being drawn, in BOTH modes (user 09:50: "It happened before
 * realism, an old bug - we must make it seamless when walking").
 *
 * What this pins, and why each one is a bug waiting to come back:
 *  1. ONE fade. `uRankR0` is gone: the blades and the ground read r0 out of the same
 *     `uBladeCover`, so a tuning change cannot move one of them and open a ring.
 *  2. The OFF arm is an identity. Killed, `cover` is pinned to 1, which makes the cavity
 *     multiplies CP1.7's and the stand-in weight exactly 0 - the brief's
 *     "`rk=STANDIN` restores the previous plate exactly".
 *  3. Both kill arms exist, because the term runs in live too: `?tk=STANDIN` compiles it
 *     out of both modes, `?rk=STANDIN` is the real arm's A/B.
 *  4. The values are per mode and the wrap is COPIED from the blades, not invented. */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { REAL_KILLS, TERRAIN_KILLS } from '../../debug/kills';
import { GRASS_STANDIN_LIVE, GRASS_STANDIN_REAL } from '../../config/grass/standIn';

const read = (p: string): string => readFileSync(new URL(p, import.meta.url), 'utf8');
const cover = read('../../shaders/lib/bladeCover.glsl');
const floor = read('../../shaders/ground/groundGrassFloor.glsl');
const place = read('../../shaders/grass/bladePlace.glsl');

describe('CP2.5c the ground stands in for the canopy', () => {
  it('has one blade fade: no second r0 uniform anywhere in the shaders', () => {
    expect(cover).toContain('uniform vec3 uBladeCover;');
    expect(cover).toContain('float bladeShareAt(float d)');
    expect(cover).toContain('float bladeCoverAt(float d)');
    expect(cover).toContain('return share * keep;'); // 0 where nothing is drawn
    expect(place).toContain('bl.share = iQuality * max(bladeShareAt(bl.d), uRankSMin);');
    expect(read('../../shaders/grass/bladeUniforms.glsl')).not.toContain('uniform float uRankR0');
    for (const f of ['bladePlace', 'bladeHeight', 'bladeGround']) {
      expect(read(`../../shaders/grass/${f}.glsl`)).not.toContain('uRankR0');
    }
    // the ground gets the same triple from the same source the blades do
    expect(read('../materials/groundUniformGroups.ts')).toContain('layoutParams(GRASS_V1.grass)');
    expect(read('../grass/grassKindUniforms.ts')).toContain('uBladeCover');
  });

  it('is an identity when killed and cavity-safe when not', () => {
    expect(floor).toContain('#if defined(KILL_STANDIN) || defined(KILL_REAL_STANDIN)');
    expect(floor).toContain('float cover = 1.0;');
    expect(floor).toContain('float cover = bladeCoverAt(gi.viewZ);');
    // the cavity terms only exist under blades; the stand-in weight is 0 where cover is 1
    expect(floor).toContain('smoothstep(0.6, 0.9, gd) * cover');
    expect(floor).toContain('uFloorShadeRamp * aoBand * cover');
    expect(floor).toContain('float siK = gd * (1.0 - cover);');
    // the three terms live in their own function (the caller is at the fn-length cap), so
    // the ONLY thing that reaches them is the guarded call - no stray call, no stray term.
    expect(floor).toContain('groundStandIn(gi, gd, cover, go);');
    expect(floor.match(/groundStandIn\(/g)?.length).toBe(2); // declaration + the one call
    // the lift goes through the blade half-lambert, and only ever ADDs light
    expect(floor).toContain('go.albedo *= 1.0 + uStandInLift.x * siK * wrap;');
  });

  it('has no second canopy colour - the floor already wears the blade mean', () => {
    // lib/meadow.glsl's bladeMeanCol is the floor's colour (groundGrassFloorCol); mixing
    // toward a measured lit crop double-counted the blades' light (+37 % at 20 m, c1).
    expect(floor).toContain('bladeMeanCol(uLushColour, uStrawColour, gapDry)');
    expect(floor).not.toContain('uStandInAlb');
    expect(read('../../shaders/ground/groundUniforms.glsl')).not.toContain('uStandInAlb');
  });

  it('has a kill arm in both lists, because the term runs in live too', () => {
    expect(TERRAIN_KILLS).toContain('STANDIN');
    expect(REAL_KILLS).toContain('STANDIN');
    expect(read('../terrain/terrainMaterial.ts')).toContain('STANDIN: true');
  });

  it('carries the blades own wrap and a lift that is smaller in live', () => {
    // bladeFragLight: clamp((ndl + 0.4) / 1.4, 0, 1) - the stand-in copies it, does not tune it
    expect(read('../../shaders/grass/bladeFragLight.glsl')).toContain('(ndl + 0.4) / 1.4');
    expect(GRASS_STANDIN_LIVE.wrap).toBe(0.4);
    expect(GRASS_STANDIN_REAL.wrap).toBe(0.4);
    // a lift, never a cut, and only in the arm whose far band measures DARK (c1 0.850);
    // live's far band measures BRIGHT (c1 1.074), so its lift stays at zero
    expect(GRASS_STANDIN_REAL.liftK).toBeGreaterThan(0);
    expect(GRASS_STANDIN_REAL.liftK).toBeLessThanOrEqual(0.12);
    expect(GRASS_STANDIN_LIVE.liftK).toBe(0);
  });

  it('pulls the hue a few percent per mode, which is not a new colour (RL2.5c-2)', () => {
    // the term and its guard: a mix toward the tint weighted by siK, so inside r0 it is exact
    expect(floor).toContain('go.albedo *= mix(vec3(1.0), uStandInTint, siK);');
    expect(read('../../shaders/ground/groundUniforms.glsl')).toMatch(/uniform vec3\s+uStandInTint;/);
    // measured as band(12-18 m) / band(25-40 m) per channel, and SMALL: the standing colour
    // rule means a few percent, never a re-tint of the meadow.
    for (const t of [GRASS_STANDIN_REAL.tint, GRASS_STANDIN_LIVE.tint]) {
      for (const c of t) {
        expect(c).toBeGreaterThan(0.9);
        expect(c).toBeLessThan(1.1);
      }
    }
    // what it closes is G/R, and the two arms need opposite signs: real's far band measures
    // GREENER than its near band (h1 G/R 1.28 near / 1.36 far), live's measures DULLER
    // (h1 1.33 near / 1.24 far), so the G/R of the tint flips between them.
    expect(GRASS_STANDIN_REAL.tint[1] / GRASS_STANDIN_REAL.tint[0]).toBeLessThan(1);
    expect(GRASS_STANDIN_LIVE.tint[1] / GRASS_STANDIN_LIVE.tint[0]).toBeGreaterThan(1);
    // and no lift in live: live's luminance bands are already inside the gate
    expect(GRASS_STANDIN_LIVE.liftK).toBe(0);
  });

  it('has the depth view the gate measures with', () => {
    const dbg = read('../../shaders/terrain/terrainDebug.glsl');
    expect(dbg).toContain('if (v == 67)');
    expect(dbg).toContain('vViewZ / BLADE_DEBUG_MAX_M');
  });
});
