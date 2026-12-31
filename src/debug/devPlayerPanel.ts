/* devPlayerPanel.ts - the `player` folder of the debug panel (one section of
 * the split installDebug; see dev.ts for the panel's frame).
 * Purpose: the walking model's numbers (eye height, speeds, slope thresholds,
 * gravity, head bob) bound to PLAYER_V1; the player system re-reads them every
 * frame, so a drag changes the next footstep.
 * Inputs: the lil-gui root. Outputs: one closed folder, no frame updater.
 * Invariants: metres/seconds; slope thresholds in degrees.
 * How to change safely: bind PLAYER_V1 directly - the player rig must never
 * hold its own copy of these. */
import type GUI from 'lil-gui';
import type { App } from '../app/App';
import { PLAYER_V1 } from '../config/player';
import type { PanelUpdater } from './panelSection';

/** Build `player`. */
export function installPlayerPanel(gui: GUI, _app: App): PanelUpdater | undefined {
  const player = gui.addFolder('player');
  player.add(PLAYER_V1, 'eyeM', 0.5, 2.5, 0.01).name('eye m');
  player.add(PLAYER_V1, 'crouchEyeM', 0, 1.7, 0.01).name('crouch eye m');
  player.add(PLAYER_V1, 'creepEyeM', 0, 1, 0.01).name('creep eye m');
  player.add(PLAYER_V1, 'crouchSpeedK', 0.05, 1, 0.01).name('crouch speed x');
  player.add(PLAYER_V1, 'creepSpeedK', 0.05, 1, 0.01).name('creep speed x');
  player.add(PLAYER_V1, 'walkSpeedMps', 0.5, 12, 0.1).name('walk m/s');
  player.add(PLAYER_V1, 'runSpeedMps', 1, 25, 0.1).name('run m/s');
  player.add(PLAYER_V1, 'slowSlopeDeg', 5, 45, 0.5).name('slow deg');
  player.add(PLAYER_V1, 'slideSlopeDeg', 15, 70, 0.5).name('slide deg');
  player.add(PLAYER_V1, 'jumpSpeedMps', 0, 20, 0.1).name('jump m/s');
  player.add(PLAYER_V1, 'gravityMps2', 3, 40, 0.5).name('gravity m/s2');
  player.add(PLAYER_V1, 'bobAmpM', 0, 0.2, 0.001).name('bob m');
  player.close();
  return undefined;
}
