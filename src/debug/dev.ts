/* dev.ts - debug UI: the lil-gui panel frame + stats-gl overlay.
 * Purpose: live knobs (time of day, weather, world, player) and frame timing
 * without touching code; invisible by default so shots stay clean. Each panel
 * SECTION lives in its own devXPanel.ts module (image, sea, light+sky, weather,
 * player, ground debug, scatter, palms, grass, elevation, tune); this file is
 * the frame: the GUI root, the clock, the stats overlay, the F1 toggle and the
 * per-frame walk over the sections' telemetry updaters.
 * Contract: hidden unless config.debug (?debug=1); F1 toggles at runtime.
 * Invariants: no scene mutation from the UI - it writes App.params and the
 * src/config tunables only; stats subscribes to the bus 'frame' event, never
 * its own rAF. `params.exposure` is NOT editable here: render/light.ts derives
 * it from the hour every frame, so the panel edits LIGHT_V1.exposureDay/Night.
 * Time units: the app stores timeOfDay as a fraction of the solar day (poses
 * and ?t= history use that), the panel speaks hours - the `clock` shim converts
 * in one place. daySpeedHps defaults to 0 so a shot run never drifts.
 * How to change safely: a new section is a new devXPanel.ts exporting
 * installXPanel(gui, app) and returning its live-row updater (or undefined);
 * register it once in the ordered list below - the order is the folder order. */
import type * as THREE from 'three';
import GUI from 'lil-gui';
import Stats from 'stats-gl';
import type { App } from '../app/App';
import type { Config } from '../core/config';
import { LIGHT_V1 } from '../config/lighting';
import { installSeaPanel } from './devSeaPanel';
import { installLightPanel } from './devLightPanel';
import { installWeatherPanel } from './devWeatherPanel';
import { installPlayerPanel } from './devPlayerPanel';
import { installGroundDebugPanel } from './devGroundDebugPanel';
import { installScatterPanel } from './devScatterPanel';
import { installPalmPanel } from './devPalmPanel';
import { installGrassPanel } from './devGrassPanel';
import { installDemPanel } from './devDemPanel';
import { installTunePanel } from './devTunePanel';
import { installImagePanel } from './devImagePanel';
import { installVegAaPanel } from './devVegAaPanel';
import type { PanelUpdater } from './panelSection';

/** seconds between panel telemetry-row refreshes */
const ROW_REFRESH_S = 0.25;

export function installDebug(app: App, config: Config): void {
  const gui = new GUI({ title: 'STRAND debug' });
  const clock = {
    get hour(): number {
      return app.params.timeOfDay * 24;
    },
    set hour(v: number) {
      app.params.timeOfDay = (((v % 24) + 24) % 24) / 24;
    },
    /** hours of simulated day per real second; 0 = frozen (shot default) */
    daySpeedHps: 0
  };
  gui.add(clock, 'hour', 0, 24, 0.01).name('time of day h');
  gui.add(clock, 'daySpeedHps', 0, 2, 0.001).name('day speed h/s');
  gui.add(LIGHT_V1, 'exposureDay', 0.2, 2, 0.01).name('exposure');

  // One module per panel section, in folder order. Each returns the updater
  // for its live telemetry row, or undefined when the folder has none.
  installLightPanel(gui, app);
  // the sea: every knob there is a WATER_V1 binding, so it lives in ./devSeaPanel.ts
  installSeaPanel(gui);
  installVegAaPanel(gui);
  const updaters = [
    installImagePanel(gui, app),
    installWeatherPanel(gui, app),
    installPlayerPanel(gui, app),
    installGroundDebugPanel(gui, app),
    installScatterPanel(gui, app),
    installPalmPanel(gui, app),
    installGrassPanel(gui, app),
    installDemPanel(gui, app),
    installTunePanel(gui, app)
  ].filter((u): u is PanelUpdater => u !== undefined);

  // stats-gl reads a WebGLRenderer directly, so on WebGPU it is not created at all
  // (12-16: it used to be created anyway and updated every frame for nothing).
  const stats = app.backend === 'webgl' ? new Stats({ trackFPS: true, trackCPT: false }) : null;
  if (stats) {
    document.body.appendChild(stats.dom); // v4 leaves DOM mounting to the app
    void stats.init(app.renderer as THREE.WebGLRenderer).catch((e: unknown) => {
      console.warn('[dev] stats-gl unavailable:', e);
    });
  }
  // 12-16 (user: "simplified right panel, fps must equal no-debug"): the panel opens
  // COLLAPSED to its title bar; click it to expand. The HUD line (hud.ts) keeps fps.
  gui.close();
  let visible = config.debug;
  const apply = (): void => {
    if (visible) gui.show();
    else gui.hide();
    if (stats) stats.dom.style.display = visible ? '' : 'none';
  };
  apply();

  let sinceRows = 0;
  app.bus.on('frame', ({ dt }) => {
    if (clock.daySpeedHps > 0) clock.hour += clock.daySpeedHps * dt;
    // Only while the overlay shows (F1): hidden, stats-gl still redrew its canvas graphs on
    // every SIM STEP - 16 % of the main thread at the coast cam (fastshot frame profile 12-13).
    if (!visible) return;
    stats?.update();
    // Telemetry rows are DOM text writes (style/layout work every frame): refresh at
    // 4 Hz and only while the panel is expanded - a collapsed panel costs nothing.
    sinceRows += dt;
    if (gui._closed || sinceRows < ROW_REFRESH_S) return;
    sinceRows = 0;
    for (const update of updaters) update(app);
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'F1') {
      e.preventDefault();
      visible = !visible;
      apply();
    } else if (e.key === '[') {
      clock.hour -= 0.25; // nudge the hour to compare two skies
    } else if (e.key === ']') {
      clock.hour += 0.25;
    }
  });
}
