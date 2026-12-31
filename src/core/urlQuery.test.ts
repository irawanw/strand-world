/* urlQuery.test.ts - the GC3 cache contract: one parse per URL, recompute on change.
 * Invariants: Node has no live URL (null); a changed search is never stale; the
 * game's real-mode gate still reads ?real=0 as false through the cached reader. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { urlParam, urlParams, refreshUrlQuery, forestOverlayOn } from './urlQuery';
import { realMode } from '../config/worldPoc';

function search(q: string | null) {
  vi.stubGlobal('window', q === null ? undefined : { location: { search: q } });
}
afterEach(() => vi.unstubAllGlobals());

describe('urlQuery (GC3)', () => {
  it('has no live URL in Node', () => {
    search(null);
    expect(urlParam('real')).toBeNull();
    expect(urlParams().get('real')).toBeNull();
  });

  it('recomputes when the search changes', () => {
    search('?real=0&poc=1');
    expect(urlParam('real')).toBe('0');
    expect(urlParam('poc')).toBe('1');
    search('?real=1&poc=0');
    expect(urlParam('real')).toBe('1');
    expect(urlParam('poc')).toBe('0');
    search('');
    expect(urlParam('real')).toBeNull();
    expect(urlParams().toString()).toBe('');
  });

  it('refreshUrlQuery re-reads a changed URL (the page rAF tick path)', () => {
    search('?rk=TREE');
    refreshUrlQuery();
    expect(urlParam('rk')).toBe('TREE');
    search('?rk=POST');
    refreshUrlQuery(); // one native read, then the cached value is used
    expect(urlParam('rk')).toBe('POST');
  });

  it('the SI forest overlay is off in the mesh-only walk lab (FW1)', () => {
    search('?forest=1');
    expect(forestOverlayOn()).toBe(true);
    search('?forest=1&lab=fw');
    expect(forestOverlayOn()).toBe(false);
    search('?lab=fw');
    expect(forestOverlayOn()).toBe(false);
  });

  it('realMode still reads ?real=0 as false through the cache', () => {
    search('?real=0');
    expect(realMode()).toBe(false);
    search('?real=1');
    expect(realMode()).toBe(true);
    search('');
    expect(realMode()).toBe(true); // real is the default
  });
});
