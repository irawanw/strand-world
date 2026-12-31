/* rockModels.test.ts - the copied manifest is still the manifest.
 *
 * `rockModels.ts` is a hand-copied column of `public/models/rocks/manifest.json`.
 * The foot ring is laid by index, so one row that drifts puts one stone's ring on
 * another stone's edge - a bug no screenshot explains. This test reads the
 * manifest the renderer actually loads and compares, row for row. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ROCK_MAX_RADIUS_M, ROCK_MODELS, ROCK_RADII_M } from './rockModels';

interface ManifestRow {
  heightM: number;
  radiusM: number;
}

const manifest = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../../public/models/rocks/manifest.json', import.meta.url)), 'utf8')
) as { models: ManifestRow[] };

describe('rock model footprints', () => {
  it('matches the bake manifest row for row, in order', () => {
    expect(ROCK_MODELS.length).toBe(manifest.models.length);
    ROCK_MODELS.forEach((m, i) => {
      const row = manifest.models[i]!;
      expect(m.heightM).toBeCloseTo(row.heightM, 3);
      expect(m.radiusM).toBeCloseTo(row.radiusM, 3);
    });
  });

  it('is the same list as the plain radii, and its widest row is the max', () => {
    expect(ROCK_RADII_M).toEqual(ROCK_MODELS.map((m) => m.radiusM));
    expect(ROCK_MAX_RADIUS_M).toBe(Math.max(...ROCK_RADII_M));
  });
});
