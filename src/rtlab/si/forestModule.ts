/* forestModule.ts - FS1: the SI forest as one data-driven module.
 * Purpose: the game (FS2) needs the SI forest WITHOUT the SI page's cfg/URL. This module
 * owns the forest-only per-frame work: building the mesh slots, moving them onto the nearest
 * forest trees once per frame, and recording the forest cull / sun / vis passes into a command
 * encoder. It reads NO cfg, NO location and NO URL search: every number and resource arrives
 * in `opts` (composition = data). The call order and the buffer bytes are exactly the ones
 * siMain/runRuntime/frameStep used before, so the taa=0 plates stay bit-identical.
 * Inputs: createSiForest(device, opts); update(cam, nowMs); encode(enc, view).
 * Outputs: the forest's own GPU commands; `slotOtw(t)` for the wood LOD selector.
 * Invariants: update() is called once per frame BEFORE the fade update (slots move first);
 * encode() writes the two forest uniform buffers then cull -> sun -> vis, in that order.
 * How to change safely: keep this module free of imports from siConfig; add any new switch
 * to opts from siMain instead. */
import { viewProjFromGlobals } from './camera';
import { ForestSlots } from './forestSlots';

/** Everything the forest pass needs for one frame. `camBasis` is the page's 16-float
 * globals buffer (the same matrix frameEncode used); `camPos` is its camera translation.
 * `depthTex`/`outTex` are reserved for FS2's terrain-depth hand-off (unused here). */
export interface ForestView {
  camPos: number[];
  camBasis: Float32Array;
  W: number;
  H: number;
  depthTex?: GPUTexture;
  outTex?: GPUTexture;
  sunDir: number[];
}

export interface ForestOpts {
  /** Pass the already-built slot options (data only, no cfg read in this module). */
  slotOpts?: ConstructorParameters<typeof ForestSlots>[0] | null;
  /** Last frame's per-slot mesh weights, owned by FrameState. */
  treeA: ArrayLike<number>;
  cull: ((enc: GPUCommandEncoder) => void) | null;
  encode: (enc: GPUCommandEncoder) => void;
  sun: { update: (cam: number[], sunDir?: number[]) => void; encode: (enc: GPUCommandEncoder) => void;
    nearVP?: Float32Array | null; farVP?: Float32Array | null } | null;
  forestViewBuf: GPUBuffer;
  forestCullBuf: GPUBuffer;
  height: number;
  forestCount: number;
  forestNear: number;
  noCull: boolean;
  skipDraw: boolean;
}

export interface SiForest {
  update(cam: number[], nowMs: number): void;
  encode(enc: GPUCommandEncoder, view: ForestView): void;
  slotOtw(slot: number): Float32Array;
  readonly slots: ForestSlots | null;
}

export function createSiForest(device: GPUDevice, o: ForestOpts): SiForest {
  const slots = o.slotOpts ? new ForestSlots(o.slotOpts) : null;
  return {
    get slots() { return slots; },
    slotOtw(slot: number): Float32Array { return slots ? slots.slotOtw(slot) : new Float32Array(16); },
    update(cam: number[], nowMs: number): void {
      void nowMs; // reserved for the FS2 light/mip hand-over; no behaviour today
      slots?.update(cam, o.treeA);
    },
    encode(enc: GPUCommandEncoder, view: ForestView): void {
      const gf = view.camBasis;
      const vp = viewProjFromGlobals(gf);
      const fv = new Float32Array(28);
      fv.set(vp, 0); fv.set([view.camPos[0]!, view.camPos[1]!, view.camPos[2]!, 1], 16);
      fv.set([o.height, 0, 0, 0], 20);
      device.queue.writeBuffer(o.forestViewBuf, 0, fv);
      const cc = new Float32Array(28);
      cc.set(vp, 0); cc.set([view.camPos[0]!, view.camPos[1]!, view.camPos[2]!, 1], 16);
      cc.set([o.height, gf[11]!, 0, 0], 20);
      new Uint32Array(cc.buffer)[22] = o.forestCount;
      new Uint32Array(cc.buffer)[23] = new Uint32Array(gf.buffer)[26]!;
      cc[24] = o.noCull ? 1 : 0;
      cc[25] = o.forestNear > 0 ? o.forestNear : -1e9;
      device.queue.writeBuffer(o.forestCullBuf, 0, cc);
      if (o.cull) o.cull(enc);
      // Sun cascades share the culled list and must be drawn before the vis matte.
      if (o.sun) { o.sun.update(view.camPos, view.sunDir); o.sun.encode(enc); }
      if (!o.skipDraw) o.encode(enc);
    }
  };
}
