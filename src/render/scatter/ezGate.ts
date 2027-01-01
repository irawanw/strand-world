/* ezGate.ts (TE1) - the two URL switches of the ez-tree path, in ONE tiny module.
 * Purpose: `?ezv1=1` (fall back to our invented v1 shapes) and `?ezSolo=<preset>`
 * (draw one kind) are read by BOTH the grove (treeSystem/ezTreeAssets) and the
 * shrub kind (bushAssets/bushSystem). They live here, not in ezTreeAssets.ts,
 * because that module pulls the tree loader's whole import graph (treeAssets,
 * treeFar, the meshopt simplifier) and the shrub path must not drag it into its
 * deferred chunk just to ask a URL question.
 * Inputs: `location.search`. Outputs: booleans / the solo key.
 * - READ ONCE PER URL (perf, planner 13:40 fix 1): the two answers are cached against
 *   `location.search`, because `ezSoloKey` is asked from the per-instance bucket
 *   selectors of BOTH streamed kinds (treeSystem, bushSystem) - thousands of calls per
 *   frame - and `new URLSearchParams` per call measured 30.4 -> 94 ms of cpuFrameMs at
 *   pose=c1 real=1 on the 3060, on BOTH arms (the gate is not ez-only). A different
 *   search recomputes, so a test or a dev reload that changes the URL still answers.
 *   `realGroupArmed` sits behind the same cache: it is a URL + config question too.
 * Invariants:
 * - The grove is the DEFAULT in real=1 only: a live page (real=0) never arms it,
 *   so the shipped look and the live golden cannot move.
 * - `realGroupArmed` is the house gate (render/shared/realDefines.ts), used rather
 *   than a bare `realOn()` because arch_check ratchets `realOn()` calls per file.
 *   It has no REAL_KILLS row yet - kills.ts is the planner's - so `?rk=EZTREE` does
 *   not resolve today; the gate is the plain real-mode answer.
 * How to change safely: this is the only place the parameter names are spelled. */
import { pageSearch } from '../../core/pageSearch';
import { realGroupArmed } from '../shared/realDefines';
import { urlParams } from '../../core/urlQuery';

/** The cached answers, keyed by the search string they were read from. */
let readFrom: string | null = null;
let soloKey = '';
let lodOn = false;
let ezOn = true;

/** Re-read the URL when - and only when - it is a different URL. */
function readGates(): void {
  const search = typeof location === 'undefined' ? '' : pageSearch();
  if (search === readFrom) return;
  readFrom = search;
  const p = urlParams();
  soloKey = (p.get('ezSolo') ?? '').trim().toLowerCase();
  lodOn = p.get('ezLod') === '1';
  ezOn = realGroupArmed('EZTREE') && p.get('ezv1') !== '1';
}

/** Is the ez-tree grove/shrub path armed for this boot? */
export function ezTreeOn(): boolean {
  readGates();
  return ezOn;
}

/** TE1 review rig (planner 10:06 step 2, "a lab sheet per kind"): `?ezSolo=ash_small`
 * draws ONE kind, so a sheet photographs a single preset with the other fourteen
 * out of the frame. Matched on the preset FILE name (no spaces) against the variant
 * names of every kind that wears the filter; '' = no solo = the shipped view. */
export function ezSoloKey(): string {
  readGates();
  return soloKey;
}

/** TE3 (planner 13:26): `?ezLod=1` arms ez-tree's own decimated `createGeometry(detail)`
 * levels for the tree3d `mid`/`far` buckets. MEASURED AND NOT SHIPPED (docs/arch/
 * P2_REPORT.md `## TE3`): on the 3060, same build, one binary, this switch as the only
 * difference - pose c1 on foot 62.9 fps -> 58.2 fps and pose veg_grove_far 47.4 -> 43.4,
 * with p95 39.7 -> 44.6 ms and heap +85 MB. Fewer triangles per instance (mid 0.42x of
 * near vs 0.80x, far 0.25x vs 0.72x - tools/te3_lod_probe.mjs) but bigger leaf cards, so
 * the crown costs more PIXELS and the third createGeometry+rank pass lands as a stall in
 * the streaming window. The default is therefore the rank-prefix cut we ship; the arm
 * stays here so the number can be re-taken. One build, two arms, no rebuild between the
 * two walk_fps runs - the only way the pair is measured against the same binary. */
export function ezLodOn(): boolean {
  readGates();
  return lodOn;
}
