/* textureReady.ts - wait until a texture built from a data: URL has its pixels.
 * Purpose: ez-tree builds its bark/leaf maps with `new TextureLoader().load(dataURL)`
 * (bushAssets.ts, treeAssets.ts): the THREE.Texture object exists at once but its
 * `image` stays NULL until the browser decodes the data URL on a later task, so a
 * bake or a draw taken on the same tick samples three's empty texture, whose alpha
 * is 0. These plants are alpha-CUTOUT at 0.5, so every pixel vanishes instead of
 * failing loudly (the V1a symptom: 91 shrubs submitted, none visible).
 * Inputs: the texture to wait for and a bound in ms.
 * Outputs: a promise that resolves when `image` exists and has decoded; rejects on
 *   the bound so the reason lands in the system's `reason` field.
 * Invariants: polling, NOT `LoadingManager.onLoad` - the manager fires for the whole
 *   queue and never fires at all when the queue is already empty, which would hang
 *   the boot. The bound is generous (a data URL of a few hundred KB) and finite.
 * How to change safely: keep the bound; nothing here is per-frame. */
import type * as THREE from 'three';

export async function waitForImage(tex: THREE.Texture, timeoutMs = 5000): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!tex.image) {
    if (performance.now() > deadline) throw new Error('ez-tree texture never loaded');
    const { promise: nap, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, 16);
    await nap;
  }
  /* ez-tree hands back either an HTMLImageElement (TextureLoader's data URL) or a
   * canvas-backed texture, depending on which of its tasks ran first, so `image`
   * is NOT always something you can `decode()`: an HTMLCanvasElement / ImageBitmap
   * already holds pixels and has no `decode` member. Calling it unguarded threw
   * "r.decode is not a function" and switched the whole shrub kind off for one pose
   * (11-01 veg_grove_far: bush.ready false, 0 instances), which is the silent-kind
   * failure this file exists to prevent. A source that already has pixels is ready;
   * only an undecoded image needs the wait. */
  const img = tex.image as { complete?: boolean; decode?: () => Promise<void> };
  if (typeof img.decode === 'function' && !img.complete) {
    await img.decode().catch(() => undefined);
  }
}
