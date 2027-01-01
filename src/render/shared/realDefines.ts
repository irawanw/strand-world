/* realDefines.ts - the REAL_<FEATURE> defines a material adds (docs/realism/README.md 5).
 * Purpose: the single place that turns "this page is in realism mode and this feature's
 * config group is enabled" into shader defines, so a feature is compiled in or out and never
 * switched by a runtime branch - a branch alone re-scheduled float math and moved live
 * pixels in P3, which is why the whole realism build compiles behind defines.
 * Inputs: a map feature -> "its config group is enabled" (from `config/realism.ts`), plus
 * `realOn()` (this page's mode, read once at boot) and the URL's `?rk=` cost arms.
 * Outputs: `{ REAL_<F>: '' }` for the enabled features when the mode is armed, plus
 * `{ KILL_REAL_<F>: '' }` for the killed ones; `{}` on any live URL, so the shipped program
 * is byte-identical (the flags-off golden stays 0.000).
 * Invariants: pure given `realOn()`; a feature name is upper-cased here and must match the
 * `REAL_<F>` the shader wraps in `#if defined(REAL_X) && !defined(KILL_REAL_X)`; a kill name
 * outside `REAL_KILLS` is dropped, so a typo shows up as a dead arm, never a compile failure;
 * nothing in the shipped build calls this yet - CP0.2 creates the helper, the features adopt
 * it in their own checkpoints.
 * How to change safely: add the feature to `REAL_KILLS` (kills.ts) and wrap its shader term
 * FIRST, then ask for it here; never move a term out of the `#if`. */
import { pageSearch } from '../../core/pageSearch';
import { realDefaultsArmed, realOn } from '../../config/realism';
import { killDefines, REAL_DEFAULT_KILLS, REAL_KILLS } from '../../debug/kills';
import { urlParam } from '../../core/urlQuery';

/** The define a kill arm writes for a real feature: `?rk=shadow` -> `KILL_REAL_SHADOW`. */
const KILL_PREFIX = 'KILL_REAL_';

/** The kill bag this page REALLY arms: the URL's own `?rk=` list, plus `REAL_DEFAULT_KILLS`
 * when the overlay says the defaults are armed (RP1: mode on, no `rkdef=0`; the mode gate
 * lives in `config/realism.ts`, arch 4.4). The gate is the OVERLAY's answer and not the URL
 * alone, because `realKilled()` reads only the URL - add the list there unguarded and a LIVE
 * page would compile six kill defines it never compiled before, which is exactly what the
 * byte-identical golden forbids. */
/** One bag per (mode, URL). `killDefines` caches the `?rk=` half; this cache also removes
 * the second URLSearchParams that used to run for `?rkon` on EVERY `realKilled()` call.
 * The mode is in the key so a test that calls armReal() without changing the URL still
 * recomputes. The bag is frozen - spread it before adding the default kills. */
const bagCache = new Map<string, Readonly<Record<string, string>>>();

function buildRealKillBag(withDefaults: boolean): Record<string, string> {
  const bag: Record<string, string> = { ...killDefines('rk', REAL_KILLS, KILL_PREFIX) };
  if (!withDefaults) return bag;
  // TEMP RP2 probe: `?rkon=MINPX,CARDS` puts named default kills BACK on (arms the
  // feature again one group at a time); a live URL never carries it.
  const on = urlParam('rkon')?.split(',').map((x) => x.trim().toUpperCase()) ?? [];
  for (const name of REAL_DEFAULT_KILLS) if (!on.includes(name)) bag[`${KILL_PREFIX}${name}`] = '';
  return bag;
}

function realKillBag(): Readonly<Record<string, string>> {
  const search = typeof window === 'undefined' ? '' : pageSearch();
  // realDefaultsArmed() is false both off-mode and with ?rkdef=0; with the URL in the key
  // that fully describes the bag, and it avoids adding another realOn() call in this file.
  const withDefaults = realDefaultsArmed();
  const key = `${withDefaults ? 1 : 0}\u0000${search}`;
  let bag = bagCache.get(key);
  if (!bag) { bag = Object.freeze(buildRealKillBag(withDefaults)); bagCache.set(key, bag); }
  return bag;
}

export function realDefines(
  features: Readonly<Record<string, boolean>>
): Record<string, string> {
  if (!realOn()) return {};
  const out: Record<string, string> = {};
  for (const [name, on] of Object.entries(features)) {
    if (on) out[`REAL_${name.toUpperCase()}`] = '';
  }
  return { ...out, ...realKillBag() };
}

/** Is one `?rk=` arm on this URL?
 * A kill is normally a shader define, and a define reaches nothing that is not a shader - so
 * the CPU-side arms of R1 read it here instead: a caster, which has no term to switch off
 * (CP1.4, `scatter/vegKindShadowCast.ts`), a depth pass that skips its own draw (CP1.4b,
 * `shadow/shadowSystem.ts`), and a group of uniform values (CP1.7, `realGroupArmed` below).
 * Same list, same prefix, so one `?rk=` bag drives both halves of
 * an attribution pair and a URL never needs a second parameter. */
export function realKilled(name: string): boolean {
  return `${KILL_PREFIX}${name}` in realKillBag();
}

/** Are a real-mode group's VALUES in play: the mode on and its `?rk=` arm off?
 * From CP1.7 most of a realism term is a uniform VALUE (the sward's AO depths) and no define
 * can remove a value, so the material asks this and writes the LIVE number when the arm is on
 * - otherwise `?rk=SWARD` would be a half-killed look and the attribution pair would lie.
 * Same list and prefix as the defines, so one `?rk=` bag still drives both halves. */
export function realGroupArmed(name: string): boolean {
  return realOn() && !realKilled(name);
}
