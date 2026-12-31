/* seaPassHidden.test.ts - the (content, pass) -> tier map that decides what the two
 * offscreen sea passes draw. Not bookkeeping trivia: the
 * passes re-render the frustum and are geometry-bound (12.5-15.6 ms of CPU per pass at
 * the coast on the 3060), so one wrong tier either bills the frame for a full-screen sky
 * raymarch or silently deletes the palms and boulders the mirror is judged on. */
import { beforeEach, describe, expect, it } from 'vitest';
import type * as THREE from 'three';
import { SEA_PASS_CONTENTS, type SeaPassContent } from '../../config/waterPasses';
import {
  clearSeaPassRegistry,
  hiddenTiersFor,
  hideFromSeaPass,
  seaPassHidden
} from './seaPassHidden';

/** The registry only ever stores the reference and flips `visible`, so a bare object is
 * a faithful stand-in for a group or a mesh. */
const root = (): THREE.Object3D => ({ visible: true }) as unknown as THREE.Object3D;

describe('seaPassHidden', () => {
  beforeEach(() => clearSeaPassRegistry());

  it('gives the scatter to the mirror and never to the seabed, under opaqueOnly', () => {
    // The mirror is where "hills + palms must read"; the refraction buffer is the bed
    // the light is absorbed through, and drawing the scatter's whole packed ring into it
    // measured +12.5 ms of CPU at sea_shore for pixels that are underwater.
    expect(hiddenTiersFor('opaqueOnly', 'reflection')).toEqual(['subTexel', 'sky']);
    expect(hiddenTiersFor('opaqueOnly', 'refraction')).toEqual(['subTexel', 'sky', 'opaque']);
  });

  it('keeps the PX3 baseline identical for both passes', () => {
    // `full` is the A/B control: it must reproduce pre-PF1b behaviour exactly, so no
    // scatter in either buffer and the dome painting the sky in both.
    expect(hiddenTiersFor('full', 'refraction')).toEqual(['subTexel', 'opaque']);
    expect(hiddenTiersFor('full', 'reflection')).toEqual(['subTexel', 'opaque']);
  });

  it('prices the floor: bare hides every tier in both passes, leaving terrain only', () => {
    for (const pass of ['refraction', 'reflection'] as const) {
      expect([...hiddenTiersFor('bare', pass)].sort()).toEqual(['opaque', 'sky', 'subTexel']);
    }
  });

  it('maps every content name to a non-empty drop list, so a new knob cannot ship unmapped', () => {
    for (const c of SEA_PASS_CONTENTS) {
      expect(hiddenTiersFor(c as SeaPassContent, 'reflection').length).toBeGreaterThan(0);
    }
  });

  it('returns exactly the roots of the hidden tiers, per pass', () => {
    const grass = root();
    const rocks = root();
    const dome = root();
    hideFromSeaPass(grass, 'subTexel');
    hideFromSeaPass(rocks, 'opaque');
    hideFromSeaPass(dome, 'sky');

    // The approved content: palms and boulders mirror, the dome and the green do not.
    expect(seaPassHidden('opaqueOnly', 'reflection')).toEqual([grass, dome]);
    expect(seaPassHidden('opaqueOnly', 'refraction')).toEqual([grass, rocks, dome]);
    // The legacy content: no scatter anywhere, and the dome still rasterises.
    expect(seaPassHidden('full', 'reflection')).toEqual([grass, rocks]);
    expect(seaPassHidden('full', 'refraction')).toEqual([grass, rocks]);
  });

  it('moves a re-registered root instead of hiding it under a content that draws it', () => {
    const palms = root();
    hideFromSeaPass(palms, 'opaque');
    expect(seaPassHidden('opaqueOnly', 'reflection')).toEqual([]);
    hideFromSeaPass(palms, 'subTexel');
    expect(seaPassHidden('opaqueOnly', 'reflection')).toEqual([palms]);
    // One entry, not two: the object cannot hold both tiers at once.
    expect(seaPassHidden('bare', 'reflection')).toEqual([palms]);
  });

  it('defaults a bare registration to the sub-texel tier', () => {
    const rain = root();
    hideFromSeaPass(rain);
    expect(seaPassHidden('opaqueOnly', 'reflection')).toEqual([rain]);
    expect(seaPassHidden('full', 'refraction')).toEqual([rain]);
  });
});
