/* kills.test.ts - the URL contract of the dev-only shader defines.
 * Purpose: prove a production/golden URL compiles NOTHING extra (the bag is empty, so the
 * program is byte-identical) and that only the two views this file knows about switch on:
 * the `?tk=/gk=/rk=` kill lists and CP1.11d's `?dbg=nan` NaN paint.
 * Inputs: window.location.search, stubbed per case (Node has no location, as in tests).
 * Invariants: an unknown token is dropped, never compiled; the numeric ground view
 * `?dbg=3` must not light the NaN paint.
 * How to change safely: a name added to a kill list must already have its shader block. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { killDefines, dbgViewDefines, REAL_KILLS, TERRAIN_KILLS } from './kills';

function search(q: string) {
  vi.stubGlobal('window', { location: { search: q } });
}
afterEach(() => vi.unstubAllGlobals());

describe('dbgViewDefines - the CP1.11d NaN view shares ?dbg= with the ground view', () => {
  it('is off on a clean URL, a Node boot and the numeric ground view', () => {
    expect(dbgViewDefines()).toEqual({});
    search('');
    expect(dbgViewDefines()).toEqual({});
    search('?dbg=3');
    expect(dbgViewDefines()).toEqual({});
    search('?dbg=1&rk=BLOOM');
    expect(dbgViewDefines()).toEqual({});
  });
  it('compiles exactly one define for ?dbg=nan, and survives a kill arm next to it', () => {
    search('?dbg=nan');
    expect(dbgViewDefines()).toEqual({ REAL_DBG_NAN: '' });
    search('?real=1&rk=BLOOM&dbg=NAN');
    expect(dbgViewDefines()).toEqual({ REAL_DBG_NAN: '' });
    expect(killDefines('rk', REAL_KILLS, 'KILL_REAL_')).toEqual({ KILL_REAL_BLOOM: '' });
  });

  it('a changed search recomputes the cached bags (GC1)', () => {
    search('?tk=FOG,BOGUS');
    expect(killDefines('tk', TERRAIN_KILLS)).toEqual({ KILL_FOG: '' });
    expect(dbgViewDefines()).toEqual({});
    search('?tk=NORM&dbg=LITTERATLAS');
    expect(killDefines('tk', TERRAIN_KILLS)).toEqual({ KILL_NORM: '' });
    expect(dbgViewDefines()).toEqual({ REAL_DBG_LITTERATLAS: '' });
    search('');
    expect(killDefines('tk', TERRAIN_KILLS)).toEqual({});
    expect(dbgViewDefines()).toEqual({});
  });
});
