/* devScatterPanel.ts - the `ground cover` folder of the debug panel, with its
 * `shrubs` and `trees` subfolders (one section of the split installDebug; see
 * dev.ts for the panel's frame). Palms are their own section (devPalmPanel.ts).
 * Purpose: the ground-cover rules live in config/scatter.ts; every slider here
 * is re-read at the next rebuild (<= 2 m of walking), so a shot can be tuned
 * live. `cellM` is the hash grid: the scatter system notices the change and
 * drops its cell cache, so the groups re-roll instead of mixing grids.
 * Inputs: the lil-gui root. Outputs: one closed folder tree + the frame
 * updater for the live "what the last rebuild drew" row.
 * Invariants: rows marked (reload) are read ONCE at boot (libraries, atlases,
 * baked vertex attributes) - the row says so because dragging them does
 * nothing until the next boot.
 * How to change safely: habitat knobs (what lands where) need a re-stream,
 * hence onFinishChange(resampleRocks); distance/LOD knobs are read every frame
 * and stay live. */
import type GUI from 'lil-gui';
import type { App } from '../app/App';
import { SCATTER_V1 } from '../config/scatter';
import { TREE_SPECIES } from '../config/scatterKinds';
import { resampleRocks } from './devResample';
import type { PanelUpdater } from './panelSection';

type PanelFolder = ReturnType<GUI['addFolder']>;

/** Rocks: hash grid, per-cell rules, LOD/draw distances and the cluster mask. */
function rocksFolder(scatter: PanelFolder): void {
  scatter.add(SCATTER_V1, 'enabled').name('on');
  // Read once at boot: the shrub library and its buckets are built there, so
  // flipping this needs a reload.
  scatter.add(SCATTER_V1, 'bushEnabled').name('shrubs (reload)');
  scatter.add(SCATTER_V1.rock, 'cellM', 4, 24, 0.5).name('cell m');
  scatter.add(SCATTER_V1.rock, 'maxPerCell', 0, 8, 1).name('per cell');
  scatter.add(SCATTER_V1.rock, 'drawM', 60, 800, 10).name('draw m');
  scatter.add(SCATTER_V1.rock, 'lodM', 20, 400, 5).name('lod switch m');
  scatter.add(SCATTER_V1.rock, 'fadeM', 0, 120, 5).name('fade m');
  scatter.add(SCATTER_V1.rock, 'sinkFrac', 0, 0.6, 0.01).name('sink frac');
  scatter.add(SCATTER_V1.rock, 'scaleMin', 0.05, 1, 0.01).name('scale min');
  scatter.add(SCATTER_V1.rock, 'scaleMax', 0.5, 6, 0.05).name('scale max');
  scatter.add(SCATTER_V1.rock, 'minAcrossM', 0, 1.5, 0.05).name('min across m');
  scatter.add(SCATTER_V1.rock, 'crumbCutoffM', 0, 200, 5).name('crumb cutoff m');
  scatter.add(SCATTER_V1.rock, 'crumbAcrossM', 0, 3, 0.05).name('crumb across m');
  scatter.add(SCATTER_V1.rock, 'tiltMaxDeg', 0, 25, 0.5).name('lean deg');
  scatter.add(SCATTER_V1.rock, 'slopeMinDeg', 0, 30, 0.5).name('slope min deg');
  scatter.add(SCATTER_V1.rock, 'slopeRampDeg', 0, 45, 0.5).name('slope ramp deg');
  scatter.add(SCATTER_V1.rock, 'slopeMaxDeg', 20, 80, 1).name('slope max deg');
  scatter.add(SCATTER_V1.rock, 'clusterWavelengthM', 8, 120, 2).name('group m');
  scatter.add(SCATTER_V1.rock, 'clusterGain', 0, 3, 0.05).name('group gain');
  scatter.add(SCATTER_V1.rock, 'cellBudgetMs', 0.5, 16, 0.5).name('cell ms/frame');
  scatter.add(SCATTER_V1.rock, 'cellsPerFrame', 1, 64, 1).name('cells/frame floor');
  scatter.add(SCATTER_V1, 'mossAmount', 0, 1, 0.01).name('moss');
  scatter.add(SCATTER_V1, 'mossUpLo', 0, 1, 0.01).name('moss up lo');
  scatter.add(SCATTER_V1, 'mossUpHi', 0, 1, 0.01).name('moss up hi');
  scatter.add(SCATTER_V1, 'greyMix', 0, 1, 0.01).name('rock grey mix');
  scatter.add(SCATTER_V1, 'greyGain', 0.3, 1.2, 0.01).name('rock grey gain');
  scatter.add(SCATTER_V1, 'testPatchM', 10, 200, 5).name('test patch m');
  scatter.add(SCATTER_V1, 'settleM', 10, 200, 5).name('settle m');
  // Seeded into U.uRevealS at boot (shared/uniforms.ts); scrubbing it needs a
  // reload, like the other boot-baked look knobs.
  scatter.add(SCATTER_V1, 'revealS', 0, 2, 0.05).name('reveal s (reload)');
}

/** Shrubs: same hash grid as the rocks, its own rules and its own LOD pair:
 * mesh to `lod m`, then the baked 2-quad card to `draw m`, crossfading over
 * `fade m` on both sides so the switch never shows a seam. */
function bushFolder(scatter: PanelFolder): void {
  const bush = scatter.addFolder('shrubs');
  bush.add(SCATTER_V1.bush, 'cellM', 4, 24, 0.5).name('cell m');
  bush.add(SCATTER_V1.bush, 'maxPerCell', 0, 8, 1).name('per cell').onFinishChange(() => resampleRocks());
  bush.add(SCATTER_V1.bush, 'drawM', 60, 1200, 10).name('draw m');
  bush.add(SCATTER_V1.bush, 'lodM', 20, 600, 5).name('mesh->card m');
  bush.add(SCATTER_V1.bush, 'lodCrossfadeM', 0, 100, 5).name('lod dissolve m');
  bush.add(SCATTER_V1.bush, 'fadeM', 0, 200, 5).name('draw dissolve m');
  bush.add(SCATTER_V1.bush, 'sinkFrac', 0, 0.4, 0.01).name('sink frac');
  bush.add(SCATTER_V1.bush, 'scaleMin', 0.1, 2, 0.05).name('scale min');
  bush.add(SCATTER_V1.bush, 'scaleMax', 0.5, 4, 0.05).name('scale max');
  bush.add(SCATTER_V1.bush, 'minAcrossM', 0, 2, 0.05).name('min across m');
  bush.add(SCATTER_V1.bush, 'crumbCutoffM', 0, 200, 5).name('crumb cutoff m');
  bush.add(SCATTER_V1.bush, 'vegMinWeight', 0, 1, 0.01).name('veg min').onFinishChange(() => resampleRocks());
  bush.add(SCATTER_V1.bush, 'moistureLo', 0, 1, 0.01).name('moist lo').onFinishChange(() => resampleRocks());
  bush.add(SCATTER_V1.bush, 'moistureHi', 0, 1, 0.01).name('moist hi').onFinishChange(() => resampleRocks());
  bush.add(SCATTER_V1.bush, 'clusterWavelengthM', 8, 120, 2).name('group m');
  bush.add(SCATTER_V1.bush, 'clusterLo', 0, 1, 0.01).name('group lo');
  bush.add(SCATTER_V1.bush, 'clusterHi', 0, 1, 0.01).name('group hi');
  for (const k of Object.keys(SCATTER_V1.bush.densityByLayer)) {
    bush
      .add(SCATTER_V1.bush.densityByLayer as Record<string, number>, k, 0, 2, 0.01)
      .name(`on ${k}`)
      .onFinishChange(() => resampleRocks());
  }
  bush.add(SCATTER_V1, 'bushSwayMps', 0, 0.03, 0.001).name('sway m per m/s');
  bush.add(SCATTER_V1, 'bushSwayRate', 0, 6, 0.1).name('sway rate 1/s');
  bush.add(SCATTER_V1, 'bushDryMix', 0, 1, 0.01).name('straw mix');
}

/** Trees: three species in groves, the generated mesh to `lod m` and the
 * baked 8-view billboard to `draw m`. Every rule slider resamples, because the
 * species a cell gets is decided when the cell is generated. */
function treeFolder(scatter: PanelFolder): void {
  const tree = scatter.addFolder('trees');
  // Read once at boot: the species library and its atlas are built there.
  tree.add(SCATTER_V1, 'treeEnabled').name('trees (reload)');
  tree.add(SCATTER_V1.tree, 'cellM', 8, 40, 1).name('cell m').onFinishChange(() => resampleRocks());
  tree.add(SCATTER_V1.tree, 'maxPerCell', 0, 4, 1).name('per cell').onFinishChange(() => resampleRocks());
  tree.add(SCATTER_V1.tree, 'drawM', 200, 3000, 25).name('billboard draw m');
  tree.add(SCATTER_V1.tree, 'lodM', 20, 400, 5).name('mesh->billboard m');
  tree.add(SCATTER_V1.tree, 'fadeM', 0, 400, 5).name('crossfade m');
  tree.add(SCATTER_V1.tree, 'sinkFrac', 0, 0.2, 0.005).name('sink frac');
  tree.add(SCATTER_V1.tree, 'scaleMin', 0.3, 1.5, 0.05).name('scale min');
  tree.add(SCATTER_V1.tree, 'scaleMax', 1, 3, 0.05).name('scale max');
  tree.add(SCATTER_V1.tree, 'crumbCutoffM', 0, 400, 10).name('crumb cutoff m');
  tree.add(SCATTER_V1.tree, 'vegMinWeight', 0, 1, 0.01).name('veg min').onFinishChange(() => resampleRocks());
  tree.add(SCATTER_V1.tree, 'moistureLo', 0, 1, 0.01).name('moist lo').onFinishChange(() => resampleRocks());
  tree.add(SCATTER_V1.tree, 'moistureHi', 0, 1, 0.01).name('moist hi').onFinishChange(() => resampleRocks());
  tree.add(SCATTER_V1.tree, 'clusterWavelengthM', 60, 600, 10).name('grove m');
  tree.add(SCATTER_V1.tree, 'clusterLo', 0, 1, 0.01).name('grove lo');
  tree.add(SCATTER_V1.tree, 'clusterHi', 0, 1, 0.01).name('grove hi');
  for (const k of Object.keys(SCATTER_V1.tree.densityByLayer)) {
    tree
      .add(SCATTER_V1.tree.densityByLayer as Record<string, number>, k, 0, 2, 0.01)
      .name(`on ${k}`)
      .onFinishChange(() => resampleRocks());
  }
  tree.add(SCATTER_V1, 'treelineM', 0, 900, 10).name('treeline m').onFinishChange(() => resampleRocks());
  for (const sp of TREE_SPECIES) {
    const t = SCATTER_V1.treeSpecies[sp];
    tree.add(t, 'altOffsetM', -400, 300, 10).name(`${sp} alt off m`).onFinishChange(() => resampleRocks());
    tree.add(t, 'moistureLo', 0, 1, 0.01).name(`${sp} moist lo`).onFinishChange(() => resampleRocks());
    tree.add(t, 'moistureHi', 0, 1, 0.01).name(`${sp} moist hi`).onFinishChange(() => resampleRocks());
    tree.add(t, 'curvatureMax', -0.5, 1, 0.05).name(`${sp} crest max`).onFinishChange(() => resampleRocks());
    tree.add(t, 'weight', 0, 2, 0.05).name(`${sp} share`).onFinishChange(() => resampleRocks());
  }
  tree.add(SCATTER_V1, 'treeBendMps', 0, 0.01, 0.0002).name('bend m per m/s');
  tree.add(SCATTER_V1, 'treeSwayRate', 0, 2, 0.05).name('sway rate 1/s');
  tree.add(SCATTER_V1, 'treeFlutter', 0, 0.06, 0.002).name('leaf flutter');
  tree.add(SCATTER_V1, 'treeDryMix', 0, 1, 0.01).name('straw mix');
  /* The mark reads these through syncTreeLook every frame, so these five are live.
   * `leaf gain` is NOT: the sprite is brightened once at boot (treeAssets.ts), so
   * the slider is there to compare values across a reload, not to scrub. */
  tree.add(SCATTER_V1, 'treeShadowRadius', 0, 1, 0.02).name('shadow radius xH');
  tree.add(SCATTER_V1, 'treeShadowSun', 0, 0.6, 0.02).name('shadow sun xH');
  tree.add(SCATTER_V1, 'treeShadowStrength', 0, 1, 0.05).name('shadow strength');
  tree.add(SCATTER_V1, 'treeShadowLiftM', 0, 1.2, 0.05).name('shadow lift m');
  tree.add(SCATTER_V1, 'treeShadowNearM', 0, 40, 1).name('shadow near fade m');
  for (const sp of TREE_SPECIES) {
    tree
      .add(SCATTER_V1.treeSpecies[sp], 'leafGain', 1, 2, 0.05)
      .name(`${sp} leaf gain (reload)`);
  }
  /* Also baked once at boot into the geometry's aBark (treeAssets.ts), so the
   * impostor bake and the mesh cannot drift apart - reload to compare. */
  tree
    .add(SCATTER_V1, 'treeBarkGain', 0.5, 3, 0.05)
    .name('bark gain (reload)');
}

/** Build `ground cover` (rocks + shrubs + trees); returns the telemetry row updater. */
export function installScatterPanel(gui: GUI, _app: App): PanelUpdater | undefined {
  const scatter = gui.addFolder('ground cover');
  rocksFolder(scatter);
  bushFolder(scatter);
  treeFolder(scatter);

  // Live row: what the last rebuild actually drew. `not ready` carries the
  // reason (a missing rock bake traces straight to the command to re-run).
  const scatterRow = document.createElement('div');
  scatterRow.style.cssText = 'padding:4px;color:inherit;font-size:11px;white-space:pre-line';
  scatterRow.innerHTML = '<span></span>';
  scatter.domElement.appendChild(scatterRow);
  const scatterReadout = scatterRow.querySelector('span');
  scatter.close();

  return (a: App): void => {
    if (!scatterReadout) return;
    const s = a.params.scatter;
    const b = a.params.bush;
    const t = a.params.tree;
    const p = a.params.palm;
    scatterReadout.textContent = s.ready
      ? `${s.instances} inst · ${s.draws} draws · ${s.cells} cells · ${s.ms.toFixed(2)} ms · ` +
        `${s.nearDone ? 'settled' : 'streaming'}\n` +
        `shrubs ${b.instances} inst · ${b.draws} draws` +
        (b.ready ? '' : ` (${b.reason || 'loading'})`) +
        `\ntrees ${t.instances} inst · ${t.draws} draws · ${t.variants} species-shapes` +
        (t.ready ? '' : ` (${t.reason || 'loading'})`) +
        `\npalms ${p.instances} inst · ${p.draws} draws` +
        (p.ready ? '' : ` (${p.reason || 'loading'})`)
      : `not ready: ${s.reason}`;
  };
}
