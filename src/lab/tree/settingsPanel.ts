/* settingsPanel.ts - OAK3-N12/N14: one lil-gui panel built FROM the live profile and row objects.
 * Purpose: every value that exists today is editable; the N14 live sliders (density, leaf width,
 *  day/season) call their onChange hooks directly - no reload, no rebuild. Growth sliders ask
 *  the host to rebuild in place (species/seed) without a page reload.
 * Inputs: the current profile, the row-derived choices (views, sizes, seasons) and callbacks.
 * Outputs: a collapsible panel; URL is kept in sync with history.replaceState on every change.
 * Invariants: live controls touch uniforms only; the URL always reflects the current values.
 * How to change safely: add a field to the profile/row, not here. */
import * as THREE from 'three';
import GUI from 'lil-gui';
import type { TreeProfile } from '../../config/trees/profile';
import { OAK_MAX_DENSITY, OAK_SIZES, SEASON_DOY } from '../../config/trees/profile';
import { createScaleFigure } from './scaleFigure';
import type { ScaleFigure } from './scaleFigure';

/** Mount the scale figure and the panel together, so main.ts stays under the file-size cap. */
export function mountLabUi(opts: {
  scene: THREE.Scene; topM: number; overlay: HTMLElement; profile: TreeProfile;
  hooks: PanelHooks; human: boolean;
}): ScaleFigure {
  const figure = createScaleFigure(opts.scene, opts.topM, opts.overlay);
  figure.setVisible(opts.human);
  createSettingsPanel(opts.profile, opts.hooks);
  return figure;
}

export interface PanelHooks {
  season(doy: number): void;
  density(d: number): void;
  width(ratio: number): void;
  size(heightM: number): void;
  view(name: string): void;
  human(on: boolean): void;
  lod(level: string): void;
  /** OAK3-LOD L7a item F: force the continuous volume level (0..1 of floorLevel); null = distance. */
  lambda(frac: number | null): void;
  rebuild(key: string, value: string | number | boolean): void;
  views: readonly string[];
}

/** The baked template is 0.66 wide; the live uniform morphs relative to that. */
const WIDTH_RATIO = { skinny: 0.5, normal: 0.66, fat: 0.8 } as const;
const widthName = (r: number): keyof typeof WIDTH_RATIO =>
  r < 0.58 ? 'skinny' : r > 0.73 ? 'fat' : 'normal';

export function createSettingsPanel(profile: TreeProfile, hooks: PanelHooks): GUI {
  const gui = new GUI({ title: 'tree settings' });
  gui.domElement.style.position = 'fixed';
  gui.domElement.style.top = '8px';
  gui.domElement.style.right = '8px';
  const q = new URLSearchParams(location.search);
  const note = document.createElement('div');
  note.style.cssText = 'position:fixed;right:12px;bottom:12px;color:#fff;font:12px system-ui;text-shadow:0 1px 2px #000';
  document.body.appendChild(note);

  const writeURL = (key: string, value: string | number | boolean): void => {
    q.set(key, String(value));
    history.replaceState(null, '', `${location.pathname}?${q.toString()}`);
  };
  const rebuild = (key: string, value: string | number | boolean): void => {
    writeURL(key, value);
    note.textContent = 'building…';
    hooks.rebuild(key, value);
    // The host clears the note when its (in-place) build completes; fall back for old hosts.
    window.setTimeout(() => { note.textContent = ''; }, 1200);
  };

  const sizeName = (Object.keys(OAK_SIZES) as Array<keyof typeof OAK_SIZES>)
    .find((k) => OAK_SIZES[k] === profile.heightM) ?? 'medium';
  const seasonName = (Object.keys(SEASON_DOY) as Array<keyof typeof SEASON_DOY>)
    .find((k) => SEASON_DOY[k] === Math.round(profile.doy)) ?? 'summer';
  const presets = {
    size: sizeName,
    season: seasonName,
    view: q.get('view') ?? 'full',
    human: q.get('human') !== '0',
    lod: q.get('lod') ?? 'auto',
    lambdaFrac: q.has('voll') ? Number(q.get('voll')) : 0,
    density: profile.leafDensity,
    leafWidth: WIDTH_RATIO[profile.leafVariant],
  };
  gui.add(presets, 'size', Object.keys(OAK_SIZES)).name('size preset (live)')
    .onChange((v: string) => { writeURL('size', v); hooks.size(OAK_SIZES[v as keyof typeof OAK_SIZES]!); });
  gui.add(presets, 'season', Object.keys(SEASON_DOY)).name('season preset')
    .onChange((v: string) => { const doy = SEASON_DOY[v as keyof typeof SEASON_DOY]!; writeURL('doy', doy); hooks.season(doy); });
  gui.add(presets, 'view', hooks.views).name('view').onChange((v: string) => { writeURL('view', v); hooks.view(v); });
  gui.add(presets, 'human').name('scale human').onChange((v: boolean) => { writeURL('human', v ? '1' : '0'); hooks.human(v); });
  gui.add(presets, 'lod', ['auto', '0', '1', '2', '3']).name('LOD level')
    .onChange((v: string) => { writeURL('lod', v); hooks.lod(v); });
  /* L7a item F: the continuous volume level. 0 = every leaf, 1 = the coarsest floor level;
   * it overrides the LOD dropdown and the distance rule, so the user can drag it and watch. */
  gui.add(presets, 'lambdaFrac', 0, 1, 0.01).name('lambda (0..floor)')
    .onChange((v: number) => { writeURL('voll', v); hooks.lambda(v); });
  /* OAK3-N14: these two are LIVE - one build, uniform updates while dragging. */
  gui.add(presets, 'density', 0.3, OAK_MAX_DENSITY, 0.05).name('density (live)')
    .onChange((v: number) => { writeURL('density', v); hooks.density(v); });
  gui.add(presets, 'leafWidth', 0.45, 0.85, 0.01).name('leaf width (live)')
    .onChange((v: number) => { writeURL('leaf', widthName(v)); hooks.width(v / WIDTH_RATIO.normal); });

  addProfileFolder(gui, profile, writeURL, rebuild, hooks);
  return gui;
}

/** The raw profile fields: season/density/variant/height are live; seed/age/kind rebuild. */
function addProfileFolder(gui: GUI, profile: TreeProfile,
  writeURL: (k: string, v: string | number | boolean) => void,
  rebuild: (k: string, v: string | number | boolean) => void, hooks: PanelHooks): void {
  const generic = gui.addFolder('profile values');
  for (const [key, value] of Object.entries(profile)) {
    if (key === 'doy') {
      generic.add(profile, 'doy', 0, 365, 1).name('day of year')
        .onChange((v: number) => { writeURL('doy', Math.round(v)); hooks.season(v); });
    } else if (key === 'heightM') {
      generic.add(profile, 'heightM', 4, 30, 0.5).name('heightM (live)')
        .onChange((v: number) => { writeURL('heightM', v); hooks.size(v); });
    } else if (key === 'leafDensity') {
      generic.add(profile, 'leafDensity', 0.3, OAK_MAX_DENSITY, 0.05).name('leafDensity')
        .onChange((v: number) => { writeURL('density', v); hooks.density(v); });
    } else if (key === 'ageYears') {
      generic.add(profile, 'ageYears', 1, 120, 1).name('ageYears')
        .onChange((v: number) => rebuild('age', v));
    } else if (key === 'seed') {
      generic.add(profile, 'seed', 1, 9999, 1).name('seed')
        .onChange((v: number) => rebuild('seed', v));
    } else if (typeof value === 'string' && key === 'leafVariant') {
      generic.add(profile, 'leafVariant', Object.keys(WIDTH_RATIO)).name('leafVariant')
        .onChange((v: keyof typeof WIDTH_RATIO) => { writeURL('leaf', v); hooks.width(WIDTH_RATIO[v] / WIDTH_RATIO.normal); });
    } else if (typeof value === 'string') {
      generic.add(profile, key as 'kind', [value]).name(key)
        .onChange((v: string) => rebuild(key, v));
    }
  }
  generic.close();
}
