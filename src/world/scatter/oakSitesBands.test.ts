/* oakSitesBands.test.ts - boot split pin: the row bands the pt worker runs in
 * parallel (ptBuild.buildOakSitesPar), concatenated in band order, must be the
 * SAME bytes as one full oakSites pass (lattice on, real DEM ground). */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { oakSites, type OakSitesOpts } from './oakSites';
import { createHeightField } from '../height/createField';
import { MaterialFields } from '../materials/fields';
import { decodeDem } from '../dem/demMap';
import { OAK_WOODLAND_LAYER } from '../../config/habitat/compositions/oakWoodland';
import { FOREST_WALK_LAB } from '../../config/forestWalkLab';

describe('oakSites row bands', () => {
  it('band concat == one pass, byte for byte', () => {
    const seed = 7;
    const height = createHeightField(seed, decodeDem(readFileSync('public/dem/isafjordur.bin')));
    const fields = new MaterialFields(seed, height);
    const o: OakSitesOpts = {
      seed, extent: [-2600, -4600, -1000, -3000], stepM: 5.5, patchScaleM: 60,
      layer: OAK_WOODLAND_LAYER, frame: { sunFacingRad: Math.PI / 2 }, seaLevelM: 0, shoreSetbackM: 4,
      keepMax: 0.5, trailCoreM: 1.2, rockCoreM: 6.5, latticeM: 50, eco: FOREST_WALK_LAB.trees.ecology
    };
    const idx = { trail: null, rock: null };
    const full = oakSites(height, fields, idx, o);
    expect(full.length).toBeGreaterThan(600);
    const nRows = Math.ceil((o.extent[3] - o.extent[1]) / o.stepM) + 1;
    for (const n of [3, 6]) {
      const parts: number[] = [];
      for (let b = 0; b < n; b++) {
        const rows = [Math.floor(b * nRows / n), Math.floor((b + 1) * nRows / n)] as const;
        parts.push(...oakSites(height, fields, idx, { ...o, rows }));
      }
      expect(parts.length).toBe(full.length);
      expect(Buffer.from(Float32Array.from(parts).buffer).equals(Buffer.from(full.buffer))).toBe(true);
    }
  });
});
