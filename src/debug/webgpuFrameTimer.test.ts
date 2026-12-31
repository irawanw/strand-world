/* webgpuFrameTimer.test.ts — PT.9a per-pass split: a fake timestamp pool with
 * uids 'r:1:5:f10', 'r:2:9:f10', 'c:1:3:f10' + label maps must yield the exact
 * per-label sums; an unlabelled call voids the split (total kept, split empty).
 * Pure-function tests (parseUid / splitFrameDurations / passLabel) — no GPU. */
import { describe, expect, it } from 'vitest';
import { parseUid, passLabel, splitFrameDurations } from './webgpuFrameTimer';

describe('parseUid', () => {
  it('parses render and compute uids', () => {
    expect(parseUid('r:1:5:f10')).toEqual({ kind: 'r', call: 1, frame: 10 });
    expect(parseUid('r:2:9:f10')).toEqual({ kind: 'r', call: 2, frame: 10 });
    expect(parseUid('c:1:3:f10')).toEqual({ kind: 'c', call: 1, frame: 10 });
  });
  it('rejects foreign strings', () => {
    expect(parseUid('x:1:2:f3')).toBeNull();
    expect(parseUid('r:1:f10')).toBeNull();
    expect(parseUid('')).toBeNull();
  });
});

describe('splitFrameDurations', () => {
  // Keys are `${frame}:${call}` (frameCalls resets per frame in three).
  const labels = new Map([['10:1', 'main'], ['10:2', 'shadow.c0']]);
  it('sums per label for one frame', () => {
    const s = splitFrameDurations(
      [['r:1:5:f10', 4.0], ['r:2:9:f10', 1.5]], labels, 'pass.');
    expect(s.total).toBeCloseTo(5.5);
    expect(s.complete).toBe(true);
    expect(s.perLabel.get('pass.main')).toBeCloseTo(4.0);
    expect(s.perLabel.get('pass.shadow.c0')).toBeCloseTo(1.5);
  });
  it('compute pool splits under the compute. prefix', () => {
    const cl = new Map([['10:1', 'oceanFFT']]);
    const s = splitFrameDurations([['c:1:3:f10', 2.25]], cl, 'compute.');
    expect(s.complete).toBe(true);
    expect(s.perLabel.get('compute.oceanFFT')).toBeCloseTo(2.25);
  });
  it('an unlabelled call voids the split but keeps the total', () => {
    const s = splitFrameDurations(
      [['r:1:5:f10', 4.0], ['r:7:9:f10', 1.5]], labels, 'pass.');
    expect(s.total).toBeCloseTo(5.5);
    expect(s.complete).toBe(false);
    expect(s.perLabel.size).toBe(0);
  });
  it('a negative duration voids the split', () => {
    const s = splitFrameDurations([['r:1:5:f10', -1]], labels, 'pass.');
    expect(s.complete).toBe(false);
    expect(s.perLabel.size).toBe(0);
  });
});

describe('passLabel', () => {
  it('priority: passName > camera.name > scene.name > target > call<N>', () => {
    expect(passLabel({ name: 's', userData: { passName: 'p' } }, { name: 'c' }, 't', 3)).toBe('p');
    // camera before scene: shadow/sea passes render the game scene ('main')
    // through their own named cameras and must not be masked by it.
    expect(passLabel({ name: 's' }, { name: 'shadow.c0' }, 't', 3)).toBe('shadow.c0');
    expect(passLabel({ name: '' }, { name: 'c' }, 't', 3)).toBe('c');
    expect(passLabel({ name: 'main' }, { name: '' }, 't', 3)).toBe('main');
    expect(passLabel(null, null, 'tgt', 3)).toBe('tgt');
    expect(passLabel(null, null, undefined, 3)).toBe('call3');
  });
});
