// fadeState.ts - S5: the per-tree mesh fade / slot handover state machine (MS2a/MSU). Called
// once per frame from step; all mutable state lives in FrameState, resources in FadeCtx.

/**
 * The one layout of fadeCfg: x = per-tree fade a, y = frame index (g.iparams.z so the raster and
 * trace dither hashes agree), z = nanite view, w = first LOD primitive count. Both the raster
 * uniform init and the per-frame write go through here, so the two cannot drift apart again.
 */
export function fadeUniform(fadeA: number, frame: number, nanite: number, origTris: number): Float32Array {
  return new Float32Array([fadeA, frame, nanite, origTris]);
}

export interface FadeCtx {
  device: GPUDevice;
  state: import('./frameState').FrameState;
  baseMD: number[];
  guardState: { meshScale: number };
  camF: number[];
  pickSlot: (cam: number[]) => void;
  slot: boolean; live: boolean; slotsMulti: boolean;
  treeFade: import('./treeFade').TreeFade;
  boxDist: (ti: number, x: number, z: number, y?: number) => number;
  result: Record<string, unknown>;
  nt: number;
  budget: { fadeMs: number; fadeBand: number };
  lamDist: boolean;
  fadeForce: number | null;
  nanite: number; origVertCount: number;
  bPlants: GPUBuffer; bSlotTree: GPUBuffer; bLeafCfgF: GPUBuffer; bFade: GPUBuffer; bTreeFade: GPUBuffer;
  debug: number; aoRays: number;
}

export function updateFade(o: FadeCtx, gg: Float32Array, f: number): void {
        // Only tree 2 can be the raster hero in this o.debug step (the only tree the gate path
        // selects). slot 2 -> raster hero flag; any other slot -> plain impostor, no raster.
        // C2.2: plates use a deterministic frame clock (1/60 s per frame); live uses wall clock.
        const nowMs = o.live ? performance.now() : f * (1000 / 60);
        if (o.slotsMulti) {
          const { best, bestA } = o.treeFade.update(nowMs,
            (ti) => o.boxDist(ti, o.camF[0]!, o.camF[2]!, o.camF[1]!), o.state.treeMD);
          (o.result as Record<string, unknown>).treeA = Array.from(o.state.treeA);
          (o.result as Record<string, unknown>).treeAT = Array.from(o.state.treeAT);
          o.state.renderTree = best; o.state.budgetSlot = best;
          o.state.budgetDist = best >= 0 ? o.boxDist(best, o.camF[0]!, o.camF[2]!, o.camF[1]!) : Infinity;
          o.state.budgetMD = best >= 0 ? o.state.treeMD[best]! : 0;
          o.state.fadePhase = 'none'; o.state.fadeOutFrom = -1;
          o.state.fadeAT = best >= 0 ? o.state.treeAT[best]! : 0;
        } else {
          // OLD 1-slot o.state (bit-exact ?slots=1 gate reference).
          if (o.state.fadePhase === 'out') {
            o.state.fadeAT = Math.max(0, 1 - (nowMs - o.state.fadeStart) / o.budget.fadeMs);
            if (o.state.fadeAT === 0) { o.state.renderTree = o.state.budgetSlot; o.state.fadePhase = 'in'; o.state.fadeStart = nowMs; o.state.fadeAT = 0; o.state.fadeOutFrom = -1; }
          } else if (o.state.fadePhase === 'in') {
            o.state.fadeAT = Math.min(1, (nowMs - o.state.fadeStart) / o.budget.fadeMs);
            if (o.state.fadeAT === 1) o.state.fadePhase = 'none';
          }
          if (o.state.fadePhase !== 'out' && o.state.budgetSlot !== o.state.renderTree) {
            if (o.state.renderTree >= 0) {
              o.state.fadePhase = 'out'; o.state.fadeStart = nowMs - (1 - o.state.fadeAT) * o.budget.fadeMs; o.state.fadeOutFrom = o.state.renderTree;
              console.error('[C14] handover', JSON.stringify({ from: o.state.renderTree, to: o.state.budgetSlot }));
            } else { o.state.renderTree = o.state.budgetSlot; o.state.fadePhase = 'in'; o.state.fadeStart = nowMs; o.state.fadeAT = 0; }
          }
          if (!o.live && o.state.fadePhase === 'in') { o.state.fadeAT = 1; o.state.fadePhase = 'none'; }
        }
        o.state.rasterTree = o.state.fadePhase === 'out' ? o.state.fadeOutFrom : o.state.renderTree;
        o.state.rasterSlotOn = o.state.rasterTree >= 0;
        // MS2b: active tree set -> raster bitmask + plant flags. ?slots=1 stays single-bit.
        let activeMask = 0;
        if (o.slotsMulti) { for (let ti = 0; ti < o.nt; ti++) if (o.state.treeA[ti]! > 0) activeMask |= 1 << ti; }
        else if (o.state.rasterTree >= 0) activeMask = 1 << o.state.rasterTree;
        o.state.lastRasterTree = o.state.rasterTree;
        for (let ti = 0; ti < o.nt; ti++)
          o.device.queue.writeBuffer(o.bPlants, ti * 64 + 52, new Uint32Array([(activeMask & (1 << ti)) !== 0 ? 2 : 0]));
        o.device.queue.writeBuffer(o.bSlotTree, 0, new Uint32Array([activeMask, 0, 0, 0]));
        // MS1: shadow maps are baked for ALL trees once; no per-slot shadow refresh here.
        // distance band a_d: 2 m inside the size threshold; a = a_d * a_t.
        let aD = 0;
        if (o.state.rasterTree >= 0) {
          const dist = o.boxDist(o.state.rasterTree, o.camF[0]!, o.camF[2]!, o.camF[1]!);
          aD = Math.max(0, Math.min(1, (o.state.treeMD[o.state.rasterTree]! + o.budget.fadeBand - dist) / o.budget.fadeBand));
        }
        if (o.lamDist) o.device.queue.writeBuffer(o.bLeafCfgF, 12, new Float32Array([o.state.rasterTree >= 0 ? o.boxDist(o.state.rasterTree, o.camF[0]!, o.camF[2]!, o.camF[1]!) : 1e4]));
        o.state.fadeA = o.fadeForce !== null ? o.fadeForce : aD * o.state.fadeAT;
        // C1.4b: use the EXACT frame index written into g.iparams.z so the raster and trace
        // halves of the dither hash agree (otherwise the complementary split leaves gaps).
        // M2c FIX: frame index MUST be g.iparams.z (uint32 index 26). The old index 8 read
        // camUp.x, so raster and trace hashed with different frames -> complementary split broke
        // whenever 0 < o.state.fadeA < 1 (both or neither drawn).
        const frameIndex = new Uint32Array(gg.buffer)[26]!;
        if (f === 0) console.error('[M2C] frame iparams.z', frameIndex, 'old[8]', new Uint32Array(gg.buffer)[8]);
        const fu = fadeUniform(o.state.fadeA, frameIndex, o.nanite, o.origVertCount / 3);
        o.device.queue.writeBuffer(o.bFade, 0, fu.buffer as ArrayBuffer);
        // MS2F: o.treeFade[0..S-1] = per-slot a (single tree in ?slots=1).
        const tf = new Float32Array(o.state.treeA.length);
        if (o.slotsMulti) tf.set(o.state.treeA);
        else if (o.state.rasterTree >= 0) tf[o.state.rasterTree] = o.state.fadeA;
        o.device.queue.writeBuffer(o.bTreeFade, 0, tf);
        if (f === 0 || o.state.fadePhase !== 'none') {
          const ld = o.state.rasterTree >= 0 ? o.boxDist(o.state.rasterTree, o.camF[0]!, o.camF[2]!, o.camF[1]!) : 1e4;
          const lm = Math.max(0, Math.min(4, Math.log2(Math.max(ld, 1e-4) / 4)));
          console.error('[C14] fade', JSON.stringify({ slot: o.state.budgetSlot, renderTree: o.state.renderTree, phase: o.state.fadePhase, aT: Number(o.state.fadeAT.toFixed(2)), aD: Number(aD.toFixed(2)), a: Number(o.state.fadeA.toFixed(2)), lam: Number(lm.toFixed(2)) }));
        }
}
