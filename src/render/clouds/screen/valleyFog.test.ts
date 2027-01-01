/* valleyFog.test.ts - a place's fog fills its basin and stays in it. */
import { afterEach, describe, expect, it } from 'vitest';
import { PLACE_SCENES } from '../../../config/placeScenes';
import { fogBox, packFog, setFogHour, setPlaceAir, shoreDistance } from './valleyFog';

const scenes = Object.values(PLACE_SCENES).filter((s) => s.fog);
afterEach(() => setPlaceAir({}, { x: 0, z: 0 }));

describe('valley fog', () => {
  it('knows inside from outside by metres', () => {
    const square = [[0, 0], [100, 0], [100, 100], [0, 100]] as const;
    expect(shoreDistance(square, 50, 40)).toBeCloseTo(-40);
    expect(shoreDistance(square, 130, 50)).toBeCloseTo(30);
  });
  it('covers the whole Tengger floor and not the villages outside', () => {
    const shore = PLACE_SCENES['Mount Bromo, Indonesia']!.fog!.shore;
    const floor = [[-250, -2150], [2150, 900], [276, 3551], [-2500, -700], [-1500, 3300], [230, -572]] as const;
    for (const [x, z] of floor) expect(shoreDistance(shore, x, z)).toBeLessThan(-200);
    for (const [x, z] of [[3407, -2917], [-220, -4220]] as const) expect(shoreDistance(shore, x, z)).toBeGreaterThan(300);
  });
  it('packs 20 numbers with or without a scene, and moves the basin with the place', () => {
    setFogHour(7);
    expect(packFog(0)).toHaveLength(20);
    expect(packFog(0)[7]).toBe(0);
    setPlaceAir(scenes[0]!, { x: 48000, z: 100 });
    const u = packFog(0), b = fogBox(scenes[0]!.fog!.shore);
    expect(u).toHaveLength(20);
    expect(u.slice(4, 7)).toEqual([48000 + b.x, 100 + b.z, b.half]);
  });
});
