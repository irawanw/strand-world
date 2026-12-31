/* bakel0Main.ts - X5e: offline re-bake of all 3 oak atlases from the EXACT L0 geometry.
 * Minimal WebGL host for bakeOakPacks (it only needs app.renderer when bakeview/impmatch are off).
 * Publishes the data-URL files on window.__BAKE for the 3060 harness to write to disk.
 */
import * as THREE from 'three';
import type { App } from '../app/App';
import { bakeOakPacks } from '../render/veg/pack/bakePack';

const say = (s: string): void => { const el = document.getElementById('s'); if (el) el.textContent = s; };
const out: { done: boolean; error?: string; files?: Record<string, string> } = { done: false };
(window as unknown as Record<string, unknown>).__BAKE = out;

async function main(): Promise<void> {
  const canvas = document.createElement('canvas');
  canvas.width = 64; canvas.height = 64;
  document.body.appendChild(canvas);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: false });
  renderer.setPixelRatio(1);
  renderer.setSize(64, 64);
  const app = { renderer, scene: new THREE.Scene(), setPose: () => undefined } as unknown as App;
  say('baking L0 atlases…');
  const r = await bakeOakPacks(app, { depthFull: true }); // demo atlases: full-range depth (11-20)
  out.done = r.done;
  if (r.error) out.error = r.error;
  if (r.done) out.files = r.files;
  say(r.done ? `done: ${Object.keys(r.files).length} files` : `FAILED: ${r.error}`);
}
main().catch((e) => { out.done = true; out.error = String((e as Error)?.stack || e).slice(0, 800); say(`FAILED: ${out.error}`); });
