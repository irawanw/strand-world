/* boot.ts - when the player may enter the world, and when all of it is there.
 * Purpose: the loading screen goes as soon as the ground near the player, the sky and everything drawn there is
 *   ready; what is far or comes late (System.late) arrives behind it, a few ms of work a frame.
 * Inputs: the loading screen, the build gate (render/drawWhenBuilt.ts), the tasks of boot. Outputs: enterWorld.
 * Invariants: settles like trackBoot; the loading screen is gone when it does. The gate hurries only while the screen
 *   covers the page. STILL pictures in a row without a missing object end the wait, ENTER_MS at the latest.
 * How to change safely: a system that may come late must fade in what it brings. */
import type { BuildGate } from '../render/drawWhenBuilt';
import { worldOpen } from '../render/tsl/arrivalTsl';
import { bootTasks, trackBoot, type LoadingScreen } from './loading';

const STILL = 3, ENTER_MS = 20_000;
const frame = (): Promise<void> => new Promise((r) => { requestAnimationFrame(() => r()); });

interface Part { name: string; ready?: Promise<void>; late?: boolean }

export async function enterWorld(loader: LoadingScreen, gate: BuildGate, firstFrame: Promise<void>, macro: Promise<unknown>,
  systems: readonly Part[]): Promise<void> {
  await trackBoot(loader, bootTasks(firstFrame, macro, systems.filter((s) => !s.late)));
  gate.closeList();
  const last = performance.now() + ENTER_MS;
  for (let still = 0; still < STILL && performance.now() < last; await frame()) {
    still = gate.waiting() === 0 ? still + 1 : 0;
    loader.pending([`shaders of ${gate.waiting()} objects`]);
  }
  console.info(`[boot] world entered at ${(performance.now() / 1000).toFixed(1)} s`);
  await loader.complete();
  loader.finish();
  gate.hurry = false;
  worldOpen();
}
/** Everything is there, late parts too. */
export const allReady = (systems: readonly Part[]): Promise<unknown> => Promise.all(systems.map((s) => s.ready));
