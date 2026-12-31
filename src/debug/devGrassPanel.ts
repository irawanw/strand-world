/* devGrassPanel.ts - the `grass` folder of the debug panel (one section of the
 * split installDebug; see dev.ts for the panel's frame).
 * Purpose: grass and moss tufts. The sliders write config/grass.ts, which the
 * grass system reads every frame, so the field retunes live. `patchM` is both
 * the patch key and the atlas block's world size, so the system drops every
 * cached patch when it moves (one re-sample, then it streams again).
 * Inputs: the lil-gui root. Outputs: one closed folder + the frame updater for
 * the live blade/draw/streaming row.
 * Invariants: per-kind rows (clump, form) are read at material build - a
 * change needs a reload; the row comments say which.
 * How to change safely: distance/density rows here are live; anything baked
 * into geometry or the atlas must be marked (reload) or moved to config-only. */
import type GUI from 'lil-gui';
import type { App } from '../app/App';
import { GRASS_V1 } from '../config/grass';
import type { PanelUpdater } from './panelSection';

/** Build `grass`; returns the telemetry row updater. */
export function installGrassPanel(gui: GUI, _app: App): PanelUpdater | undefined {
  const grass = gui.addFolder('grass');
  grass.add(GRASS_V1, 'enabled').name('on');
  grass.add(GRASS_V1, 'densityScale', 0, 2, 0.05).name('density');
  grass.add(GRASS_V1, 'patchM', 4, 16, 0.5).name('patch m');
  grass.add(GRASS_V1.grass, 'farM', 20, 120, 2).name('grass far m');
  grass.add(GRASS_V1.grass, 'heightMinM', 0.05, 0.5, 0.01).name('blade min m');
  grass.add(GRASS_V1.grass, 'heightMaxM', 0.2, 1.2, 0.01).name('blade max m');
  grass.add(GRASS_V1.grass, 'widthMinM', 0.005, 0.05, 0.001).name('blade w min m');
  grass.add(GRASS_V1.grass, 'widthMaxM', 0.01, 0.12, 0.001).name('blade w max m');
  grass.add(GRASS_V1.grass, 'slopeMaxDeg', 10, 80, 1).name('slope max deg');
  grass.add(GRASS_V1.grass, 'dryMix', 0, 1, 0.01).name('dry mix');
  grass.add(GRASS_V1.grass, 'groundPull', 0, 0.6, 0.01).name('ground pull');
  grass.add(GRASS_V1, 'tuftBladeR', 0, 0.12, 0.005).name('tuft r m');
  grass.add(GRASS_V1.grass, 'groundNormalMix', 0, 1, 0.01).name('ground normal');
  grass.add(GRASS_V1.grass, 'minPxWidth', 0, 3, 0.1).name('min px width');
  grass.add(GRASS_V1.grass, 'qualityAtDensity', 0.05, 1, 0.01).name('full at dens');
  grass.add(GRASS_V1.grass, 'qualityFloor', 0.05, 1, 0.01).name('quality floor');
  grass.add(GRASS_V1.grass, 'sparseHeightGain', 0, 3, 0.05).name('sparse height');
  /* clumps: placement knobs - read at material build, reload
   * after a change, like every other per-kind row here. */
  grass.add(GRASS_V1.grass, 'clumpCellM', 0.4, 2.5, 0.05).name('clump cell m');
  grass.add(GRASS_V1.grass, 'clumpPull', 0, 1, 0.05).name('clump pull');
  grass.add(GRASS_V1.grass, 'clumpEmpty', 0, 0.6, 0.02).name('empty cells');
  grass.add(GRASS_V1.grass, 'tussockShare', 0, 1, 0.05).name('tussock share');
  grass.add(GRASS_V1.grass, 'clumpLeanRad', 0, 0.5, 0.01).name('clump lean');
  grass.add(GRASS_V1.grass, 'clumpHue', 0, 1, 0.05).name('clump hue');
  grass.add(GRASS_V1.grass, 'fieldScaleM', 6, 40, 1).name('field m');
  /* Like every other per-kind row here these are
   * read when the material is built, so a change needs a reload; the tuple knobs
   * (clumpRange, leafRootFrac, leafLeanDeg, leafLength, tipFade) stay config-only. */
  grass.add(GRASS_V1.grass, 'heightCeilM', 0.3, 1.6, 0.05).name('height ceil m');
  grass.add(GRASS_V1.grass, 'tallStemShare', 0, 0.5, 0.01).name('tall stem frac');
  grass.add(GRASS_V1.grass, 'tallStemGain', 1, 3, 0.1).name('tall stem x');
  grass.add(GRASS_V1.grass, 'seedStemShare', 0, 1, 0.05).name('seed stem frac');
  grass.add(GRASS_V1.grass, 'seedTipFrom', 0, 1.2, 0.05).name('seed straw from');
  grass.add(GRASS_V1.grass, 'widthTallFromM', 0.2, 1.2, 0.05).name('narrow from m');
  grass.add(GRASS_V1.grass, 'widthTallScale', 0.3, 1, 0.05).name('tall width x');
  grass.add(GRASS_V1.grass, 'leafWidth', 0.6, 1.5, 0.05).name('leaf width x');
  grass.add(GRASS_V1.grass, 'leafDroop', 0, 1, 0.05).name('leaf droop');
  grass.add(GRASS_V1.grass, 'dryFieldMax', 0, 1, 0.05).name('straw from field max');
  grass.add(GRASS_V1.moss, 'farM', 10, 80, 2).name('moss far m');
  grass.add(GRASS_V1.moss, 'heightMaxM', 0.03, 0.4, 0.01).name('tuft max m');
  grass.add(GRASS_V1.moss, 'groundNormalMix', 0, 1, 0.01).name('tuft normal mix');
  grass.add(GRASS_V1.moss, 'grainTileM', 0.2, 3, 0.05).name('tuft grain m');
  grass.add(GRASS_V1, 'testPatchM', 10, 200, 5).name('test patch m');
  grass.add(GRASS_V1, 'settleM', 8, 120, 2).name('settle m');
  const grassRow = document.createElement('div');
  grassRow.style.cssText = 'padding:4px;color:inherit;font-size:11px;white-space:pre-line';
  grassRow.innerHTML = '<span></span>';
  grass.domElement.appendChild(grassRow);
  const grassReadout = grassRow.querySelector('span');
  grass.close();

  return (a: App): void => {
    if (!grassReadout) return;
    const g = a.params.grass;
    grassReadout.textContent =
      `${g.blades} blades · ${g.draws} draws · ${g.drawn}/${g.patches} patches · ` +
      `atlas ${g.atlasUsed} · ↑${g.atlasUploadKB.toFixed(0)} KiB · ${g.ms.toFixed(2)} ms · ` +
      `${g.done ? 'field complete' : g.nearDone ? 'near settled' : 'streaming'}\n` +
      `churn build ${g.buildsPerS.toFixed(0)}/s · ev ${g.evictionsPerS.toFixed(0)}/s · ` +
      `resample ${g.resamplesPerS.toFixed(1)}/s · rebuild ${g.rebuildsPerS.toFixed(0)}/s · ` +
      `frontier ${g.frontier} · stop ${g.stop}\n` +
      `under foot: d ${g.cover.density.toFixed(2)} · ${g.cover.bladesPerM2.toFixed(0)}/m² · ` +
      `h ${g.cover.meanHeightM.toFixed(2)} m · cover ${g.cover.coverIndex.toFixed(2)}`;
  };
}
