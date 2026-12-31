/* rockSkirtMask.test.ts - the ring window writes the ring where the ring is
 * (docs/G13_HABITAT.md 4 H4b).
 *
 * What this pins down, and why it is the test worth having: the shader reads a
 * texture, so the only part of the skirt that can be tested in Node is the
 * window's BYTES - and the two ways this feature could silently lie are exactly
 * two byte-level facts. (1) A texel inside `ringMinM` must read full and one past
 * `ringMaxM` must read EXACTLY zero, or the ring bleeds into open ground and the
 * H4 gate stops meaning "at the stone". (2) The window must snap to whole texels
 * and stay put, or a walking camera makes the dark soil swim over ground that
 * never moved. A fresh mask is all zero, which is the shipped world's identity. */
import { describe, expect, it } from 'vitest';
import { MASK_TEXEL_M, MASK_TEXELS } from '../shared/maskWindow';
import { RockSkirtMask } from './rockSkirtMask';

const RING = { ringMinM: 0.5, ringMaxM: 1.5 };
/** the tighter FOOT ring R2 puts in the window's second channel */
const FOOT_MAX = 1;

/* A stone standing exactly on a texel CENTRE once the window is snapped at the
 * origin, so a probe along its row is a whole number of half-metres and the
 * distances below are exact, not "near a texel". */
const STONE = { x: 0.25, z: 0.25 };

/** One stone; `reach` stands in for the index's cutoff. */
function oneStone(reach = 4) {
  return {
    ringMinM: RING.ringMinM,
    ringMaxM: RING.ringMaxM,
    distance: {
      distanceM: (x: number, z: number) => {
        const d = Math.hypot(x - STONE.x, z - STONE.z);
        return d < reach ? d : Number.POSITIVE_INFINITY;
      }
    }
  };
}

/** The byte the window holds for a world point, read the way the shader reads it:
 * channel 0 is the shelter ring, channel 1 the foot ring (R2, planner 00:16). */
function byteAt(mask: RockSkirtMask, x: number, z: number, ch = 0): number {
  const i = Math.floor((x - mask.originX) / MASK_TEXEL_M);
  const j = Math.floor((z - mask.originZ) / MASK_TEXEL_M);
  return mask.data[(j * MASK_TEXELS + i) * mask.channels + ch] ?? -1;
}

describe('rock skirt mask', () => {
  it('is all zero before anything is armed - the shipped world', () => {
    const mask = new RockSkirtMask();
    expect(mask.data.every((b) => b === 0)).toBe(true);
  });

  /* The window's centres sit a quarter-texel off the lattice, so these probes
   * name TEXEL CENTRES, not world round numbers: the shader samples a centre. */
  it('writes full inside the ring, exactly zero past it', () => {
    const mask = new RockSkirtMask();
    mask.reanchor(0, 0);
    mask.fill(oneStone());
    expect(byteAt(mask, STONE.x, STONE.z)).toBe(255);
    expect(byteAt(mask, STONE.x + 0.5, STONE.z)).toBe(255); // ringMin: still full
    expect(byteAt(mask, STONE.x + 1.5, STONE.z)).toBe(0); // ringMax: exactly none
    expect(byteAt(mask, STONE.x + 2.5, STONE.z)).toBe(0);
  });

  it('falls off monotonically across the ring', () => {
    const mask = new RockSkirtMask();
    mask.reanchor(0, 0);
    mask.fill(oneStone());
    let prev = 256;
    for (const d of [0.5, 1.0, 1.5]) { // from the plateau's edge outward
      const b = byteAt(mask, STONE.x + d, STONE.z);
      expect(b).toBeLessThan(prev);
      prev = b;
    }
    expect(prev).toBe(0);
    expect(byteAt(mask, STONE.x + 1.0, STONE.z)).toBeCloseTo(128, -1); // the midpoint
  });

  /* R2 (planner 00:16): the dirt and the dipped sward live on the TIGHTER foot
   * ring, so the second channel must end where the composition says, not where
   * the shelter ring does. */
  it('writes the tighter foot ring in the second channel', () => {
    const mask = new RockSkirtMask();
    mask.reanchor(0, 0);
    mask.fill(oneStone(), { ringMinM: RING.ringMinM, ringMaxM: FOOT_MAX, breakFrac: 0,
      jitterFrac: 0 });
    expect(byteAt(mask, STONE.x, STONE.z, 1)).toBe(255);
    expect(byteAt(mask, STONE.x + FOOT_MAX, STONE.z, 1)).toBe(0);
    /* and the shelter ring is untouched by it */
    expect(byteAt(mask, STONE.x + FOOT_MAX, STONE.z, 0)).toBeGreaterThan(0);
    /* with no foot named, the second channel repeats the first: a composition
     * that says nothing keeps the ground term it had before the channel existed */
    const plain = new RockSkirtMask();
    plain.reanchor(0, 0);
    plain.fill(oneStone());
    expect(byteAt(plain, STONE.x + 1.0, STONE.z, 1)).toBe(byteAt(plain, STONE.x + 1.0, STONE.z, 0));
  });

  /* R2b (planner 01:17): "ragged noise on its outer border, not a circle". Two
   * texels the SAME distance from the stone must not land on the same byte once
   * the composition names a jitter - and must still land on the same byte when it
   * names 0, so a plain ring stays a ring. */
  it('ragged outer border once jittered, symmetric at zero', () => {
    const ragged = new RockSkirtMask();
    ragged.reanchor(0, 0);
    ragged.fill(oneStone(), { ringMinM: 0, ringMaxM: FOOT_MAX, breakFrac: 0,
      jitterFrac: 1 });
    const east = byteAt(ragged, STONE.x + 1.0, STONE.z, 1);
    const north = byteAt(ragged, STONE.x, STONE.z + 1.0, 1);
    expect(east).not.toBe(north);
    /* the raggedness wobbles the border, it does not punch a hole in the foot */
    expect(byteAt(ragged, STONE.x, STONE.z, 1)).toBe(255);
    const flat = new RockSkirtMask();
    flat.reanchor(0, 0);
    flat.fill(oneStone(), { ringMinM: 0, ringMaxM: FOOT_MAX, breakFrac: 0,
      jitterFrac: 0 });
    expect(byteAt(flat, STONE.x + 1.0, STONE.z, 1)).toBe(byteAt(flat, STONE.x, STONE.z + 1.0, 1));
  });

  it('leaves the window empty when the index answers Infinity everywhere', () => {
    const mask = new RockSkirtMask();
    mask.reanchor(0, 0);
    mask.fill({ ...oneStone(0), distance: { distanceM: () => Number.POSITIVE_INFINITY } });
    expect(mask.data.every((b) => b === 0)).toBe(true);
  });

  it('snaps to whole texels and does not ask again while the camera stands still', () => {
    const mask = new RockSkirtMask();
    mask.reanchor(3.137, -2.718);
    expect(Math.abs(mask.originX % MASK_TEXEL_M)).toBe(0);
    expect(Math.abs(mask.originZ % MASK_TEXEL_M)).toBe(0);
    expect(mask.needsReanchor(3.137, -2.718)).toBe(false);
    expect(mask.needsReanchor(3.137 + 12, -2.718)).toBe(true);
  });
});
