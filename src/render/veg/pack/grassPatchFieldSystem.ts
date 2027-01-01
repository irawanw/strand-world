/* grassPatchFieldSystem.ts - `?grassimp=1`: draw the far grass field as ONE instanced
 * pack-impostor draw instead of millions of live blade triangles.
 *
 * The live grass system still draws near blades (<= `cutM`); this system fills the ring
 * beyond it with 2.5 m patch impostors baked from the SAME game generator (C7/C8), placed
 * on a deterministic world-anchored grid, + ground-colour takeover past the field.
 * Inputs: shared SystemDeps. Outputs: impostor meshes + per-frame camera update.
 * Invariants: core/rng only; dry ground only; one draw per variant; hidden from sea passes.
 * How to change safely: GRASSPATCH_V1 owns the grid/cut radii; `?grassimp=N` overrides the
 * cut distance for same-session A/B (0 = the live field, no impostors).
 */
import { pageSearch } from '../../../core/pageSearch';
import { rand } from '../../../core/rng';
import { createHeightField } from '../../../world/height/createField';
import type { SystemDeps } from '../../../app/systemDeps';
import type { System } from '../../../app/systems';
import { loadPack } from './packLoader';
import { createPatchField, type PatchField, type PatchPlacement } from './grassPatchField';

export const GRASSPATCH_V1 = {
  /** Impostor field annulus and spacing (metres from the camera's spawn region). */
  rMin: 12, rMax: 70, cellM: 1.25, seed: 0x47524153, minGround: 0.8
} as const;

export function createGrassPatchFieldSystem(deps: SystemDeps): System {
  const { scene, camera, config, dem } = deps;
  const q = new URLSearchParams(pageSearch());
  const rMax = Number(q.get('grassimp')) > 1 ? Number(q.get('grassimp')) : GRASSPATCH_V1.rMax;
  // `?grassMin=N` moves the inner radius for the same-session A/B. Default starts past
  // the live near-grass field (~12 m) so the patch boxes never appear under the camera.
  const rMin = Number(q.get('grassMin')) > 0 ? Number(q.get('grassMin')) : GRASSPATCH_V1.rMin;
  const height = createHeightField(config.seed, dem?.map ?? null);
  const cuts = new Float32Array(3);
  const base = `${import.meta.env.BASE_URL.replace(/\/$/, '')}/packs`;
  const fields: PatchField[] = [];
  let disposed = false;

  void (async () => {
    try {
      // The mixed manifest's first pack is an oak; the grass variants are named directly.
      // Load the three grass variants; variant is chosen by a stable per-cell hash.
      const packs = await Promise.all([0, 1, 2].map((v) => loadPack(base, 'grass', v)));
      if (disposed) return;
      const byVariant: PatchPlacement[][] = [[], [], []];
      const cell = GRASSPATCH_V1.cellM;
      const span = Math.ceil(rMax / cell);
      const cx = -1828, cz = -4014; // hero oak meadow - the review region
      for (let iz = -span; iz <= span; iz++) for (let ix = -span; ix <= span; ix++) {
        const gx = cx + ix * cell, gz = cz + iz * cell;
        const r = Math.hypot(gx - cx, gz - cz);
        if (r < rMin || r > rMax) continue;
        height.cutsAt(gx, gz, cuts, 0);
        const y = cuts[0]!;
        if (y <= GRASSPATCH_V1.minGround) continue;
        const v = Math.floor(rand(GRASSPATCH_V1.seed, 0x564152, ix, iz, 0) * 3);
        const yaw = rand(GRASSPATCH_V1.seed, 0x564152, ix, iz, 1) * Math.PI * 2;
        const scale = 0.85 + rand(GRASSPATCH_V1.seed, 0x564152, ix, iz, 2) * 0.3;
        byVariant[v]!.push({ x: gx, y, z: gz, yaw, scale });
      }
      for (let v = 0; v < 3; v++) {
        if (!byVariant[v]!.length) continue;
        const field = createPatchField(packs[v]!, byVariant[v]!);
        scene.add(field.mesh);
        fields.push(field);
      }
      console.info(`[grassPatchField] ${fields.reduce((s, f) => s + f.count, 0)} patches in ${fields.length} draws`);
    } catch (e) {
      console.warn('[grassPatchField] pack load failed, live grass stays', e);
    }
  })();

  return {
    name: 'grassPatchField',
    update(): void { for (const f of fields) f.setCamera(camera); },
    render(): void { for (const f of fields) f.setCamera(camera); },
    dispose(): void {
      disposed = true;
      for (const f of fields) { scene.remove(f.mesh); f.dispose(); }
      fields.length = 0;
    }
  };
}
