/* lodProbe.test.ts - the VISIBLE-change rule : the fly gate is
 * noisy because a cell can drop and re-join its bucket while the shader keeps the
 * instance fully off; that churn is not a form change. The rule: a change counts
 * iff gpuKeep was > VISIBLE_KEEP BEFORE or AFTER it. Tested as the pure predicate
 * AND through a fake bucket, so the tagging in sample() is pinned too. */
import { describe, expect, it } from 'vitest';
import { INSTANCE_STRIDE } from '../world/scatter/scatter';
import { changeVisible, LodProbe, VISIBLE_KEEP, type LodProbeBucket, type LodProbeStream } from './lodProbe';
import { Vector3 } from 'three';
import type * as THREE from 'three';

// The record layout, imported: SC1-S2g grew it to 14 floats and a copy here is how the
// probe starts reading records at a drifting offset.
const STRIDE = INSTANCE_STRIDE;

describe('changeVisible - the fly-gate visibility rule', () => {
  it('both sides off is invisible churn (the case the gate must not count)', () => {
    expect(changeVisible(0, 0)).toBe(false);
  });
  it('an arrival and a leave are visible (one side solid)', () => {
    expect(changeVisible(0, 1)).toBe(true);
    expect(changeVisible(1, 0)).toBe(true);
  });
  it('the per-pixel dissolve (keep 0.5) is visible on either side', () => {
    expect(changeVisible(0.5, 0)).toBe(true);
    expect(changeVisible(0, 0.5)).toBe(true);
    expect(changeVisible(0.5, 0.5)).toBe(true);
  });
  it('the threshold is strict and sits above any sub-visible keep', () => {
    expect(changeVisible(VISIBLE_KEEP, 0)).toBe(false);
    expect(changeVisible(VISIBLE_KEEP + 1e-3, 0)).toBe(true);
  });
});

/** A rock-style bucket (uFade only -> continuous ramp, dithered): the cheapest
 * program whose gpuKeep branches we can drive with plain numbers. */
const fakeBucket = (data: Float32Array, n: number, fade: { x: number; y: number }): LodProbeBucket =>
  ({
    lod: 0,
    n,
    data,
    mesh: { material: { uniforms: { uFade: { value: fade } }, defines: {} } }
  }) as unknown as LodProbeBucket;

describe('LodProbe tags changes with the visibility rule and counts metres', () => {
  it('a membership flip at keep 0 is raw but not visible; a fade flip is both', () => {
    const data = new Float32Array(2 * STRIDE);
    data[0] = 100; data[1] = 0;   // A: 100 m ahead, inside the fade edge
    data[STRIDE] = 150; data[STRIDE + 1] = 0; // B: 150 m ahead, past the edge (keep 0)
    const fade = { x: 120, y: 20 }; // dissolve [120, 140): A keep 1, B keep 0
    const bucket = fakeBucket(data, 2, fade);
    const cam = {
      position: { x: 0, y: 0, z: 0 },
      getWorldDirection: (v: Vector3) => v.set(1, 0, 0)
    } as unknown as THREE.PerspectiveCamera;
    const probe = new LodProbe(
      () => [{ kind: 'scatter', buckets: [bucket] } as LodProbeStream],
      cam,
      () => ({ time: 0, revealS: 0 })
    );
    expect(probe.start(12, 30, 600)).toBe(2);

    // fly 10 m: B leaves the bucket while the shader keeps it OFF -> invisible churn
    cam.position.x = 10;
    bucket.n = 1;
    probe.sample();
    // B re-joins, still keep 0 -> invisible again
    bucket.n = 2;
    probe.sample();
    // the edge moves in past A -> A's flip has keep 1 on the BEFORE side -> visible
    fade.x = 60;
    probe.sample();

    const rep = probe.report();
    const a = rep.find((r) => r.x === 100)!;
    const b = rep.find((r) => r.x === 150)!;
    expect([a.rawChanges, a.visibleChanges, a.drawnChanges]).toEqual([1, 1, 1]);
    expect([b.rawChanges, b.visibleChanges, b.drawnChanges]).toEqual([2, 0, 0]);
    expect(b.changes.every((c) => c.v === false)).toBe(true);
    // the distance denominator: one 10 m step between samples
    expect(probe.stats().metresFlown).toBeCloseTo(10, 1);
  });
});
