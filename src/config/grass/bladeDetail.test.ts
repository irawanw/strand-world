/* bladeDetail.test.ts - the hairline blade (RL2 FIX.2, docs/realism/R2_FIX.md step 2).
 *
 * A blade 3-8 m away is under a pixel wide. The field already fattens it to the kind's
 * `minPxWidth` floor, so what is left is COVERAGE: such a blade must not rasterize as a
 * dotted dash and it must not fatten the sward either. The shipped answer is the hairline
 * arm (`uHair`): draw it solid and dim it by the share of the pixel it misses.
 * What this pins:
 *   - the identity: every arm off (what LIVE reads) returns hairFade 0, so the frag branch
 *     `if (uHair.y > 0.0)` never opens and live's dissolve is byte-identical;
 *   - the coverage contract in shaders/grass.frag.glsl: the same `hair` that stops the
 *     dither is what takes the light back, so widening can never add energy;
 *   - the arm is REAL-only and killable (`?rk=MINPX`); RP6 took it OUT of REAL_DEFAULT_KILLS
 *     (a sub-pixel blade otherwise draws as pale dots), so real mode keeps it ON and the
 *     before-plate is one URL away: `?rk=MINPX` (debug/kills.ts RP6 note).
 * How to change safely: the two numbers (hairPx, hairFade) are a look pair - move one and
 *   re-shoot the c1/m1 pairs; move the frag contract and this file is the first red light. */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { REAL_KILLS } from '../../debug/kills';
import { armReal } from '../realism';
import { hairlineArm } from '../../render/grass/hairlineArm';
import { BLADE_LOOK_OFF, BLADE_LOOK_V1, bladeLookFor } from './bladeDetail';

const read = (p: string): string => readFileSync(new URL(p, import.meta.url), 'utf8');
const ARMS_OFF = { spread: 0, back: 0, vein: 0, kink: 0, hair: 0 };

describe('the hairline blade (RL2 FIX.2)', () => {
  it('is the identity when its arm is off, which is what live reads', () => {
    const look = bladeLookFor(ARMS_OFF);
    expect(look.hairFade).toBe(0);
    expect(look).toEqual(BLADE_LOOK_OFF);
    // The frag opens the whole feature on the fade alone, so 0 means no extra work AND no
    // different program: this is the live-golden-0.000 guarantee in one line.
    const frag = read('../../shaders/grass.frag.glsl');
    expect(frag).toContain('if (uHair.y > 0.0) {');
  });

  it('arms at the shipped threshold and keeps the shipped fade', () => {
    const look = bladeLookFor({ ...ARMS_OFF, hair: 1 });
    expect(look.hairFade).toBe(BLADE_LOOK_V1.hairFade);
    // S4: the threshold moved 0.75 -> 6 px because end-on blades carry a screen width
    // the across-derivative metric underestimates; the test reads the config, never a
    // literal (docs/realism/R2_FIX.md FIX.2 step 2 is the origin of the arm).
    expect(look.hairPx).toBe(BLADE_LOOK_V1.hairPx);
    expect(BLADE_LOOK_OFF.hairFade).toBe(0);
  });

  it('trades the dither for tone, so coverage cannot grow', () => {
    const frag = read('../../shaders/grass.frag.glsl');
    // One term drives both halves: the dissolve goes solid as the light drops.
    expect(frag).toContain('dissolve(mix(keep, step(vCoin, keep), hairGate));');
    expect(frag).toContain('lit *= 1.0 - hair;');
    // and the screen width is measured, not assumed: 2/fwidth(vAcross) is the blade's own
    // footprint in pixels, so turning the view cannot resize it. The measure moved to its
    // own chunk (grass/bladeFootprint.glsl) when the lobes needed the same number, so the
    // hairline rule and the lobe fade cannot disagree about how wide the blade is.
    expect(frag).toContain('float px = bladeScreenPx();');
    expect(read('../../shaders/grass/bladeFootprint.glsl'))
      .toContain('2.0 / max(fwidth(abs(vAcross)), 1e-4)');
  });

  it('is real-mode-only and killable; RP6 arms it ON by default (?rk=MINPX restores before)', () => {
    expect(REAL_KILLS).toContain('MINPX');
    armReal(false);
    expect(hairlineArm()).toBe(0); // live: the identity, so live's golden stays 0.000
    armReal(true);
    // RP6: MINPX left REAL_DEFAULT_KILLS - a sub-pixel blade in the 4x4 dissolve draws as a
    // row of pale dots, so real mode now KEEPS the hairline compensation on (peaks 1036 -> 586).
    expect(hairlineArm()).toBe(1);
    vi.stubGlobal('window', { location: { search: '?rkdef=0' } });
    expect(hairlineArm()).toBe(1); // RL2.x plate keeps the compensation either way
    vi.stubGlobal('window', { location: { search: '?rk=MINPX' } });
    expect(hairlineArm()).toBe(0); // the before plate (explicitly kill the arm)
    vi.unstubAllGlobals();
    armReal(false);
  });
});
