/* devDemPanel.ts - the `elevation` folder of the debug panel (one section of
 * the split installDebug; see dev.ts for the panel's frame).
 * Purpose: the elevation survey is a BUILD-time input - the worker pools take
 * it once, at creation - so nothing here is editable: the folder says what the
 * ground actually is.
 * Inputs: the lil-gui root and App (which survey is loaded, if any).
 * Outputs: one closed folder of disabled rows, no frame updater.
 * Invariants: every row is `.disable()`d on purpose; flipping DEM_V1.enabled
 * needs a reload plus a re-bake of every cached texture, which is a config
 * edit, not a slider.
 * How to change safely: new survey metadata goes beside the sea-level row and
 * stays disabled. */
import type GUI from 'lil-gui';
import type { App } from '../app/App';
import { DEM_V1 } from '../config/dem';
import type { PanelUpdater } from './panelSection';

/** Build `elevation`. */
export function installDemPanel(gui: GUI, app: App): PanelUpdater | undefined {
  const elevation = gui.addFolder('elevation');
  elevation
    .add({ source: app.dem ? app.params.dem : 'procedural (no survey loaded)' }, 'source')
    .disable();
  if (app.dem) {
    elevation.add({ seaLevelM: app.dem.map.header.seaLevelM }, 'seaLevelM').disable();
    elevation.add({ outerBlendM: DEM_V1.outerBlendM }, 'outerBlendM').disable();
    elevation.add({ cutLevels: DEM_V1.cutLevels.join(' ') }, 'cutLevels').disable();
  }
  elevation.close();
  return undefined;
}
