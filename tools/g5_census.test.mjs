/* census: the CPU twin of the
 * grass density chain evaluated on 1x1 m cells at 1..4 m ahead of the USER cam
 * (cam=-2037.9,-4049.2,94.8,2.0475,-0.0550,8.40), each factor of the chain
 * printed separately: slots/m^2, splat density, quality, distance share/rank,
 * clumpEmpty, moss cull, the field-drift + k.z density draw, fan count, and the
 * final drawn blades/m^2. Throwaway probe: run with
 *   npx vitest run tools/g5_census.test.mjs
 * and read the printed table (it asserts nothing). */
import { describe, it } from 'vitest';
import { GRASS_V1 } from '../src/config/grass.ts';
import {
  buildPatch,
  bladeOf,
  sampleBlock,
  hash22,
  A_GRASS
} from '../src/world/scatter/grass.ts';
import { createHeightField } from '../src/world/height/createField.ts';
import { MaterialFields } from '../src/world/materials/fields.ts';
import {
  layoutParams,
  tierDistances,
  tierFor,
  patchTierDist,
  tierMarginM,
  grassShare,
  fansForTier,
  curveTiers
} from '../src/render/grass/grassLayout.ts';

const ss = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

describe('G5 census (prints, asserts nothing)', () => {
  it('density chain per 1x1 m cell ahead of the USER cam', () => {
    const kind = GRASS_V1.grass;
    const pm = GRASS_V1.patchM;
    const n = GRASS_V1.gridN;
    const layout = layoutParams(kind);
    const tierD = tierDistances(kind);
    const nCurve = curveTiers(kind);
    const margin = tierMarginM(GRASS_V1.rebuildDistM, kind.clumpCellM);
    const height = createHeightField(7, null);
    const probe = { height, fields: new MaterialFields(7, height), seaLevelM: -1000 };
    const means = new Float32Array(8 * 3);
    const camX = -2037.9;
    const camZ = -4049.2;
    const yaw = 2.0475;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);

    const patchCache = new Map();
    const patchAt = (ix, iz) => {
      const k = ix + ',' + iz;
      let p = patchCache.get(k);
      if (!p) {
        p = buildPatch(probe, ix, iz, means, GRASS_V1);
        patchCache.set(k, p);
      }
      return p;
    };
    const denAt = (x, z) => {
      const p = patchAt(Math.floor(x / pm), Math.floor(z / pm));
      const u = (x - Math.floor(x / pm) * pm) / pm;
      const v = (z - Math.floor(z / pm) * pm) / pm;
      return sampleBlock(p.a, n, u, v, A_GRASS);
    };
    // tile quality = clamp(max patch density / qualityAtDensity, floor, 1)
    let denMax = 0;
    const cix = Math.floor(camX / pm);
    const ciz = Math.floor(camZ / pm);
    for (let ix = cix - 1; ix <= cix + 1; ix++)
      for (let iz = ciz - 1; iz <= ciz + 1; iz++)
        denMax = Math.max(denMax, sampleBlock(patchAt(ix, iz).a, n, 0.5, 0.5, A_GRASS));
    const quality = Math.min(1, Math.max(GRASS_V1.qualityFloor ?? kind.qualityFloor, denMax / kind.qualityAtDensity));

    console.log(`\nG5 CENSUS user cam (${camX},${camZ}) yaw ${yaw}`);
    console.log(`r0 ${layout.r0.toFixed(2)} m  quality ${quality.toFixed(3)} (denMax ${denMax.toFixed(3)})`);
    console.log(
      ['cell', 'tier', 'slots/m2', 'splatD', 'rankK', 'emptyK', 'mossK', 'densK',
        'keep/m2', 'fans', 'blades/m2'].join('\t')
    );

    for (let d0 = 1; d0 <= 4; d0++) {
      const cx = camX + fx * (d0 + 0.5);
      const cz = camZ + fz * (d0 + 0.5);
      // the cell may straddle patch lines
      const ixs = new Set([Math.floor((cx - 0.5) / pm), Math.floor((cx + 0.5) / pm)]);
      const izs = new Set([Math.floor((cz - 0.5) / pm), Math.floor((cz + 0.5) / pm)]);
      let rankK = 0;
      let emptyK = 0;
      let mossK = 0;
      let densK = 0;
      let keep = 0;
      let blades = 0;
      let fanSum = 0;
      let splatSum = 0;
      let nSeen = 0;
      let tierShown = -1;
      for (const ix of ixs) {
        for (const iz of izs) {
          patchAt(ix, iz);
          const ti = tierFor(patchTierDist(ix, iz, pm, camX, camZ, margin), tierD);
          tierShown = ti;
          const nSlots = kind.tiers[ti].blades;
          const fans = fansForTier(ti, nCurve);
          const blade = {
            x: 0, z: 0, heightM: 0, widthM: 0, yaw: 0, phase: 0, curl: 0,
            thin: 0, dry: 0, dens: 0, tussock: false, masked: false, fieldD: 1
          };
          for (let slot = 0; slot < nSlots; slot++) {
            bladeOf(ix, iz, slot, kind, pm, blade, 0);
            if (blade.x < cx - 0.5 || blade.x > cx + 0.5 || blade.z < cz - 0.5 || blade.z > cz + 0.5)
              continue;
            nSeen++;
            const d = Math.hypot(blade.x - camX, blade.z - camZ);
            const share = quality * grassShare(d, layout);
            const rank = (slot + 0.5) / kind.bladesNear;
            if (rank > share) { rankK++; continue; }
            if (blade.masked) {
              // split the two mask sources
              const cm = kind.clumpCellM;
              const gx = Math.floor(blade.x / cm);
              const gz = Math.floor(blade.z / cm);
              if (blade.tussock && hash22(gx + 37.13, gz + 37.13)[0] < kind.clumpEmpty) emptyK++;
              else mossK++;
              continue;
            }
            const splat = denAt(blade.x, blade.z);
            splatSum += splat;
            const floorOn = kind.carpetDensFloor * (1 - ss(2 * layout.r0, kind.farM, d));
            const eff = blade.tussock ? blade.fieldD : Math.max(blade.fieldD, floorOn);
            if (blade.dens > splat * eff) { densK++; continue; }
            keep++;
            // fans the GPU draws for this slot at this d
            let f = Math.min(fans, 3);
            f -= ss(kind.tiers[2] ? 0.75 * tierD[2] : 1e6, tierD[2] ?? 1e6, d) > 0.5 && fans > 2 ? 1 : 0;
            if (fans >= 4) f += 1 - ss(0.6 * layout.r0, layout.r0, d); // leaf fades out
            fanSum += f;
            blades += f;
          }
        }
      }
      console.log(
        [
          d0 + 'm', tierShown,
          (kind.tiers[tierShown].blades / (pm * pm)).toFixed(0),
          (nSeen ? splatSum / Math.max(1, nSeen - rankK - emptyK - mossK) : 0).toFixed(3),
          rankK, emptyK, mossK, densK,
          keep.toFixed(0),
          (keep ? fanSum / keep : 0).toFixed(2),
          blades.toFixed(0)
        ].join('\t')
      );
    }
  });
});
