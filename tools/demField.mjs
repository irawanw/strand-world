/* demField.mjs - the height field the pose scouts must measure.
 * Purpose: since the DEM the shipped ground is the real Iceland elevation window
 * (public/dem/isafjordur.bin) mixed into the procedural macro, so a scout that
 * builds a bare HeightV1 disagrees with the mesh by tens of metres inside the
 * window - it picks "dry land" that renders as fjord floor. Every scan_*.mjs and
 * scout_*.mjs therefore loads the field through world/height/createField.ts, the
 * same entry the main thread, the chunk worker and the player use.
 * Inputs: world seed, the SDEM path (defaults to the configured window).
 * Outputs: { field, dem } - `field.heightAt(x, z)` in metres, `dem` the decoded
 * header/map for anyone who needs the window bounds.
 * How to change safely: keep it a thin mirror of app/loadDem.ts (read bytes ->
 * decodeDem -> createHeightField); if loadDem grows (streaming, a second window),
 * grow this the same way or the scouts start lying again. */
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';

export async function loadField(seed = 7, demPath = 'public/dem/isafjordur.bin') {
  const s = await createServer({ server: { middlewareMode: true }, logLevel: 'silent' });
  const cf = await s.ssrLoadModule('/src/world/height/createField.ts');
  const dm = await s.ssrLoadModule('/src/world/dem/demMap.ts');
  await s.close();
  const bytes = await readFile(demPath);
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const dem = dm.decodeDem(buf);
  return { field: cf.createHeightField(seed, dem), dem };
}

/** App pose convention: yaw 0 faces -Z. */
export const forward = (yaw) => [-Math.sin(yaw), -Math.cos(yaw)];
