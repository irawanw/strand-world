/* cloudLabCells.ts - the download of the clouds' noise tile (begun early by main.ts, read by cloudLabSystem.ts). */
import cellsUrl from './cells.dat?url';

/** The Cloud Lab noise tile. */
export async function loadCells(): Promise<Uint8Array> {
  const response = await fetch(cellsUrl);
  if (!response.ok) throw new Error(`noise tile HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}
