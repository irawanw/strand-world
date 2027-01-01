/* treeBlocks.test.ts - a wood planted square by square is the wood planted in one pass. */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { oakSites, type OakSitesOpts } from './oakSites';
import { BLOCK_M, blockGrid, blocksAround } from './treeBlocks';
import { createHeightField } from '../height/createField';
import { MaterialFields } from '../materials/fields';
import { decodeDem } from '../dem/demMap';
import { OAK_WOODLAND_LAYER } from '../../config/habitat/compositions/oakWoodland';
import { FOREST_WALK_LAB } from '../../config/forestWalkLab';

describe('tree squares', () => {
  it('four squares hold the same trees as one pass over all of them, none twice, none missing', () => {
    const height = createHeightField(7, decodeDem(readFileSync('public/dem/isafjordur.bin'))), fields = new MaterialFields(7, height);
    const o: Omit<OakSitesOpts, 'extent'> = {
      seed: 7, stepM: 5.5, patchScaleM: 60, layer: OAK_WOODLAND_LAYER, frame: { sunFacingRad: Math.PI / 2 }, seaLevelM: 0,
      shoreSetbackM: 4, keepMax: 0.5, trailCoreM: 1.2, rockCoreM: 6.5, latticeM: 50, eco: FOREST_WALK_LAB.trees.ecology
    };
    const idx = { trail: null, rock: null }, half = 0.45 * 5.5;
    const a = blockGrid(-1, -2, 5.5, half, 50), b = blockGrid(0, -1, 5.5, half, 50);
    const rows = (r: Float32Array): string[] =>
      Array.from({ length: r.length / 6 }, (_, i) => [...r.subarray(i * 6, i * 6 + 6)].map((v) => v.toFixed(2)).join());
    const one = rows(oakSites(height, fields, idx, { ...o, ...a, extent: [a.extent[0], a.extent[1], b.extent[2], b.extent[3]] }));
    const four = [[-1, -2], [0, -2], [-1, -1], [0, -1]].flatMap(([x, z]) => rows(oakSites(height, fields, idx, { ...o, ...blockGrid(x!, z!, 5.5, half, 50) })));
    expect(one.length).toBeGreaterThan(600);
    expect(four.sort()).toEqual(one.sort());
  });
  it('the squares within reach cover everything within reach', () => {
    const got = new Set(blocksAround(-300, 5000, 7000).map((b) => `${b.bx},${b.bz}`));
    for (let a = 0; a < 6.28; a += 0.05) for (const r of [100, 3500, 6999])
      expect(got.has(`${Math.floor((-300 + r * Math.cos(a)) / BLOCK_M)},${Math.floor((5000 + r * Math.sin(a)) / BLOCK_M)}`)).toBe(true);
  });
});
