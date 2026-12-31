/* capture.mjs — save one plate from a harness page.
 * Purpose: WebGPU plates come from the app readback (a headless WebGPU canvas is not
 * composited under the documented flag set), WebGL plates from page.screenshot. Both
 * the flight phase and the still-pose phase need that choice, so it lives once.
 * Inputs: a Puppeteer page, the landed `backend` row ({ actual }), and a file path.
 * Outputs: the PNG is written; nothing is returned.
 * Invariants: the readback decodes the app's data URL; a WebGL plate is unchanged
 * compositor output.
 * How to change safely: a new backend capture path belongs here, not in a caller. */
import fs from 'node:fs';

export async function savePng(page, backend, file) {
  if (backend.actual === 'webgpu') {
    const dataUrl = await page.evaluate('window.__STRAND.captureFrame()');
    fs.writeFileSync(file, Buffer.from(String(dataUrl).split(',')[1], 'base64'));
  } else {
    await page.screenshot({ path: file });
  }
}
