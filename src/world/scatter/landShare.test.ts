/* landShare.test.ts - which plants the land map lets stand. */
import { describe, expect, it } from 'vitest';
import { landShare } from './oakSites';

const at = (trees: number, clear: number) => ({ treesAt: () => trees, clearAt: () => clear });
describe('landShare', () => {
  it('keeps plumes to open grass: not under trees, not on sand or its thin green film', () => {
    expect(landShare(at(0, 0), 'open', 0, 0)).toBe(1);
    expect(landShare(at(1, 0), 'open', 0, 0)).toBe(0);
    expect(landShare(at(0, 1), 'open', 0, 0)).toBe(0);
    expect(landShare(at(0, 0.28), 'open', 0, 0)).toBeLessThan(0.5);
  });
  it('lets everything stand where nobody mapped the land', () => {
    expect(landShare(at(-1, 0), 'open', 0, 0)).toBe(1);
  });
});
