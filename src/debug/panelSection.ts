/* panelSection.ts - the contract one debug-panel module implements.
 * Purpose: dev.ts owns the GUI frame, the stats overlay and the F1 toggle;
 * each section module builds its own folder tree and returns a per-frame
 * telemetry updater (or nothing when it has no live readout). dev.ts calls
 * the updaters only while the panel is visible, so a hidden panel costs one
 * array walk per frame.
 * Invariants: an updater must be allocation-free and DOM-cheap - it runs every
 * frame; write textContent, never rebuild rows.
 * How to change safely: format a readout in the module that owns the folder
 * the readout was appended to; do not reach across sections. */
import type GUI from 'lil-gui';
import type { App } from '../app/App';

/** One per-frame telemetry refresh for a panel section. */
export type PanelUpdater = (app: App) => void;

/** The shape every installXPanel(gui, app) export follows. */
export type PanelInstaller = (gui: GUI, app: App) => PanelUpdater | undefined;
