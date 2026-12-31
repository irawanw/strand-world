/* devLightPanel.ts - the `light` and `sky` folders of the debug panel (one
 * section of the split installDebug; see dev.ts for the panel's frame).
 * Purpose: the light rig and the sky model are read from LIGHT_V1/SKY_V1 every
 * frame, so every row here re-tints the scene and the next shot live.
 * Inputs: the lil-gui root. Outputs: two closed folders, no frame updater.
 * Invariants: `params.exposure` is NOT editable here - render/light.ts derives
 * it from the hour every frame, so the panel edits LIGHT_V1.exposureDay/Night
 * (the day exposure row itself sits on the dev.ts root, beside the clock).
 * How to change safely: bind the live config objects; never copy values. */
import type GUI from 'lil-gui';
import type { App } from '../app/App';
import { FOG_V1, LIGHT_V1 } from '../config/lighting';
import { SKY_V1 } from '../config/sky';
import type { PanelUpdater } from './panelSection';

/** Build `light` + `sky`; the rig re-reads config per frame, so no updater. */
export function installLightPanel(gui: GUI, _app: App): PanelUpdater | undefined {
  const light = gui.addFolder('light');
  light.add(LIGHT_V1, 'sunIntensity', 0, 5, 0.05).name('sun');
  light.add(LIGHT_V1, 'moonIntensity', 0, 2, 0.01).name('moon');
  light.add(LIGHT_V1, 'hemiIntensity', 0, 3, 0.05).name('hemi');
  light.add(LIGHT_V1, 'groundAlbedo', 0, 0.5, 0.005).name('ground albedo');
  light.add(LIGHT_V1, 'bounceK', 0, 3, 0.05).name('sun bounce x');
  light.add(LIGHT_V1, 'fogDensity', 0, 0.0006, 0.000005).name('fog 1/m');
  light.add(LIGHT_V1, 'fogBaseY', -50, 400, 5).name('fog base m');
  light.add(LIGHT_V1, 'fogHeightScaleM', 20, 2000, 10).name('fog scale m');
  // RL2.11d: 'mean' = the fog colour reads the cloud sheet's low-pass mean;
  // 'full' is the pre-RL2.11d look (`?tk=FOGCLOUD` pins it regardless).
  light.add(FOG_V1, 'cloudInFog', ['mean', 'full']).name('cloud in fog');
  light.add(LIGHT_V1, 'dayRamp', 0.5, 4, 0.05).name('dawn ramp');
  light.add(LIGHT_V1, 'sunTintStrength', 0, 1, 0.01).name('sun tint');
  light.add(LIGHT_V1, 'exposureNight', 1, 5, 0.05).name('night exposure');
  light.close();

  const sky = gui.addFolder('sky');
  sky.add(SKY_V1, 'latitudeDeg', -66, 66, 0.5).name('latitude deg');
  sky.add(SKY_V1, 'declinationDeg', -23.5, 23.5, 0.5).name('declination deg');
  sky.add(SKY_V1, 'turbidity', 1, 6, 0.05).name('turbidity');
  sky.add(SKY_V1, 'rayleigh', 0, 4, 0.02).name('rayleigh');
  sky.add(SKY_V1, 'mieCoefficient', 0, 0.02, 0.0002).name('mie');
  sky.add(SKY_V1, 'mieDirectionalG', 0, 0.99, 0.01).name('mie g');
  sky.add(SKY_V1, 'sunBrightness', 0, 3000, 5).name('sun radiance');
  sky.add(SKY_V1, 'skyExposure', 0.005, 0.1, 0.001).name('sky exposure');
  sky.add(SKY_V1, 'nightAmount', 0, 3, 0.01).name('night');
  sky.add(SKY_V1, 'starAmount', 0, 3, 0.01).name('stars');
  sky.add(SKY_V1, 'moonAmount', 0, 60, 0.5).name('moon');
  sky.close();
  return undefined;
}
