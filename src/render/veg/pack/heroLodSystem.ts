/* heroLodSystem.ts - arms the hero tree's mesh -> impostor LOD.
 *
 * Purpose: the LOD needs the hero mesh handle (owned by the props family) and the
 * pack atlas (plants family). Neither may import the other, and the grove system
 * must stay optional (`?packgrove=0`), so the hand-off lives here: it awaits the
 * handle the hero publishes and hands it to the pack LOD.
 * Inputs: shared SystemDeps (nothing used), window.location.search for `heroImp=0`.
 * Outputs: one system with no per-frame work of its own (the LOD wraps the hero's tick).
 * Invariants: a missing hero or a failed pack load leaves the mesh alone; the system
 * never throws at boot.
 * How to change safely: keep this the ONLY place that arms the hero LOD.
 */
import { pageSearch } from '../../../core/pageSearch';
import type { System } from '../../../app/systems';
import { heroWhenReady } from '../../shared/heroRegistry';
import { armHeroImpostorLod } from './heroImpostorLod';

export function createHeroLodSystem(): System {
  const base = `${import.meta.env.BASE_URL.replace(/\/$/, '')}/packs`;
  void (async () => {
    if (new URLSearchParams(pageSearch()).get('heroImp') === '0') return;
    try {
      armHeroImpostorLod(await heroWhenReady(), base);
    } catch (e) {
      console.warn('[sotmOak] heroLod arm failed, mesh stays', e);
    }
  })();
  return { name: 'heroLod', update(): void { /* the LOD wraps the hero's own tick */ }, dispose(): void { /* nothing owned */ } };
}
