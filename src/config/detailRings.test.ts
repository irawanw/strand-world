import { describe, expect, it } from 'vitest';
import { HEIGHT_V1, LOD_V1 } from './terrain';
import { GRASS_V1 } from './grass';
import { SCATTER_V1 } from './scatter';
import { SPLAT_V1 } from './splat';
import { DETAIL_RINGS, GRASS_BLADE_MAX_M, grassBladeMaxMNow, ringsFor, setGrassBladeMaxM } from './detailRings';

describe('detailRings', () => {
  // The bake workers read the configs without detailRings, so the literals in
  // them must be the 200 m ring the main thread starts from.
  it('config defaults equal ringsFor(DETAIL_RINGS.ringM)', () => {
    const r = ringsFor(DETAIL_RINGS.ringM);
    expect(LOD_V1.k).toBe(r.lodK);
    expect([HEIGHT_V1.fullToMidNearM, HEIGHT_V1.fullToMidFarM, HEIGHT_V1.midToLowNearM, HEIGHT_V1.midToLowFarM])
      .toEqual([r.fullToMidNearM, r.fullToMidFarM, r.midToLowNearM, r.midToLowFarM]);
    for (const kind of [GRASS_V1.grass, GRASS_V1.moss]) {
      expect(kind.farM).toBe(r.grassFarM);
      expect(kind.fadeM).toBe(r.grassFadeM);
    }
    expect([SCATTER_V1.rock.lodM, SCATTER_V1.rock.drawM, SCATTER_V1.rock.fadeM, SCATTER_V1.rock.crumbCutoffM])
      .toEqual([r.rockLodM, r.rockDrawM, r.rockFadeM, r.rockCrumbM]);
    expect([
      SCATTER_V1.bush.lodM,
      SCATTER_V1.bush.lodCrossfadeM,
      SCATTER_V1.bush.drawM,
      SCATTER_V1.bush.fadeM,
      SCATTER_V1.bush.crumbCutoffM
    ]).toEqual([r.bushLodM, r.bushLodCrossfadeM, r.bushDrawM, r.bushFadeM, r.bushCrumbM]);
    const g = SPLAT_V1.render;
    expect([g.layersNearM, g.layersMidM, g.layersOutM, g.avgFromM, g.avgToM, g.farScaleToM])
      .toEqual([r.layersNearM, r.layersMidM, r.layersOutM, r.avgFromM, r.avgToM, r.farScaleToM]);
  });

  // The user's rule: no prop is drawn where the terrain has started to blur.
  it('every prop has faded out by the first blur', () => {
    for (const R of [50, 200, 500]) {
      const r = ringsFor(R);
      const blur = Math.min(r.fullToMidNearM, r.avgFromM);
      expect(r.grassFarM).toBeLessThanOrEqual(blur);
      expect(r.rockDrawM).toBeLessThanOrEqual(blur);
    }
  });

  // the shrub mesh is ~1 200 triangles and used to run all
  // the way to R, which made it the most expensive thing in the frame (5.1 M of 7.8 M
  // at walk_path). It hands over to its own baked 2-quad card before the blur line,
  // the card carries the shrub to R, and both dissolves stay nested inside the band:
  // a hard pop at the switch is a line drawn across the meadow.
  it('the shrub mesh hands over to the card, the card stops at R', () => {
    for (const R of [50, 200, 500]) {
      const r = ringsFor(R);
      const blur = Math.min(r.fullToMidNearM, r.avgFromM);
      expect(r.bushLodM).toBeLessThanOrEqual(blur);
      expect(r.bushDrawM).toBe(R);
      expect(r.bushLodM).toBeLessThan(r.bushDrawM); // the card LOD does get records
      expect(r.bushLodM + r.bushLodCrossfadeM).toBeLessThanOrEqual(r.bushDrawM);
      expect(r.bushDrawM - r.bushFadeM).toBeGreaterThan(0);
    }
  });

  // PT.10h ARM B: ?gBladeM raises the blade ceiling for the session only;
  // the default (and the restored value) is GRASS_BLADE_MAX_M.
  it('the blade cap override moves grassFarM and restores cleanly', () => {
    expect(grassBladeMaxMNow()).toBe(GRASS_BLADE_MAX_M);
    try {
      setGrassBladeMaxM(180);
      expect(ringsFor(200).grassFarM).toBe(180);
      expect(ringsFor(200).grassFadeM).toBe(45);
      expect(ringsFor(120).grassFarM).toBe(120); // the ring still caps it
    } finally {
      setGrassBladeMaxM(GRASS_BLADE_MAX_M);
    }
    expect(ringsFor(200).grassFarM).toBe(GRASS_BLADE_MAX_M);
  });

  it('bands nest and k never drops below 1', () => {
    for (const R of [50, 200, 800]) {
      const r = ringsFor(R);
      expect(r.fullToMidNearM).toBeLessThan(r.fullToMidFarM);
      expect(r.fullToMidFarM).toBeLessThanOrEqual(r.midToLowNearM);
      expect(r.midToLowNearM).toBeLessThan(r.midToLowFarM);
      expect(r.lodK).toBeGreaterThanOrEqual(1);
      expect(r.lodK).toBeLessThanOrEqual(2.5);
    }
  });
});
