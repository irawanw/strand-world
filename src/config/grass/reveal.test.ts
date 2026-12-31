/* reveal.test.ts - the streamed patch's arrival fade (RL2.9c, docs/realism/R2_FIX.md).
 *
 * The grass stream samples a patch when the camera comes near and writes its instance
 * record on the NEXT rebuild (every `rebuildDistM` metres), so a patch starts drawing
 * mid-walk. Without a ramp the whole patch is at full strength in its first frame - the
 * pop the detector counts as a screen region whose grass pixels jump and hold.
 * What this pins:
 *   - the window is a fade, not a switch (>= 0.3 s: a rebuild is one walk step apart);
 *   - the keep gate is re-tested against `share * ramp`, so a half-revealed patch draws
 *     the blades a patch of that share draws - the rank order the distance fade uses;
 *   - `birth <= 0` means "no arrival" (the bake, the NEAR lattice, an unbound attribute),
 *     so a boot-time bake can never see a half-revealed field;
 *   - the record carries the clock (REC + the iBirth attribute) and the arm is killable
 *     (`?rk=REVEAL`), which is what makes the before/after pair measurable.
 * How to change safely: the shader law and the record layout move together - the first
 *   red light is this file, the second is clumpCardAtlas.test.ts's layout test. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { REAL_KILLS } from '../../debug/kills';
import { REC } from '../../render/grass/grassTierDraw';
import { GRASS_REVEAL_V1 } from './reveal';

const read = (p: string): string => readFileSync(new URL(p, import.meta.url), 'utf8');
const reveal = read('../../shaders/grass/bladeReveal.glsl');
const place = read('../../shaders/grass/bladePlace.glsl');
const tier = read('../../render/grass/grassTierDraw.ts');

describe('the streamed patch arrival fade (RL2.9c)', () => {
  it('is a fade, not a switch', () => {
    expect(GRASS_REVEAL_V1.revealS).toBeGreaterThanOrEqual(0.3);
    expect(reveal).toContain('smoothstep(birth, birth + uGrassRevealS, uTime)');
  });

  it('ramps the SHARE through the rank gate, never a hard on/off', () => {
    expect(place).toContain('kept = bl.rank <= bl.share * grassReveal(iBirth);');
    // `kept &&` must stay: without it the ramp hands back the slots the card cut took.
    expect(place).toContain('if (kept && uGrassRevealS > 0.0) {');
  });

  it('treats birth <= 0 as "no arrival" so a bake cannot be half-revealed', () => {
    expect(reveal).toContain('if (uGrassRevealS <= 0.0 || birth <= 0.0) return 1.0;');
  });

  it('carries the clock in the instance record and is killable on a URL', () => {
    expect(REC).toBe(15);
    expect(tier).toContain("setAttribute('iBirth'");
    expect(REAL_KILLS).toContain('REVEAL');
  });
});
