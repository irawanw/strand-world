/* devVegAaPanel.ts - the `veg aa` folder of the debug panel (one section of the
 * split installDebug; see dev.ts for the panel's frame).
 * Purpose: FLY CP12-A impostor coverage knobs + CP12-C mesh/impostor pixel-radius
 * knobs, bound live to config/vegAa.ts. impSoftLod is copied to its uniform on
 * every impostor draw sync; the pt rows are read on the next view refresh/claim.
 * Inputs: the lil-gui root. Outputs: one closed folder, no telemetry row.
 * Invariants: the pair is edited through getters/setters, not a copied tuple.
 * How to change safely: `impSoftLod` is read at draw sync, so a drag shows on
 * the next impostor draw without a reload. */
import type GUI from 'lil-gui';
import { VEG_AA_V1 } from '../config/vegAa';

export function installVegAaPanel(gui: GUI): void {
  const veg = gui.addFolder('veg aa');
  const lod = VEG_AA_V1.impSoftLod;
  veg.add({
    get v(): number { return lod[0]; },
    set v(x: number) { lod[0] = x; }
  }, 'v', 0, 7, 0.1).name('imp soft lod from');
  veg.add({
    get v(): number { return lod[1]; },
    set v(x: number) { lod[1] = x; }
  }, 'v', 0, 7, 0.1).name('imp soft lod full');
  veg.add(VEG_AA_V1, 'ptCrownHM', 4, 24, 0.5).name('pt crown m');
  veg.add(VEG_AA_V1, 'ptMeshMinPx', 20, 200, 1).name('pt mesh min px');
  veg.add(VEG_AA_V1, 'ptClaimCap', 40, 400, 5).name('pt claim cap');
  veg.add(VEG_AA_V1, 'ptClaimHystM', 0.5, 10, 0.5).name('pt claim hyst m');
  const clamp = VEG_AA_V1.ptMeshRadiusClampM;
  veg.add({
    get v(): number { return clamp[0]; },
    set v(x: number) { clamp[0] = x; }
  }, 'v', 20, 120, 1).name('pt mesh radius min m');
  veg.add({
    get v(): number { return clamp[1]; },
    set v(x: number) { clamp[1] = x; }
  }, 'v', 40, 200, 1).name('pt mesh radius max m');
  veg.close();
}
