/* devPalmPanel.ts - the `palms` folder of the debug panel (one section of the
 * split installDebug; see dev.ts for the panel's frame).
 * Purpose: a palm is a tree to the renderer, so the wind and straw sliders in
 * the tree folder move them too - but NOT its ground mark: a palm's shade is a
 * crown on a bare trunk over bright sand, so it has its own `palmShadow*`
 * numbers (see config/scatter.ts). What else is palm-only is the HABITAT - the
 * altitude band and which ground layers accept a clump - plus the seaward lean.
 * Inputs: the lil-gui root. Outputs: one closed folder, no frame updater (the
 * palm count lives in the ground-cover row).
 * Invariants: the habitat knobs resample (a clump's home is decided when the
 * cell is generated); the distance knobs are live.
 * How to change safely: keep resample-bearing rows on onFinishChange; a new
 * habitat knob belongs in config/scatter.ts first. */
import type GUI from 'lil-gui';
import type { App } from '../app/App';
import { SCATTER_V1 } from '../config/scatter';
import { resampleRocks } from './devResample';
import type { PanelUpdater } from './panelSection';

/** Build `palms`. */
export function installPalmPanel(gui: GUI, _app: App): PanelUpdater | undefined {
  const palm = gui.addFolder('palms');
  palm.add(SCATTER_V1, 'palmsEnabled').name('palms (reload)');
  palm
    .add(SCATTER_V1.palm, 'cellM', 6, 24, 1)
    .name('cell m')
    .onFinishChange(() => resampleRocks());
  palm
    .add(SCATTER_V1.palm, 'maxPerCell', 0, 8, 1)
    .name('per cell')
    .onFinishChange(() => resampleRocks());
  palm.add(SCATTER_V1.palm, 'drawM', 200, 3000, 25).name('far draw m');
  palm.add(SCATTER_V1.palm, 'lodM', 20, 400, 5).name('mesh->far m');
  palm.add(SCATTER_V1.palm, 'fadeM', 0, 400, 5).name('fade m');
  palm.add(SCATTER_V1.palm, 'sinkFrac', 0, 0.2, 0.005).name('sink frac');
  palm.add(SCATTER_V1.palm, 'scaleMin', 0.3, 1.5, 0.05).name('scale min');
  palm.add(SCATTER_V1.palm, 'scaleMax', 1, 3, 0.05).name('scale max');
  palm.add(SCATTER_V1.palm, 'tiltMaxDeg', 0, 20, 0.5).name('seaward tilt deg');
  palm
    .add(SCATTER_V1, 'palmAltMinM', 0, 20, 0.5)
    .name('alt min m')
    .onFinishChange(() => resampleRocks());
  palm
    .add(SCATTER_V1, 'palmAltMaxM', 5, 300, 5)
    .name('alt max m')
    .onFinishChange(() => resampleRocks());
  for (const k of Object.keys(SCATTER_V1.palm.densityByLayer)) {
    palm
      .add(SCATTER_V1.palm.densityByLayer as Record<string, number>, k, 0, 2, 0.01)
      .name(`${k} share`)
      .onFinishChange(() => resampleRocks());
  }
  palm
    .add(SCATTER_V1.palm, 'clusterWavelengthM', 15, 200, 5)
    .name('clump m')
    .onFinishChange(() => resampleRocks());
  palm
    .add(SCATTER_V1.palm, 'clusterLo', 0, 1, 0.01)
    .name('clump lo')
    .onFinishChange(() => resampleRocks());
  palm
    .add(SCATTER_V1.palm, 'clusterHi', 0, 1, 0.01)
    .name('clump hi')
    .onFinishChange(() => resampleRocks());
  palm
    .add(SCATTER_V1, 'palmShadowRadius', 0, 1, 0.02)
    .name('mark radius xH')
    .onFinishChange(() => resampleRocks());
  palm
    .add(SCATTER_V1, 'palmShadowSun', 0, 0.6, 0.02)
    .name('mark sun push xH')
    .onFinishChange(() => resampleRocks());
  palm
    .add(SCATTER_V1, 'palmShadowStrength', 0, 1, 0.05)
    .name('mark strength')
    .onFinishChange(() => resampleRocks());
  palm
    .add(SCATTER_V1, 'palmShadowLiftM', 0, 1.2, 0.05)
    .name('mark lift m')
    .onFinishChange(() => resampleRocks());
  return undefined;
}
