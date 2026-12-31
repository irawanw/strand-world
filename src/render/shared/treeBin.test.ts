/* treeBin.test.ts - FW3 contract: a baked static TreeData is byte-identical to
 * the worker build, so shipping a file cannot change the tree the user reviews. */
import { describe, expect, it } from 'vitest';
import { buildTreeData, type TreeData } from './buildData';
import { defaultProfile } from '../../config/trees/profile';
import { decodeTreeData, encodeTreeData, treeFileName } from './treeBin';

describe('treeBin', () => {
  it('round-trips a built tree with no data loss', () => {
    // A small tree keeps the test under a second; the codec is size-agnostic.
    const profile = { ...defaultProfile(), heightM: 6 };
    const data = buildTreeData(profile, 7);
    const bytes = encodeTreeData(data);
    const back = decodeTreeData(bytes);
    expect(back).not.toBeNull();
    expect(back!.key).toBe(data.key);
    expect(back!.leafCount).toBe(data.leafCount);
    expect(back!.meta).toEqual(data.meta);
    expect(back!.o).toEqual(data.o);
    expect(back!.wind.count).toBe(data.wind.count);
    expect(back!.wind.nodeAxis).toEqual(data.wind.nodeAxis);
    expect(back!.wind.rest).toEqual(data.wind.rest);
    expect(back!.sc.count).toBe(data.sc.count);
    expect(back!.sc.pos).toEqual(data.sc.pos);
    expect(back!.sc.parent).toEqual(data.sc.parent);
    expect(back!.sc.radius).toEqual(data.sc.radius);
    expect(back!.sc.level).toEqual(data.sc.level);
    expect(back!.sc.carry).toEqual(data.sc.carry);
    expect(back!.leaves).toEqual(data.leaves);
    // byte-exact: re-encoding the decoded object reproduces the file exactly.
    expect(new Uint8Array(encodeTreeData(back!))).toEqual(new Uint8Array(bytes));
  }, 120_000);

  it('rejects a truncated or corrupt file', () => {
    const bytes = encodeTreeData({ v: 1, key: 'k|1|1', leaves: new Float32Array(4) } as TreeData);
    expect(decodeTreeData(new Uint8Array(bytes).slice(0, 8).buffer)).toBeNull();
    const bad = new Uint8Array(bytes); bad[8] = 0xff;
    expect(decodeTreeData(bad.buffer)).toBeNull();
  });

  it('makes URL-safe stable file names', () => {
    const a = treeFileName('broadleaf|12|0|1|normal|1|200', 7);
    expect(a).toMatch(/^sotm_[0-9a-f]{8}_7\.bin$/);
    expect(treeFileName('broadleaf|12|0|1|normal|1|200', 7)).toBe(a);
  });
});
