import { describe, expect, it } from 'vitest';
import { flowerState, type FlowerProbeSource } from './flowerProbe';

const src = (over: Partial<FlowerProbeSource> = {}): FlowerProbeSource => ({
  xz: new Float32Array(0),
  seed: new Float32Array(0),
  drawn: 0,
  farFade: { x: 14, y: 22 },
  aglFade: 1,
  handoff: [undefined, { x: 1, y: 4.5, z: 5.6 }, undefined, undefined],
  ...over
});

describe('flowerState mirrors forb.vert grow + forb.frag hand-off', () => {
  it('not in the buffer is nothing', () => {
    expect(flowerState(false, 3, 1, src()).state).toBe('-');
  });
  it('full size inside the grow foot, shrunk inside the window, gone past far', () => {
    expect(flowerState(true, 10, 0, src()).state).toBe('Fc');
    expect(flowerState(true, 18, 0, src()).state).toBe('sc');
    expect(flowerState(true, 23, 0, src()).state).toBe('-');
  });
  it('the daisy head is the 3D mesh near, dissolving in the band, a card past it', () => {
    expect(flowerState(true, 3, 1, src()).state).toBe('Fm');
    expect(flowerState(true, 5, 1, src()).state).toBe('Fx');
    expect(flowerState(true, 7, 1, src()).state).toBe('Fc');
  });
  it('the AGL fade shrinks the whole field', () => {
    expect(flowerState(true, 3, 1, src({ aglFade: 0 })).state).toBe('-');
  });
});
