/* devWeatherPanel.ts - the `wind`, `clouds` and `rain` folders of the debug
 * panel (one section of the split installDebug; see dev.ts for the frame).
 * Purpose: one wind drives the grass, the sea's FFT spectrum and the clouds,
 * so these three folders are the whole weather console; each folder ends in a
 * live readout of what the shader is actually shading with.
 * Inputs: the lil-gui root. Outputs: three closed folders + one frame updater
 * (compass arrow, local gust, cloud shade/bank, wetness lag).
 * Invariants: `rainAmount` is weather STATE and lives on App.params (a pose or
 * ?rain= sets it); the rest are RAIN_V1 physics. Both are re-read every frame
 * by their systems, so a slider changes the next frame and the next shot. The
 * rain instance count is NOT here: the streak buffer is built once at init, so
 * a live count would lie.
 * How to change safely: the readouts prove CPU-twin/GPU agreement - if the
 * ground darkens while cloud shadow reads 0, the bug is in the CPU twin, not
 * in this panel. */
import type GUI from 'lil-gui';
import type { App } from '../app/App';
import { WIND_V1 } from '../config/wind';
import { CLOUD_V1 } from '../config/clouds';
import { RAIN_V1 } from '../config/rain';
import type { PanelUpdater } from './panelSection';

/** The wind folder + its compass row; returns the live nodes. */
function windFolder(gui: GUI): { arrowG: Element | null; windReadout: Element | null } {
  // One wind, and since the sea spectrum rework it is also the sea's: the FFT
  // spectrum is baked from these two numbers, so dragging speed m/s grows the
  // waves and blowing toward deg turns the whole swell field - the same
  // weather everywhere.
  const wind = gui.addFolder('wind (sea spectrum)');
  wind.add(WIND_V1, 'dirDeg', 0, 360, 1).name('blows toward deg');
  wind.add(WIND_V1, 'speedMps', 0, 25, 0.1).name('speed m/s');
  wind.add(WIND_V1, 'gustAmp', 0, 1, 0.01).name('gust amp');
  // A compass that speaks with the live telemetry (params.wind): the arrow points
  // downwind, the readout shows the LOCAL gust at the player, so a passing gust
  // is visible as weather rather than as a number that never moves.
  const windRow = document.createElement('div');
  windRow.style.cssText = 'display:flex;align-items:center;gap:6px;padding:4px;color:inherit';
  windRow.innerHTML =
    '<svg width="40" height="40" viewBox="-20 -20 40 40" style="flex:none">' +
    '<circle r="17" fill="none" stroke="currentColor" stroke-opacity=".25"/>' +
    '<g><line x1="0" y1="12" x2="0" y2="-8" stroke="currentColor" stroke-width="2"/>' +
    '<path d="M0 -15 L4.5 -7 L-4.5 -7 Z" fill="currentColor"/></g></svg><span></span>';
  wind.domElement.appendChild(windRow);
  const arrowG = windRow.querySelector('g');
  const windReadout = windRow.querySelector('span');
  wind.close();
  return { arrowG, windReadout };
}

/** The clouds folder + the two shader-agreement rows. */
function cloudsFolder(gui: GUI): { cloudReadout: Element | null; bankReadout: Element | null } {
  const clouds = gui.addFolder('clouds');
  clouds.add(CLOUD_V1, 'cover', 0, 1, 0.01).name('cover');
  clouds.add(CLOUD_V1, 'density', 0, 1, 0.01).name('density');
  clouds.add(CLOUD_V1, 'edgeSoftness', 0.01, 1, 0.01).name('edge softness');
  clouds.add(CLOUD_V1, 'scaleM', 500, 12000, 50).name('tile m');
  clouds.add(CLOUD_V1, 'baseYm', 300, 6000, 25).name('sheet height m');
  clouds.add(CLOUD_V1, 'thicknessM', 50, 2000, 10).name('thickness m');
  clouds.add(CLOUD_V1, 'hgG', 0, 0.95, 0.01).name('silver lining g');
  clouds.add(CLOUD_V1, 'sunScale', 0, 3, 0.01).name('lit scale');
  clouds.add(CLOUD_V1, 'ambientScale', 0, 3, 0.01).name('ambient scale');
  clouds.add(CLOUD_V1, 'shadowStrength', 0, 1, 0.01).name('ground shadow');
  clouds.add(CLOUD_V1, 'hazeM', 5000, 200000, 1000).name('haze m');
  clouds.add(CLOUD_V1, 'lowBaseYm', 100, 2000, 10).name('bank base m');
  clouds.add(CLOUD_V1, 'lowThicknessM', 50, 1200, 10).name('bank thickness m');
  clouds.add(CLOUD_V1, 'lowCover', 0, 1, 0.01).name('bank cover');
  clouds.add(CLOUD_V1, 'lowDensity', 0, 1, 0.01).name('bank density');
  clouds.add(CLOUD_V1, 'bankFogDensityM', 0, 0.02, 0.0005).name('bank fog 1/m');
  // the numbers the shader is shading with: if the ground darkens while
  // cloudShadow reads 0, or the summit goes white while cloudBank reads 0, the
  // CPU twin and the GPU tap disagree.
  const cloudRow = document.createElement('div');
  cloudRow.style.cssText = 'display:flex;gap:6px;padding:4px;color:inherit;font:11px monospace';
  cloudRow.innerHTML = '<span>overhead shade</span><b></b>';
  clouds.domElement.appendChild(cloudRow);
  const cloudReadout = cloudRow.querySelector('b');
  const bankRow = document.createElement('div');
  bankRow.style.cssText = 'display:flex;gap:6px;padding:4px;color:inherit;font:11px monospace';
  bankRow.innerHTML = '<span>bank at eye</span><b></b>';
  clouds.domElement.appendChild(bankRow);
  const bankReadout = bankRow.querySelector('b');
  clouds.close();
  return { cloudReadout, bankReadout };
}

/** The rain folder + the wetness-lag row. */
function rainFolder(gui: GUI, app: App): Element | null {
  const rain = gui.addFolder('rain');
  // `amount` is weather STATE (a pose or ?rain= sets it) and lives on params; the
  // rest are RAIN_V1 physics. Both are re-read every frame by the rain system, so
  // a slider changes the next frame and the next shot.
  rain.add(app.params, 'rainAmount', 0, 1, 0.01).name('amount');
  rain.add(RAIN_V1, 'fallMps', 2, 20, 0.1).name('fall m/s');
  rain.add(RAIN_V1, 'streakS', 0.02, 0.3, 0.005).name('streak s');
  rain.add(RAIN_V1, 'widthPx', 0.5, 4, 0.1).name('width px');
  rain.add(RAIN_V1, 'opacity', 0.05, 0.8, 0.01).name('opacity');
  const box = {
    get radius(): number {
      return RAIN_V1.boxXm;
    },
    set radius(v: number) {
      // X and Z stay symmetric: a box that is wider in one axis reads as weather
      // moving sideways, which is the wind's job, not the box's
      RAIN_V1.boxXm = v;
      RAIN_V1.boxZm = v;
    }
  };
  rain.add(box, 'radius', 20, 300, 5).name('box radius m');
  rain.add(RAIN_V1, 'boxYm', 20, 300, 5).name('box height m');
  rain.add(RAIN_V1, 'ringCellM', 1, 8, 0.1).name('ring cell m');
  rain.add(RAIN_V1, 'ringLifeS', 0.3, 3, 0.05).name('ring life s');
  rain.add(RAIN_V1, 'ringMaxM', 0.1, 2, 0.05).name('ring max m');
  rain.add(RAIN_V1, 'ringWidthM', 0.02, 0.4, 0.005).name('ring width m');
  rain.add(RAIN_V1, 'ringAmpM', 0, 0.05, 0.001).name('ring amp m');
  rain.add(RAIN_V1, 'wetDarken', 0.1, 1, 0.01).name('wet darken');
  rain.add(RAIN_V1, 'wetRiseS', 0.5, 30, 0.5).name('wet time s');
  rain.add(RAIN_V1, 'wetDryS', 1, 180, 1).name('dry time s');
  // the one number a still cannot show: wetness LAGS the rain, so this row proves
  // the integration is running (turn the rain off and watch it fall slowly)
  const rainRow = document.createElement('div');
  rainRow.style.cssText = 'display:flex;gap:6px;padding:4px;color:inherit;font:11px monospace';
  rainRow.innerHTML = '<span>wetness</span><b></b>';
  rain.domElement.appendChild(rainRow);
  const rainReadout = rainRow.querySelector('b');
  rain.close();
  return rainReadout;
}

/** Build the weather folders; the returned updater refreshes the live rows. */
export function installWeatherPanel(gui: GUI, app: App): PanelUpdater | undefined {
  const { arrowG, windReadout } = windFolder(gui);
  const { cloudReadout, bankReadout } = cloudsFolder(gui);
  const rainReadout = rainFolder(gui, app);
  return (a: App): void => {
    const w = a.params.wind;
    // north is up in the SVG, and dirDeg is measured from north clockwise, so
    // the same number rotates the arrow and steers the world.
    arrowG?.setAttribute('transform', `rotate(${w.dirDeg.toFixed(1)})`);
    if (windReadout) windReadout.textContent = `${w.localMps.toFixed(1)} m/s  gust ${w.gust.toFixed(2)}`;
    if (cloudReadout) cloudReadout.textContent = a.params.cloudShadow.toFixed(2);
    if (bankReadout) bankReadout.textContent = a.params.cloudBank.toFixed(2);
    if (rainReadout) {
      rainReadout.textContent = `${a.params.wetness.toFixed(3)} of ${a.params.rainAmount.toFixed(2)}`;
    }
  };
}
