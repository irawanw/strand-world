/* ezTreeAssets.test.ts - grow all 12 shipped tree presets headless and check the
 * geometry the loader hands the instancer. Purpose: prove ez-tree v2's as-shipped
 * presets build finite, REAL-SIZED (post-scale) meshes with the aPart/aHeight
 * attributes the renderer needs, and that small<medium<large really is a size
 * spread - the TE1 "all kinds from ez-tree" claim, checked in Node so a broken
 * preset or a scale slip fails a test, not a shot. No DOM, no textures.
 * Inputs: the vendored lib. Outputs: pass/fail. */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Tree } from '../../../vendor/ez-tree/ez-tree.es.js';
import { EZ_SLOTS, ezPreset } from '../../config/ezTreeKinds';
import { shadowGeometry } from './treeAssets';
import { ezVariantGeometry } from './ezTreeAssets';
import { treeFromPreset } from './ezTreeLoad';

const bark = new THREE.Color(0.05, 0.04, 0.03);

function grow(name: string, species: string, scale: number) {
  // Built the way the browser builds it (SC1-S3): `loadPreset` takes the ROW's preset key,
  // and a row asking for a second seed regenerates from it. Handing ez-tree a variant name
  // it does not ship is NOT an error - it keeps its default options and grows a different
  // tree quietly - so going through the loader's own function is the difference between a
  // test and a fiction.
  const tree = treeFromPreset(Tree, ezPreset(name));
  const shadow = shadowGeometry();
  const v = ezVariantGeometry(tree, name, species, scale, shadow, bark);
  shadow.dispose();
  return v;
}

describe('ezTreeAssets: the 12 tree presets build finite, real-sized meshes', () => {
  const treeSlots = EZ_SLOTS.filter((s) => s.slot !== 'bush');
  const built = treeSlots.flatMap((slot) =>
    slot.presets.map((name) => ({ slot: slot.slot, name, v: grow(name, slot.slot, slot.scale) }))
  );

  it('every tree variant has finite positions and the aHeight/aPart attributes', () => {
    // "At least the 12 shipped trees", not "exactly 12": an exact count is the last thing
    // a new catalog row would have to edit here. The per-variant checks below run on
    // whatever the slots plant, which is the point.
    expect(built.length).toBeGreaterThanOrEqual(12);
    for (const { name, v } of built) {
      const pos = v.mesh.getAttribute('position');
      expect(pos.count, `${name} verts`).toBeGreaterThan(100);
      for (let i = 0; i < pos.count * 3; i += 7) expect(Number.isFinite(pos.array[i]!), `${name}[${i}]`).toBe(true);
      expect(v.mesh.getAttribute('aPart'), `${name} aPart`).toBeTruthy();
      expect(v.mesh.getAttribute('aHeight'), `${name} aHeight`).toBeTruthy();
      expect(v.trisMesh, `${name} tris`).toBeGreaterThan(500);
    }
  });

  it('scale brings the giants to real tree heights (3-25 m, not 24-70 m)', () => {
    for (const { name, v } of built) {
      expect(v.heightM, `${name} heightM`).toBeGreaterThan(3);
      expect(v.heightM, `${name} heightM`).toBeLessThan(25);
    }
  });

  it('small < medium < large within each species (the size spread is real)', () => {
    // Grouped by the preset's species word and ranked by its size word, so a slot may hold
    // a SECOND SEED of one size (SC1-S3's A1 kind) without breaking the ladder. What must
    // hold is that every Small is no taller than every Medium and every Medium no taller
    // than every Large - the spread is real; equal heights inside a rank are one preset
    // grown from another seed.
    const rank = (n: string): number => (n.includes('Small') ? 0 : n.includes('Large') ? 2 : 1);
    for (const slot of treeSlots) {
      const bySpecies = new Map<string, number[][]>();
      for (const n of slot.presets) {
        const buckets = bySpecies.get(n.split(' ')[0]!) ?? [[], [], []];
        buckets[rank(n)]!.push(grow(n, slot.slot, slot.scale).heightM);
        bySpecies.set(n.split(' ')[0]!, buckets);
      }
      for (const [sp, buckets] of bySpecies) {
        const tops = buckets.filter((h) => h.length).map((h) => Math.max(...h));
        const bottoms = buckets.filter((h) => h.length).map((h) => Math.min(...h));
        for (let i = 1; i < tops.length; i++)
          expect(bottoms[i]!, `${slot.slot} ${sp} rank ${i}`).toBeGreaterThanOrEqual(tops[i - 1]!);
      }
    }
  });
});
