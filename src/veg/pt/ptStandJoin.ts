/* ptStandJoin.ts - several species' near stands driven as one.
 * Purpose: every species owns a stand (its maps); the forest, its far field and the frame loop see one.
 * Inputs: the PtStand list; the shared wind and light uniforms. Outputs: joinStands, lightSpecies.
 * Invariants: a site belongs to exactly one stand (PtPool owns), so claims never overlap.
 * How to change safely: a new PtStand member needs its line here. */
import { PT_OAK_FLUTTER, PT_OAK_STRENGTH_PER_MPS } from '../../config/ptWind';
import { U } from '../../render/shared/uniforms';
import type { PtMaterials } from './ptMaterials';
import type { PtStand } from './ptStand';

/** The species' stands as one: each owns its sites, all of them drive the one far picture field. */
export function joinStands(stands: readonly PtStand[]): PtStand {
  return {
    meshes: stands.flatMap((s) => s.meshes),
    update(camPos, dt) { for (const s of stands) s.update(camPos, dt); },
    setFieldApi(api) { for (const s of stands) s.setFieldApi(api); },
    drop(from, to) { for (const s of stands) s.drop(from, to); },
    nearHole() { // the smallest: past it a claimed tree's picture is hidden by its own keep
      return stands.map((s) => s.nearHole()).reduce((a, b) => (b[1] < a[1] ? b : a));
    },
    info() {
      const all = stands.map((s) => s.info()), sum = (k: 'claims' | 'slots' | 'l0' | 'l1' | 'l2'): number => all.reduce((n, i) => n + i[k], 0);
      return { ...all[0]!, claims: sum('claims'), slots: sum('slots'), l0: sum('l0'), l1: sum('l1'), l2: sum('l2') };
    },
    dispose() { for (const s of stands) s.dispose(); }
  };
}

/** Wind, sun and sky of every species for this frame (tt = seconds). */
export function lightSpecies(matsOf: readonly PtMaterials[], tt: number): void {
  const wd = U.uWindDir.value, direction = (Math.atan2(wd.y, wd.x) * 180) / Math.PI;
  for (const mats of matsOf) {
    mats.wind.update(tt, PT_OAK_STRENGTH_PER_MPS * U.uWindSpeed.value, { direction, flutter: PT_OAK_FLUTTER });
    mats.setSun(U.uKeyDir.value, U.uKeyColor.value, 1);
    mats.setAmbient(U.uSkyColor.value, U.uGroundColor.value);
  }
}
