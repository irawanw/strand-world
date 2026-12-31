/* forbDump.ts - harness-only readout of the flower BAKE (docs/G12_FLOWERS.md):
 * "does the field actually plant this species HERE" is a question about the bake,
 * not the GPU buffer, and answering it from the picked cells avoids a buffer
 * read-back. Inputs: the picked cells, a packed species id, a limit. Outputs:
 * world-space rows. Invariants: read-only, allocation-free beyond the result, and
 * it never touches the draw. How to change safely: keep it a pure function of the
 * cells so `__STRAND.forbDump` stays a probe, not a feature. */
import type { Cell } from './forbCells';
import type { Params } from '../../app/params';

/** Up to `limit` plants of one species, in world coords, in cell order. */
export function dumpForbCells(
  cells: readonly Cell[],
  species: number,
  limit: number
): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const c of cells) for (const p of c.plants) {
    if (p.species !== species) continue;
    out.push({
      x: +(c.x0 + p.x).toFixed(2),
      z: +(c.z0 + p.z).toFixed(2),
      y: +(c.h0 + c.gx * p.x + c.gz * p.z).toFixed(2),
      cell: `${c.cx},${c.cz}`,
      headD: +p.headD.toFixed(3),
      stemH: +p.stemH.toFixed(3)
    });
    if (out.length >= limit) return out;
  }
  return out;
}

/** __STRAND.info() flower block (the C1 gate reads it). */
export interface ForbInfo {
  /** cells baked in the last full second */
  cellsPerS: number;
  /** plants drawn in the last completed rebuild */
  plants: number;
  /** cells live in the cache */
  cells: number;
  /** drawn plants per species (dandelion, daisy, yarrow) */
  species: [number, number, number];
  /** nearest drawn plant per species (world x,y,z + squared distance) */
  nearest: { x: number; y: number; z: number; d2: number }[];
}

/** The per-frame params.forb readout (debug panel + shots report). */
export function writeForbTelemetry(
  dn: Params['forb'],
  t: { visible: boolean; plants: number; instanceCount: number; cells: number; species: [number, number, number]; nearest: ForbInfo['nearest']; camY: number; groundY: number }
): void {
  dn.visible = t.visible;
  dn.plants = t.plants;
  dn.instanceCount = t.instanceCount;
  dn.cells = t.cells;
  dn.species = t.species;
  dn.nearest = t.nearest;
  dn.agl = t.camY - t.groundY;
  dn.camY = t.camY;
  dn.groundY = t.groundY;
}
