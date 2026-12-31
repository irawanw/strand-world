// slotShader.ts - MS2F: bake the slot count into slotInst.wgsl and its host modules. The WGSL
// uses __SLOT_N__ as a token because these sources are concatenated with several shaders that
// are built by different pipeline factories (with and without override constants). String
// injection keeps all of them on the same value without threading a pipeline constant through
// every call site. S = 4 * FSLOT_K; s = copy*4 + lab-tree variant.
import slotInstRaw from '../shaders/si/slotInst.wgsl?raw';

export const withSlotN = (src: string, slotN: number): string =>
  src.replaceAll('__SLOT_N__', String(slotN));

export const slotInstSrc = (slotN: number): string => withSlotN(slotInstRaw, slotN);
