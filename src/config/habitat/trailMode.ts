/* trailMode.ts - the worn path WITHOUT the habitat lab (planner 01:08).
 * Purpose: every lab composition answers five questions about the world - where the
 * plot is, which plants it places, how the ground scores, how the final pixel is
 * softened - and the P3 measurement only ever wanted ONE of them: the polyline. The
 * measured cost of the extra four was the whole lab arm: at c1 the lab with
 * `?tk=TRAIL` (no path drawn) still ran 34.2 fps against play's 39.8, the ground
 * outside the strip moved by meanAbs 9.9 against a 0.36 wind floor, and the near
 * daisies were gone. So this file holds the state of a mode that arms the path and
 * NOTHING else: `?trail=liveTrail` is the shipped live page plus the trail uniforms,
 * the trail grass kill and the trail splat rows.
 * Inputs: the URL (`?trail=<composition name>`, read once at boot the way
 * `habitatLab.ts` reads its own seed) and the worker's init message (a worker has no
 * window). Outputs: `activeTrailComposition(lab)`, the single point the trail readers
 * ask, plus `trailModeOn`/`trailModeName` for the probe.
 * Invariants: `armed` in habitatLab.ts stays FALSE here, so every plot gate
 * (`habitatPlotWeight`, `habitatLabHide`, `habitatKeepsPlant`, `habitatLabPlacesSlot`,
 * `labGroundSoftenValue`, `labSoftenFinal`) answers exactly what it answers on the
 * shipped page; the lab's own composition, when it IS armed, wins over this mode, so
 * `?habitatLab=1&comp=X` is byte-for-byte the old lab URL; an unknown name arms
 * nothing rather than an empty path; without the param nothing in this file is set and
 * live is byte-identical (golden terrain 0.000).
 * How to change safely: this file may only answer "which composition's TRAIL is
 * armed". The moment a reader wants a plot, a layer or a look, it belongs in the lab,
 * not here. Names are compositions (`HABITAT_COMPOSITIONS`), not plots. */
import { pageSearch } from '../../core/pageSearch';
import { HABITAT_COMPOSITIONS } from './compositions';
import { habitatLabOn } from '../habitatLab';
import type { HabitatComposition } from '../../world/habitat/composition';
import { labQueryFrom, trailQueryFrom } from '../habitatLabQuery';

let trailName: string | null = null;

/** Arm the path-only mode by COMPOSITION name. An unknown name is dropped, and a
 * named composition with no `trail` is dropped too: with nothing to draw the mode
 * would still change the shader's defines, which is the opposite of the point. */
export function armTrailMode(want: string | null | undefined): void {
  const comp = want ? HABITAT_COMPOSITIONS[want] ?? null : null;
  trailName = comp?.trail ? want ?? null : null;
}

export function trailModeOn(): boolean {
  return trailName !== null;
}

/** Which composition the path came from, for the probe and the console. */
export function trailModeName(): string | null {
  return trailName;
}

/** True when the path is armed by THIS mode and the lab is closed. The one reader
 * that needs the distinction is `applyTrailUniforms`: the scanned tread
 * (`uMatTrailScan`) is handed to the dirt and pebble ROWS of the material table, so
 * it repaints every natural soil patch in the world, not just the walk - measured at
 * c1 as meanAbs 5.6 on a hill with no path in it and 15.4 where soil shows, against a
 * 0.42 wind floor, and it survives `?tk=TRAIL` because the define only kills the walk
 * itself. A measurement mode may not carry that, so the scan stays off here. */
export function trailModeOnly(): boolean {
  return trailName !== null && !habitatLabOn();
}

/** The one question the trail readers ask: the lab's composition if the lab is open,
 * otherwise this mode's. Every other lab answer stays the shipped one, because the
 * lab's own `armed` flag is untouched - that is the whole design. */
export function activeTrailComposition(lab: HabitatComposition | null): HabitatComposition | null {
  return lab ?? (trailName ? HABITAT_COMPOSITIONS[trailName] ?? null : null);
}

if (typeof window !== 'undefined' && typeof window.location?.search === 'string') {
  const search = pageSearch();
  // The lab, when asked for, is the old URL and keeps its precedence.
  armTrailMode(labQueryFrom(search).on ? null : trailQueryFrom(search));
}
