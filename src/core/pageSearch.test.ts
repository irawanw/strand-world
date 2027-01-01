/* pageSearch.test.ts - a build's defaults reach the modules while the address stays as typed. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dropStartQuery } from '../app/cleanUrl';
import { pageSearch } from './pageSearch';
import { refreshUrlQuery, urlParam } from './urlQuery';

describe('pageSearch', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('is empty without a page', () => expect(pageSearch()).toBe(''));
  it('reads the handed-over settings first, and the address alone after the start', () => {
    vi.stubGlobal('window', { location: { search: '?at=1,2' }, __STRAND_QUERY: '?at=1,2&field=1' });
    refreshUrlQuery();
    expect([pageSearch(), urlParam('field')]).toEqual(['?at=1,2&field=1', '1']);
    dropStartQuery(); refreshUrlQuery();
    expect([pageSearch(), urlParam('field')]).toEqual(['?at=1,2', null]);
  });
});
