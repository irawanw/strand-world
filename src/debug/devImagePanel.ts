/* devImagePanel.ts - the `image` folder of the debug panel (one section of the
 * split installDebug; see dev.ts for the panel's frame).
 * Purpose: turn the frame-softness knobs of config/perfLook.ts by hand and see
 * the result at once, from the place being judged.
 * Inputs: the lil-gui root and the App. Outputs: one open folder + the frame
 * updater for its readout row. A knob moved here changes only this page: the
 * shipped values stay in PERF_LOOK_V1.
 * Invariants: every knob has a URL arm, so `copy link` reproduces what is on
 * screen. Antialias alone cannot change live: a browser fixes MSAA when the
 * canvas context is created, so that row reloads at the same spot with every
 * other knob kept. The readout shows what the context really has.
 * How to change safely: a new knob needs the perfLook field, its URL arm
 * (core/configArms.ts) and one row in KNOB_PARAMS below. */
import { pageSearch } from '../core/pageSearch';
import type GUI from 'lil-gui';
import type * as THREE from 'three';
import type { App } from '../app/App';
import { perfLook, PERF_LOOK_V1, type PerfLook } from '../config/perfLook';
import { syncBladeLook } from '../render/grass/grassKindUniforms';
import { syncGroundDetail } from '../render/materials/groundUniformGroups';
import { basePixelRatio } from '../render/backend';
import { writeClipboard } from './hudClipboard';
import type { PanelUpdater } from './panelSection';

/** perfLook field -> URL arm, for the numeric knobs carried in the link. */
const KNOB_PARAMS = [
  ['bladeMaxWidthM', 'gMaxW'],
  ['bladeMaxRatio', 'gMaxR'],
  ['groundDetailM', 'gDetailM'],
  ['bladeMinPxScale', 'gMinPx'],
  ['bladeRoundScale', 'gRound'],
  ['bladeFoldScale', 'gFold'],
  ['hFovMaxDeg', 'hfov']
] as const satisfies readonly (readonly [keyof PerfLook, string])[];

/** This page's URL with the current knobs and the current spot and hour. */
function linkFor(app: App, look: PerfLook): string {
  const q = new URLSearchParams(pageSearch());
  q.delete('perf'); // the explicit values below say everything it would
  q.delete('pose');
  q.set('debug', '1');
  q.set('res', String(Math.round(look.resScale * 100)));
  q.set('aa', look.antialias ? '1' : '0');
  for (const [field, param] of KNOB_PARAMS) q.set(param, String(look[field]));
  const i = window.__STRAND.info();
  const n = (k: string): number => Number(i[k] ?? 0);
  q.set('cam', [n('camX').toFixed(1), n('camZ').toFixed(1), n('camY').toFixed(1),
    n('camYawRad').toFixed(4), n('camPitchRad').toFixed(4),
    (app.params.timeOfDay * 24).toFixed(2)].join(','));
  // commas are legal in a query and keep the link readable when pasted
  return `${location.origin}${location.pathname}?${q.toString().replace(/%2C/g, ',')}`;
}

/** Build `image`; returns the readout updater. */
export function installImagePanel(gui: GUI, app: App): PanelUpdater | undefined {
  const look = perfLook as { -readonly [K in keyof PerfLook]: PerfLook[K] };
  const view = { resPct: Math.round(look.resScale * 100) };
  const setRes = (): void => {
    look.resScale = view.resPct / 100;
    app.renderer.setPixelRatio(basePixelRatio(app.config) * look.resScale);
  };
  const setBlade = (): void => {
    syncBladeLook();
  };
  const setGround = (): void => {
    syncGroundDetail();
  };

  const f = gui.addFolder('image');
  const rows = [
    f.add(view, 'resPct', 50, 100, 5).name('resolution %').onChange(setRes),
    f.add(look, 'bladeMaxWidthM', 0, 0.05, 0.001).name('blade max w m (0 off)').onChange(setBlade),
    f.add(look, 'bladeMaxRatio', 0, 40, 1).name('blade max 1:N (0 off)').onChange(setBlade),
    f.add(look, 'bladeMinPxScale', 0.25, 2, 0.05).name('blade min px x').onChange(setBlade),
    f.add(look, 'bladeRoundScale', 0, 1.5, 0.05).name('blade round light x').onChange(setBlade),
    f.add(look, 'bladeFoldScale', 0, 1.5, 0.05).name('blade round colour x').onChange(setBlade),
    f.add(look, 'groundDetailM', 0, 100, 5).name('ground detail m (0 off)').onChange(setGround),
    f.add(look, 'hFovMaxDeg', 0, 130, 1).name('max side view deg (0 off)').onChange(() => {
      app.fitCamera();
    })
  ];
  f.add({
    get antialias(): boolean {
      return look.antialias;
    },
    set antialias(on: boolean) {
      location.assign(linkFor(app, { ...look, antialias: on }));
    }
  }, 'antialias').name('antialias (reloads)');
  f.add({
    shipped: (): void => {
      view.resPct = Math.round(PERF_LOOK_V1.resScale * 100);
      for (const [field] of KNOB_PARAMS) look[field] = PERF_LOOK_V1[field];
      setRes();
      setBlade();
      setGround();
      app.fitCamera();
      for (const r of rows) r.updateDisplay();
      if (look.antialias !== PERF_LOOK_V1.antialias) {
        location.assign(linkFor(app, { ...look, antialias: PERF_LOOK_V1.antialias }));
      }
    }
  }, 'shipped').name('back to shipped');
  const copyRow = f.add({
    copy: (): void => {
      const link = linkFor(app, look);
      console.info(`[image] ${link}`); // second delivery, as in hudClipboard.ts
      void writeClipboard(link).then((ok) => copyRow.name(ok ? 'copied' : 'see console'));
    }
  }, 'copy').name('copy link');

  const row = document.createElement('div');
  row.style.cssText = 'padding:4px;font-size:11px';
  f.domElement.appendChild(row);
  const gl = app.backend === 'webgl' ? (app.renderer as THREE.WebGLRenderer).getContext() : null;
  const msaa = gl?.getContextAttributes()?.antialias === true ? 'MSAA on' : 'MSAA off';
  let last = '';
  return () => {
    const c = app.renderer.domElement;
    const text = `${c.width}x${c.height} ${msaa}`;
    if (text !== last) row.textContent = last = text;
  };
}
