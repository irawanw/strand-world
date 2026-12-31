/* grassTierDraw.test.ts - the slot buckets: a tier submits only the
 * leading slots a patch can pass, split into power-of-two buckets, each with
 * its own draw range and instance buffer. The pixel rule (pinned in
 * grassLayout.test.ts for the prefix itself) is that a bucket only ever draws
 * a SUPERSET of a patch's surviving slots; what is pinned HERE is the plumbing
 * that keeps that promise: the size list, the routing, the prefix draw range
 * over the slot-major ladder, and the per-rebuild reset. */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { bucketSizes, TierDraw, type PatchInstance } from './grassTierDraw';
import { makeBladeGeo } from './grassGeometry';
import { FAN, ROWS_FLAT } from './grassLayout';

const patch = (ix: number): PatchInstance => ({
  originX: ix * 16,
  originZ: 0,
  ix,
  iz: 0,
  blockX: 0,
  blockY: 0,
  baseY: 0,
  nx: 0,
  ny: 1,
  nz: 0,
  quality: 1,
  curv: 0,
  birth: -1000 // no reveal ramp in a unit test (RL2.9c)
});

const BLADES = 64;
const make = (blades = BLADES): TierDraw =>
  new TierDraw(makeBladeGeo(blades, FAN, ROWS_FLAT), blades, new THREE.MeshBasicMaterial(), 't');
const bucketMesh = (t: TierDraw, size: number): THREE.Mesh =>
  t.meshes.find((m) => m.geometry.name.endsWith(`_${size}s`))!;

describe('bucketSizes', () => {
  it('powers of two from 16, the exact tier size last', () => {
    expect(bucketSizes(16)).toEqual([16]);
    expect(bucketSizes(64)).toEqual([16, 32, 64]);
    const s = bucketSizes(12288);
    expect(s[s.length - 1]).toBe(12288);
    expect(s.filter((v) => v !== 12288).every((v) => v >= 16 && (v & (v - 1)) === 0)).toBe(true);
    expect(s.every((v, i) => i === 0 || v > s[i - 1]!)).toBe(true);
  });
});

describe('TierDraw buckets', () => {
  it('routes a patch to the smallest bucket that fits its prefix', () => {
    const t = make();
    t.push(patch(1), 5); // -> 16
    t.push(patch(2), 17); // -> 32
    t.push(patch(3), 500); // -> 64 (the tier ladder caps the prefix)
    expect(t.commit()).toBe(true);
    expect(t.submitted).toBe(16 + 32 + 64);
    expect(t.bucketsDrawn).toBe(3);
    expect(t.n).toBe(0); // reset for the next rebuild
    expect(t.commit()).toBe(false); // nothing re-pushed: the tier is empty again
  });

  it('each bucket draws exactly its slot prefix of the shared ladder', () => {
    const t = make();
    t.push(patch(1), 1);
    t.commit();
    const perSlot = makeBladeGeo(BLADES, FAN, ROWS_FLAT).getIndex()!.count / BLADES;
    const b16 = bucketMesh(t, 16)!;
    expect(b16.geometry.drawRange.start).toBe(0);
    expect(b16.geometry.drawRange.count).toBe(16 * perSlot);
    expect(b16.visible).toBe(true);
    expect(bucketMesh(t, 32).visible).toBe(false);
  });

  it('growth keeps the bucket drawing its own prefix', () => {
    const t = make();
    for (let i = 0; i < 40; i++) t.push(patch(i), 3); // past the 16-record start
    t.commit();
    expect(t.submitted).toBe(40 * 16);
    const b16 = bucketMesh(t, 16);
    expect(b16.visible).toBe(true);
    expect(b16.geometry.drawRange.count).toBe(16 * (makeBladeGeo(BLADES, FAN, ROWS_FLAT).getIndex()!.count / BLADES));
  });

  it('an empty tier commits nothing and draws nothing', () => {
    const t = make();
    expect(t.commit()).toBe(false);
    expect(t.bucketsDrawn).toBe(0);
    for (const m of t.meshes) expect(m.visible).toBe(false);
  });
});
