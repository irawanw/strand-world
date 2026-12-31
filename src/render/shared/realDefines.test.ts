/* realDefines.test.ts - the realism define bag's contract (R0 CP0.2, docs/realism 5).
 * What it guards: a live page compiles NOTHING new (`{}` while the mode is off, which is the
 * byte-identical shipped program), a real page compiles exactly the enabled features under
 * `REAL_<F>`, and a `?rk=` kill writes `KILL_REAL_<F>` - the prefix is what stops a real arm
 * colliding with a terrain `?tk=` or grass `?gk=` kill on the same URL. An unknown kill name
 * is dropped, so a typo costs a dead arm and never a shader-compile failure.
 * RP1 (planner RP1 brief): a real page ALSO arms `REAL_DEFAULT_KILLS` (the simple-comfortable
 * look) unless the URL says `?rkdef=0`, which puts the RL2.x plate back; a LIVE page still
 * compiles `{}` - the golden gate is the proof. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { armReal } from '../../config/realism';
import { killDefines, REAL_DEFAULT_KILLS, REAL_KILLS } from '../../debug/kills';
import { realDefines, realKilled } from './realDefines';

const KILL_PREFIX = 'KILL_REAL_';

/** What every armed real page now carries besides its URL's own `?rk=` list (RP1). */
const DEFAULT_BAG: Record<string, string> = Object.fromEntries(
  REAL_DEFAULT_KILLS.map((n) => [`${KILL_PREFIX}${n}`, ''])
);

afterEach(() => {
  vi.unstubAllGlobals();
  armReal(false);
});

describe('realDefines (RL0.2 / CP0.2)', () => {
  it('a page that is not in realism mode compiles nothing new', () => {
    armReal(false);
    expect(realDefines({})).toEqual({});
    expect(realDefines({ shadow: true, post: true, grass: true })).toEqual({});
  });

  it('realism mode compiles the enabled features, only those, plus the RP1 defaults', () => {
    armReal(true);
    expect(realDefines({ SHADOW: true, POST: false })).toEqual({ REAL_SHADOW: '', ...DEFAULT_BAG });
    expect(realDefines({ shadow: true, horizon: true })).toEqual({
      REAL_SHADOW: '',
      REAL_HORIZON: '',
      ...DEFAULT_BAG
    });
    expect(realDefines({})).toEqual({ ...DEFAULT_BAG });
  });

  it('?rk= writes KILL_REAL_<NAME>, drops a name the plan does not know', () => {
    vi.stubGlobal('window', { location: { search: '?rk=shadow,post,bogus' } });
    expect(killDefines('rk', REAL_KILLS, KILL_PREFIX)).toEqual({
      KILL_REAL_SHADOW: '',
      KILL_REAL_POST: ''
    });
  });

  it('a real page carries its features AND its kills in one bag', () => {
    armReal(true);
    vi.stubGlobal('window', { location: { search: '?rk=shadow,post,bogus' } });
    expect(realDefines({ SHADOW: true, GRASS: true, POST: true })).toEqual({
      REAL_SHADOW: '',
      REAL_GRASS: '',
      REAL_POST: '',
      KILL_REAL_SHADOW: '',
      KILL_REAL_POST: '',
      ...DEFAULT_BAG
    });
  });

  it('RP1: ?rkdef=0 puts the RL2.x plate back - no default kills, URL arms still work', () => {
    armReal(true);
    vi.stubGlobal('window', { location: { search: '?real=1&rkdef=0&rk=post' } });
    expect(realDefines({ GRASS: true, POST: true })).toEqual({
      REAL_GRASS: '',
      REAL_POST: '',
      KILL_REAL_POST: ''
    });
  });

  it('RP1: the default list is geometry + highlights, never the colour groups', () => {
    // The rule in kills.ts: blade GEOMETRY or a HIGHLIGHT goes in; PAINT stays out.
    for (const k of ['SHAPE', 'TNORMAL', 'SPEC', 'SWARD'])
      expect(REAL_DEFAULT_KILLS).toContain(k);
    // RP6: MINPX left the list - off, a sub-pixel blade dissolves into a row of dots.
    expect(REAL_DEFAULT_KILLS).not.toContain('MINPX');
    // RP2 (planner 06:45): CARDS left the list - killing it left far blades sub-pixel =
    // the bright dots the user sees at fly height; live draws cards there, so real does too.
    expect(REAL_DEFAULT_KILLS).not.toContain('CARDS');
    for (const k of ['TINT', 'STRIP', 'SHADOW', 'AERIAL'])
      expect(REAL_DEFAULT_KILLS).not.toContain(k);
    expect(new Set(REAL_DEFAULT_KILLS).size).toBe(REAL_DEFAULT_KILLS.length);
    for (const k of REAL_DEFAULT_KILLS) expect(REAL_KILLS).toContain(k);
  });

  it('the cached real bag recomputes when the search changes (GC1)', () => {
    armReal(true);
    vi.stubGlobal('window', { location: { search: '?real=1&rk=shadow' } });
    expect(realKilled('SHADOW')).toBe(true);
    expect(realKilled('POST')).toBe(false);
    vi.stubGlobal('window', { location: { search: '?real=1&rk=post' } });
    expect(realKilled('SHADOW')).toBe(false);
    expect(realKilled('POST')).toBe(true);
    vi.stubGlobal('window', { location: { search: '?real=1&rk=post&rkon=SHAPE' } });
    expect(realDefines({ GRASS: true }).KILL_REAL_SHAPE).toBeUndefined();
  });

  it('a clean URL writes no kill define at all (Node has no window)', () => {
    armReal(true);
    expect(killDefines('rk', REAL_KILLS, KILL_PREFIX)).toEqual({});
  });

  it('the kill list is the plan: unique, upper-case, R1-R9 covered', () => {
    expect(new Set(REAL_KILLS).size).toBe(REAL_KILLS.length);
    for (const k of REAL_KILLS) expect(k).toBe(k.toUpperCase());
    for (const k of ['SHADOW', 'GRASS', 'ROCK', 'TREE', 'ATMOS']) expect(REAL_KILLS).toContain(k);
  });
});
