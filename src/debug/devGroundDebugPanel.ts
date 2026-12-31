/* devGroundDebugPanel.ts - the `ground debug` folder of the debug panel (one
 * section of the split installDebug; see dev.ts for the panel's frame).
 * Purpose: the splat rules drawn INSTEAD of shading, so a flat lobed patch can
 * be named by the rule that painted it rather than by guessing (cloud shadow
 * and grassGroundTint were already A/B-ruled out this way).
 * Inputs: the lil-gui root. Outputs: one closed folder, no frame updater.
 * Invariants: same slot as `?dbg=N` (core/config.ts -> App writes
 * U.uDebugView), so a live tweak and a shot agree; the initial value reads the
 * uniform, not a copy.
 * How to change safely: add the new view to the dropdown AND to the view list
 * in src/shaders/terrain/terrainDebug.glsl - the numbers must match. */
import type GUI from 'lil-gui';
import type { App } from '../app/App';
import { U } from '../render/shared/uniforms';
import type { PanelUpdater } from './panelSection';

/** Build `ground debug`. */
export function installGroundDebugPanel(gui: GUI, _app: App): PanelUpdater | undefined {
  const groundDebug = { view: U.uDebugView.value };
  const gdebug = gui.addFolder('ground debug');
  gdebug
    .add(groundDebug, 'view', {
      off: 0,
      '1 winning layer': 1,
      '2 runner-up weight': 2,
      '3 slope/curv/moist': 3,
      '4 runner-up layer': 4,
      '5 winning scan': 5
    })
    .name('ground debug')
    .onChange((v: number) => {
      U.uDebugView.value = v;
    });
  gdebug.close();
  return undefined;
}
