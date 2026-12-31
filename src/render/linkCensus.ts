/* linkCensus.ts - name every GL program the renderer ACQUIRES after the boot
 * prewarm.
 * Why not the first attempt: a `gl.linkProgram` wrapper that READS the attached
 * shaders (getShaderParameter/getShaderSource) is itself a synchronous GL drain
 * - the 11-02 trace (cpu2b_trace1) priced that census at 1.47 s of ring waits
 * over a 12 s flight, and the minified build left its stacks unreadable. Rev 2
 * reads NO GL at all: three keeps its own wrapper list (`renderer.info.programs`);
 * every wrapper is plain JS with `name` (= the material's `name`, which every
 * STRAND material now sets - see the `name:` at each material's constructor) and
 * `cacheKey` (= three's full variant key: shader source ids, then every define,
 * then the precision, output color space, fog, shadow, instancing, skinning,
 * vertexColors, light-count fields).
 * Method: App snapshots that list at the END of the boot prewarm
 * (`markBootBaseline`). Scans before that snapshot are ignored (`ready`): the
 * prewarm is still linking then, and counting it produced a false 17/17 miss
 * report on the 11-02 run. After the snapshot, every wrapper NOT in it is a
 * miss, reported with the diff against the nearest boot key of the SAME name
 * (or of any name, flagged `acrossNames`) - the differing fields ARE the
 * trigger. Boot keys that later VANISH are `released`: three drops a program
 * when its last material is disposed (`releaseProgram`, three.module.js:7950),
 * so a released boot key plus a new key with the same name means the prewarm
 * compiled a variant the real frames do not use, and the real variant links
 * during play.
 * Inputs: the renderer; App calls `markBootBaseline()` right after
 * `preloadShaders`.
 * Outputs: `linkCensusReport()` for `App.info()` (and one console line per
 * miss, so a shot/bench run without the JSON field still shows it).
 * Invariants: OFF by default (`?prof=1` only); reads JS state only, never a GL
 * call; never changes rendering.
 * How to change safely: diagnostic; delete with the CPU2 investigation. */
import type * as THREE from 'three';

interface Pair {
  name: string;
  cacheKey: string;
}

interface NewProgram {
  /** three's wrapper.name = parameters.shaderName = the material's `name`. */
  name: string;
  /** three's full variant key (shader ids + every define + fog/lights/flags). */
  cacheKey: string;
  /** when it first appeared (performance.now ms, after the boot snapshot). */
  atMs: number;
  /** the boot-time key with the FEWEST differing comma-fields; `diff` lists the
   * fields only one side has - that IS the trigger. `acrossNames` = no boot
   * program had this material's name at all (the prewarm never drew it). */
  nearest: { key: string; diff: string[]; acrossNames?: boolean } | null;
}

let enabled = false;
let ready = false; // false until markBootBaseline ran: prewarm links are not misses
let baseline = new Set<Pair>();
let baselineList: Pair[] = [];
const seenKeys = new Set<string>(); // keys observed since the snapshot
const absentKeys = new Set<string>(); // seen, then gone (released) -> relink on return
const newPrograms: NewProgram[] = [];
const released = new Map<string, { name: string; key: string; atMs: number }>();
const reLinks = new Map<string, { n: number; name: string; key: string }>();
let lastLen = 0;
let lastCheckMs = 0;
let bootCount = 0;

/** Split three's cacheKey into its comma-separated fields for the diff. */
const fields = (key: string): string[] => key.split(',');

/** The boot key with the fewest differing fields; prefers the same material
 * name, falls back to any name (flagged) so a never-prewarmed material still
 * shows WHICH flag of a sibling variant is the likely cause. */
function diffAgainstBoot(name: string, key: string): NewProgram['nearest'] {
  const want = new Set(fields(key));
  let best: NewProgram['nearest'] = null;
  let bestSameName: NewProgram['nearest'] = null;
  for (const cand of baselineList) {
    const have = new Set(fields(cand.cacheKey));
    const diff: string[] = [];
    for (const f of want) if (!have.has(f)) diff.push(`+${f}`);
    for (const f of have) if (!want.has(f)) diff.push(`-${f}`);
    if (best === null || diff.length < best.diff.length) best = { key: cand.cacheKey, diff };
    if (cand.name === name && (bestSameName === null || diff.length < bestSameName.diff.length))
      bestSameName = { key: cand.cacheKey, diff };
  }
  if (bestSameName !== null) return bestSameName;
  if (best !== null) return { ...best, acrossNames: true };
  return null;
}

/** Enable the census (call right after the renderer exists). */
export function installLinkCensus(_renderer: THREE.WebGLRenderer, on: boolean): void {
  enabled = on;
}

/** Snapshot every program the boot prewarm produced. Call AFTER
 * `preloadShaders` resolves; everything appearing later is a miss. */
export function markBootBaseline(renderer: THREE.WebGLRenderer): void {
  if (!enabled) return;
  const progs = renderer.info.programs;
  if (progs === null) return;
  baseline = new Set(progs.map((p) => ({ name: p.name, cacheKey: p.cacheKey })));
  baselineList = [...baseline];
  bootCount = progs.length;
  for (const p of progs) seenKeys.add(p.cacheKey);
  lastLen = progs.length;
  lastCheckMs = 0; // the first post-snapshot scan runs immediately
  ready = true;
  console.info(
    `[linkcensus] boot baseline: ${progs.length} programs: ${baselineList
      .map((p) => p.name || '(unnamed)')
      .sort()
      .join(' ')}`
  );
}

/** One pass over `info().programs` (JS only - no GL call, no sync). Call from
 * the render loop behind `enabled`; it self-throttles to once a second. */
export function checkLinkCensus(renderer: THREE.WebGLRenderer): void {
  if (!enabled || !ready) return;
  const now = performance.now();
  if (now - lastCheckMs < 1000) return; // links are rare; a scan per second is enough
  lastCheckMs = now;
  const progs = renderer.info.programs;
  if (progs === null) return;
  const presentKeys = new Set<string>();
  for (const p of progs) presentKeys.add(p.cacheKey);
  for (const p of progs) {
    if (seenKeys.has(p.cacheKey)) {
      // a key that had disappeared and came back = release + re-LINK
      if (absentKeys.has(p.cacheKey)) {
        const row = reLinks.get(p.cacheKey) ?? { n: 0, name: p.name, key: p.cacheKey };
        row.n++;
        reLinks.set(p.cacheKey, row);
        absentKeys.delete(p.cacheKey);
        console.info(`[linkcensus] RE-LINK ${p.name} x${row.n} key: ${p.cacheKey.slice(0, 200)}`);
      }
      continue;
    }
    seenKeys.add(p.cacheKey);
    const rec: NewProgram = {
      name: p.name,
      cacheKey: p.cacheKey,
      atMs: now,
      nearest: diffAgainstBoot(p.name, p.cacheKey)
    };
    if (baseline.has({ name: p.name, cacheKey: p.cacheKey })) continue; // exact boot variant
    newPrograms.push(rec);
    console.info(
      `[linkcensus] NEW program at ${now.toFixed(0)} ms name=${p.name || '(unnamed)'}\n  key: ${rec.cacheKey.slice(0, 300)}\n  diff vs boot: ${rec.nearest?.diff.join(' ') ?? 'no boot key'}${rec.nearest?.acrossNames ? ' (no boot program of this name)' : ''}`
    );
  }
  // A boot program that is gone from the live list was released: the prewarm
  // linked a variant the frames no longer use.
  for (const b of baselineList) {
    if (presentKeys.has(b.cacheKey) || released.has(b.cacheKey)) continue;
    released.set(b.cacheKey, { name: b.name, key: b.cacheKey, atMs: now });
    console.info(`[linkcensus] RELEASED boot program ${b.name || '(unnamed)'} at ${now.toFixed(0)} ms`);
  }
  for (const k of seenKeys) if (!presentKeys.has(k)) absentKeys.add(k);
  for (const k of presentKeys) seenKeys.add(k);
  lastLen = progs.length;
}

export interface LinkCensusSummary {
  enabled: boolean;
  /** true once the boot snapshot exists (false = the run never reached it). */
  ready: boolean;
  bootPrograms: number;
  /** the boot snapshot, so a report can be read without re-running. */
  bootKeys: Array<{ name: string; key: string }>;
  /** programs acquired during play that the boot prewarm never produced. */
  newPrograms: NewProgram[];
  /** boot programs that vanished from `info.programs` (material disposed). */
  released: Array<{ name: string; key: string; atMs: number }>;
  /** cacheKeys released and re-acquired mid-play (each re-acquire after a
   * release costs a full GLSL link). */
  reLinks: Array<{ name: string; n: number; key: string }>;
  /** live program count at the last scan. */
  lastLen: number;
}

export function linkCensusReport(): LinkCensusSummary {
  return {
    enabled,
    ready,
    bootPrograms: bootCount,
    bootKeys: baselineList.map((p) => ({ name: p.name, key: p.cacheKey })),
    newPrograms,
    released: [...released.values()],
    reLinks: [...reLinks.values()],
    lastLen
  };
}
