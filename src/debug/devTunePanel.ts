/* devTunePanel.ts - the `VIEW DISTANCE + DENSITY` folder of the debug panel
 * (one section of the split installDebug; see dev.ts for the panel's frame).
 * Purpose: view distances and tier radii are read every frame; per-layer
 * densities are baked into each cached patch/cell, so those sliders bump the
 * config resampleGen on release (one re-stream). Tier blade COUNTS are
 * geometry and stay fixed; the radii move.
 * Inputs: the lil-gui root. Outputs: one folder tree + the frame updater for
 * the distance/density telemetry row.
 * Invariants: DETAIL DISTANCE overwrites the per-item distance sliders below
 * it (they stay for fine tuning after it); the sand gate is ONE pair of
 * numbers with two readers - terrain.frag stops painting the beach live
 * (waterSurface rewrites `uSandGate` every frame) and world/scatter/grass.ts
 * zeroes the density, which needs a re-sample, hence onFinishChange.
 * How to change safely: shared rebuild budget knobs live in config/perf.ts
 * (core/frameBudget.ts is the only consumer). */
import type GUI from 'lil-gui';
import type { App } from '../app/App';
import { GRASS_V1 } from '../config/grass';
import { SCATTER_V1 } from '../config/scatter';
import { REBUILD_V1 } from '../config/perf';
import { LOD_V1 } from '../config/terrain';
import { DETAIL_RINGS, applyDetailRings } from '../config/detailRings';
import { WATER_V1 } from '../config/water';
import { syncDetailUniforms } from '../render/terrain/cutsUniform';
import { resampleGrass, resampleRocks } from './devResample';
import type { PanelUpdater } from './panelSection';

type PanelFolder = ReturnType<GUI['addFolder']>;

/** Grass tier radii + per-layer densities (re-stream on release). */
function grassFolder(tune: PanelFolder): void {
  const tg = tune.addFolder('grass');
  tg.add(GRASS_V1.grass, 'farM', 20, 300, 5).name('grass far m');
  GRASS_V1.grass.tiers.forEach((t, i) => {
    tg.add(t, 'distM', 4, 300, 1).name(`tier ${i} (${t.blades} blades) to m`);
  });
  tg.add(GRASS_V1.grass, 'fadeM', 0, 60, 1).name('fade m');
  tg.add(GRASS_V1, 'densityScale', 0, 2, 0.05).name('density (all)');
  for (const k of Object.keys(GRASS_V1.grass.densityByLayer)) {
    tg.add(GRASS_V1.grass.densityByLayer as Record<string, number>, k, 0, 2, 0.01).name(`on ${k}`).onFinishChange(resampleGrass);
  }
  /* The sand gate is ONE pair of numbers with two readers:
   * terrain.frag stops painting the beach (waterSurface rewrites `uSandGate` every
   * frame, so the paint follows the slider live) and world/scatter/grass.ts zeroes the
   * density (needs a re-sample, hence onFinishChange). */
  tg.add(WATER_V1.shore, 'sandGateFoot', 0, 1, 0.01).name('off on sand from').onFinishChange(resampleGrass);
  tg.add(WATER_V1.shore, 'sandGateTop', 0, 1, 0.01).name('off on sand to').onFinishChange(resampleGrass);
}

/** Moss tuft radii, densities and tuft shape. */
function mossFolder(tune: PanelFolder): void {
  const tm = tune.addFolder('moss tufts');
  tm.add(GRASS_V1.moss, 'farM', 10, 300, 5).name('moss far m');
  GRASS_V1.moss.tiers.forEach((t, i) => {
    tm.add(t, 'distM', 4, 300, 1).name(`tier ${i} (${t.blades} tufts) to m`);
  });
  tm.add(GRASS_V1.moss, 'fadeM', 0, 60, 1).name('fade m');
  for (const k of Object.keys(GRASS_V1.moss.densityByLayer)) {
    tm.add(GRASS_V1.moss.densityByLayer as Record<string, number>, k, 0, 1, 0.01).name(`on ${k}`).onFinishChange(resampleGrass);
  }
  tm.add(GRASS_V1.moss, 'widthMinM', 0.03, 0.6, 0.01).name('tuft w min m');
  tm.add(GRASS_V1.moss, 'widthMaxM', 0.05, 1, 0.01).name('tuft w max m');
  tm.add(GRASS_V1.moss, 'heightMaxM', 0.02, 0.4, 0.01).name('tuft h max m');
  tm.add(GRASS_V1.moss, 'grainTileM', 0.05, 3, 0.05).name('tuft texture tile m');
}

/** Rock draw distances + densities. */
function rocksFolder(tune: PanelFolder): void {
  const tr = tune.addFolder('rocks');
  tr.add(SCATTER_V1.rock, 'drawM', 60, 3000, 10).name('rock draw m');
  tr.add(SCATTER_V1.rock, 'lodM', 20, 1000, 5).name('rock simple-model from m');
  tr.add(SCATTER_V1.rock, 'fadeM', 0, 200, 5).name('rock fade m');
  tr.add(SCATTER_V1.rock, 'crumbCutoffM', 0, 1000, 5).name('small rocks to m');
  tr.add(SCATTER_V1.rock, 'maxPerCell', 0, 8, 1).name('rocks per cell').onFinishChange(resampleRocks);
  for (const k of Object.keys(SCATTER_V1.rock.densityByLayer)) {
    tr.add(SCATTER_V1.rock.densityByLayer as Record<string, number>, k, 0, 1, 0.01).name(`on ${k}`).onFinishChange(resampleRocks);
  }
  tr.add(SCATTER_V1, 'mossAmount', 0, 1, 0.01).name('moss on rocks');
}

/** The per-frame streaming budgets (config/perf.ts is the shared one). */
function streamingFolder(tune: PanelFolder): void {
  const ts = tune.addFolder('streaming speed');
  ts.add(GRASS_V1, 'patchesPerFrame', 1, 64, 1).name('grass patches/frame');
  ts.add(GRASS_V1, 'patchBudgetMs', 0.5, 16, 0.5).name('grass ms/frame');
  ts.add(SCATTER_V1.rock, 'cellsPerFrame', 1, 256, 1).name('rock cells/frame');
  ts.add(SCATTER_V1.rock, 'cellBudgetMs', 0.5, 16, 0.5).name('rock ms/frame');
  // the ONE shared rebuild budget the five ground-cover streams stop at per
  // frame (core/frameBudget.ts).
  ts.add(REBUILD_V1, 'budgetMs', 1, 16, 0.5).name('SHARED budget ms/frame');
  ts.add(REBUILD_V1, 'floorCells', 1, 12, 1).name('floor cells/frame');
  ts.add(REBUILD_V1, 'floorBudgetMs', 0, 24, 1).name('floor ms WHOLE frame');
}

/** Build the tune folder; returns the telemetry row updater. */
export function installTunePanel(gui: GUI, _app: App): PanelUpdater | undefined {
  const tune = gui.addFolder('VIEW DISTANCE + DENSITY');
  // One distance for terrain mesh + relief, grass and rocks (config/detailRings.ts):
  // full detail to R, less over R..2R, less again over 2R..3R. It overwrites the
  // per-item distance sliders below, which stay for fine tuning after it.
  tune
    .add(DETAIL_RINGS, 'ringM', 50, 500, 10)
    .name('DETAIL DISTANCE m')
    .onChange((r: number) => {
      applyDetailRings(r, syncDetailUniforms);
      tune.controllersRecursive().forEach((c) => c.updateDisplay());
    });
  tune.add(LOD_V1, 'k', 0.5, 6, 0.05).name('terrain mesh (lod k)').listen();
  grassFolder(tune);
  mossFolder(tune);
  rocksFolder(tune);
  streamingFolder(tune);
  tune.add({ resample: (): void => { resampleGrass(); resampleRocks(); } }, 'resample').name('re-stream all');
  const tuneRow = document.createElement('div');
  tuneRow.style.cssText = 'padding:4px;color:inherit;font-size:11px;white-space:pre-line';
  tuneRow.innerHTML = '<span></span>';
  tune.domElement.appendChild(tuneRow);
  const tuneReadout = tuneRow.querySelector('span');

  return (a: App): void => {
    if (!tuneReadout) return;
    const g = a.params.grass;
    const r = a.params.scatter;
    tuneReadout.textContent =
      `grass ${(g.blades / 1e6).toFixed(2)} M blades · atlas ${g.atlasUsed} · ${g.ms.toFixed(2)} ms\n` +
      `rocks ${r.instances} inst · ${r.cells} cells · ${r.ms.toFixed(2)} ms`;
    // (the shrub count is in the ground-cover row; this row is about distance)
  };
}
