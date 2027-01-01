import { expect, it, vi } from 'vitest';

const bake = vi.hoisted(() => vi.fn(() => Promise.resolve({ ms: 1, extentM: 2048, hasCoast: false, size: 512, centreX: 0, centreZ: 0 })));
vi.mock('../../workers/shorePool', () => ({ bakeShoreBytes: bake, createShorePool: () => ({ dispose() { /* none */ } }) }));
import { createShoreMap } from './shoreMap';

it('asks once for a window without a coast, and again only when the camera has moved on', async () => {
  const m = createShoreMap(1, null, () => ({ texelN: 512, depthN: 128, extentM: 2048, rebakeM: 256, fadeS: 1, coastDepthM: 1 }));
  const frames = async (x: number, sea = 0): Promise<void> => { 
    for (let i = 0; i < 5; i++) { m.update(0.02, x, 0, sea); await Promise.resolve(); await Promise.resolve(); }
  };
  await frames(5000);
  expect(bake).toHaveBeenCalledTimes(1);
  await frames(5400);
  expect(bake).toHaveBeenCalledTimes(2);
  await frames(5400, 3);
  expect(bake).toHaveBeenCalledTimes(3);
});
