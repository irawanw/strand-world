/* edgeLog.ts - P2g step 2A probe (planner 05:40): the LAST ROW of far trees
 * flashes together while flying, and the hint list is about the draw edge.
 * This records, per tree-stream rebuild, what the edge actually did: the
 * budget scale, the CPU leave edge (drawM * scale + one cell), the shader
 * zero point (uLeafCurve.w = farLo + band), the instance use vs cap, the ring
 * where the walk stopped, and the cell ids ADDED / REMOVED with their camera
 * distance, their stamped aBirth, the CPU mirror f(d) there and - for removed
 * cells - WHY they left: 'pend' (worker reply late), 'gone' (evicted from the
 * cache), 'empty' (generated, draws nothing) or 'cut' (records present but the
 * walk/cap never reached them this plan). A cell that leaves or enters where
 * f > 0 is a visible blink; one that leaves and re-enters repeatedly is the
 * "flashing together". Inputs: `tick` from cellStream.update (tree kind only).
 * Output: `rows` (capped), read by the bench probe through window.__EDGE.
 * TEMP: delete with the P2g instrumentation. */
import { U } from '../render/shared/uniforms';
import { leafKeepF } from '../lod/tree3d';
import { EMPTY_CELL, PENDING, type CellCache } from '../render/scatter/cellCache';
import { I_BIRTH } from '../world/scatter/scatter';

export interface EdgeCell {
  ix: number;
  iz: number;
  d: number; // metres from the camera to the cell centre
  birth: number; // stamped aBirth (uTime s), -1 when the cell has no record
  f: number; // CPU leafKeepF at that distance, 0 = the shrink has fully closed
  why?: string; // removed only: pend | gone | empty | cut
}

export interface EdgeRow {
  t: number;
  scale: number;
  cpuEdge: number; // drawM * scale + one cell - where the CPU may drop a cell
  shaderEdge: number; // uLeafCurve.w - where the shader shrink reaches 0
  inst: number; // instances packed this plan
  cap: number; // the kind's instance cap
  stop: number; // ring where the walk stopped (Infinity = full reach)
  added: EdgeCell[];
  removed: EdgeCell[];
}

const KEY_BIAS = 2097152;
const KEY_RADIX = 4194304;

class EdgeLog {
  readonly rows: EdgeRow[] = [];
  private prev: Set<number> | null = null;

  /** One rebuild: diff the packed-cell set against the previous rebuild. */
  tick(
    drawn: Iterable<number>,
    cache: CellCache,
    cellM: number,
    camX: number,
    camZ: number,
    scale: number,
    cpuEdge: number,
    shaderEdge: number,
    inst: number,
    cap: number,
    stop: number
  ): void {
    const cur = new Set(drawn);
    const at = (key: number): EdgeCell => {
      const ix = Math.floor(key / KEY_RADIX) - KEY_BIAS;
      const iz = (key % KEY_RADIX) - KEY_BIAS;
      const d = Math.round(Math.hypot((ix + 0.5) * cellM - camX, (iz + 0.5) * cellM - camZ));
      const rec = cache.cells.get(key);
      return {
        ix, iz, d,
        birth: rec !== undefined && rec.length > 0 ? +rec[I_BIRTH]!.toFixed(2) : -1,
        f: +leafKeepF(d, undefined, shaderEdge).toFixed(3),
        why:
          rec === undefined ? 'gone'
          : rec === PENDING ? 'pend'
          : rec === EMPTY_CELL ? 'empty'
          : 'cut'
      };
    };
    const added = [...cur].filter((k) => !this.prev?.has(k)).map(at).map(({ why: _w, ...c }) => c);
    const removed = [...(this.prev ?? new Set<number>())].filter((k) => !cur.has(k)).map(at);
    this.prev = cur;
    if (this.rows.length < 400) {
      this.rows.push({
        t: +U.uTime.value.toFixed(3),
        scale: +scale.toFixed(3),
        cpuEdge: Math.round(cpuEdge),
        shaderEdge: Math.round(shaderEdge),
        inst, cap, stop,
        added, removed
      });
    }
  }

  reset(): void {
    this.rows.length = 0;
    this.prev = null;
  }
}

export const edgeLog = new EdgeLog();
// The bench probe runs in the page and has no module access - publish it.
(globalThis as unknown as { __EDGE: EdgeLog }).__EDGE = edgeLog;
