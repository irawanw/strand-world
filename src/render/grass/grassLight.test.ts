/* grassLight.test.ts - CP2.5 (docs/realism/R2_grass.md CP2.5): the sward's light group.
 * What this pins, and why each line exists:
 *   1. the live arm is an IDENTITY. The golden gate says a live page cannot move, so every
 *      term this checkpoint adds must be provably inert with no realism mode and no URL -
 *      `lightUniforms()` in Node is exactly what a live material gets.
 *   2. the real arm's numbers are the brief's, and the cavity that MOVED into this group
 *      from CP1.7 moved with its values, not new ones.
 *   3. the shader text keeps the three properties the look depends on and that no unit test
 *      can see from the outside: the transmission dies in the canopy's shade, the tint is a
 *      multiply on the lobe, and the sheen cannot light a moss cushion or a blade root.
 * Reading the chunks as text is the same trick bladeStripBake.test.ts uses for the strip;
 * glsl_check proves they COMPILE, this proves they still SAY what CP2.5 decided. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GRASS_LIGHT_OFF, GRASS_LIGHT_REAL } from '../../config/realismGrass';
import { BLADE_LOOK_OFF } from '../../config/grass/bladeDetail';
import { REAL_V1 } from '../../config/realism';
import { lightUniforms } from './grassLight';

const chunk = (f: string): string => readFileSync(`src/shaders/grass/${f}`, 'utf8');

describe('grass light group (CP2.5)', () => {
  it('is an exact identity with no realism mode - the live arm', () => {
    // Node has no location, so realGroupArmed() is false: this is what a live page builds.
    const u = lightUniforms(BLADE_LOOK_OFF);
    expect(u.uBack.value.x).toBe(BLADE_LOOK_OFF.backPow);
    expect(u.uBack.value.y).toBe(BLADE_LOOK_OFF.backGain);
    expect(u.uBack.value.z).toBe(BLADE_LOOK_OFF.backTip);
    expect(u.uSheen.value.x).toBe(0); // gain 0 => bladeTipSheen returns black
    expect(u.uSheen.value.y).toBeGreaterThan(0); // never a zero exponent if a gain is raised alone
    expect(u.uTransmitTint.value.toArray()).toEqual([1, 1, 1]);
    expect(GRASS_LIGHT_OFF.sheenGain).toBe(0);
  });

  it('ships the brief\'s real-arm numbers', () => {
    const L = REAL_V1.grass.light;
    expect(L.backLobeExp).toBe(GRASS_LIGHT_REAL.backLobeExp);
    expect(L.backGain).toBeGreaterThan(GRASS_LIGHT_OFF.sheenGain);
    expect([L.backLobeExp, L.backGain, L.backTipShare]).toEqual([3.0, 0.9, 0.7]);
    expect([L.sheenGain, L.sheenExp]).toEqual([0.12, 24]);
    // A leaf filter: green passes best, blue least - and it is centred near 1 so the
    // transmitted lumen total stays near the incident one (the luminance gate is p50's).
    const [r, g, b] = L.transmitTint;
    expect(g).toBeGreaterThan(r);
    expect(g).toBeGreaterThan(b);
    expect(b).toBeLessThan(1);
  });

  it('the tip sheen is TIGHTER than the blade\'s own specular lobe', () => {
    // Two lobes at the same width are one broad glare, the flat grey this term exists to break.
    expect(REAL_V1.grass.light.sheenExp).toBeGreaterThan(22);
  });

  it('the cavity is CP1.7\'s stack with RL2.5c-1\'s floorDark at OFF', () => {
    expect(REAL_V1.grass.light.cavity).toEqual({
      rootAo: 0.3, densDark: 0.25, floorDark: 1.0, canopyUnderShadow: 0, ambientUpBias: 1.2
    });
    // RL2 FIX.2 step 1: the near-box FLOOR gate (README 1.1 box, p2 >= 9) measured p2 5.6 at
    // c1 real, and the sweeps did NOT move it: `?rk=GRADE` 9.6, `?rk=VEGSHADOW` 6.4,
    // `?rk=SSAO` 5.5, and rootAo 0.3 -> 0.45 (live's own kindGrass value) gave p2 5.5 with
    // p50 down 1.3. The tail is the grade's pivot contrast, not the cavity, so the cavity
    // stays as CP1.7 shipped it and the grade is reported to the planner, not tuned here.
    expect(REAL_V1.grass.light.cavity.rootAo).toBeLessThanOrEqual(0.45);
    // CP2.5c-R gate: the 7-10 m sward band at h1 must sit at >= 0.70 of the live arm. The
    // sweep (docs/realism/R2_grass.md CP2.5c-R) found `floorDark` the only term that reaches
    // it - 0.45 gave 0.52, 0.75 gave 0.62, and the gate needed 1 (off). Re-darkening the
    // floor re-opens the user's "dark green" complaint, so this pins the gate, not the value.
    expect(REAL_V1.grass.light.cavity.floorDark).toBeGreaterThanOrEqual(1);
  });

  it('transmission dies in the canopy shade and is tinted, not recoloured', () => {
    const src = chunk('bladeBacklight.glsl');
    const guarded = src.slice(src.indexOf('#ifdef G_SHADE'), src.indexOf('#endif'));
    expect(guarded).toContain('gain *= vSun;'); // shadowed blades do not glow
    expect(src).toContain('* uTransmitTint;'); // the filter rides the lobe, not the albedo
    expect(src).not.toMatch(/albedo \* uTransmitTint/);
  });

  it('the tip sheen cannot light a moss cushion, a root, or a gain of zero', () => {
    const src = chunk('bladeSheen.glsl');
    expect(src).toContain('#ifdef MOSS');
    expect(src).toContain('if (uSheen.x <= 0.0) return vec3(0.0);');
    expect(src).toMatch(/uSheen\.y\) \* up \*/); // gated by `up`: the interior stays dark
    // and it is compiled: grass.frag.glsl includes it, before the chunk that calls it.
    const frag = readFileSync('src/shaders/grass.frag.glsl', 'utf8');
    expect(frag.indexOf('bladeSheen.glsl')).toBeLessThan(frag.indexOf('bladeFragLight.glsl'));
  });
});
