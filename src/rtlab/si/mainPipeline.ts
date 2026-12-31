// mainPipeline.ts - S2: compile the SI compute shader and create the main trace pipeline. The
// impostor override block is applied by impostorStages so every stage gets identical constants.
// Any WGSL or validation error is thrown (never silently left as an invalid pipeline).

import { impostorStages } from './siConfig';

export async function buildMainPipeline(
  d: GPUDevice, shaderSrc: string, constants: Record<string, number>,
): Promise<{ module: GPUShaderModule; pipe: GPUComputePipeline }> {
  const module = d.createShaderModule({ code: shaderSrc });
  const info = await module.getCompilationInfo();
  for (const m of info.messages) console.log('[SI WGSL]', m.type, m.lineNum + ':' + m.linePos, m.message);
  if (info.messages.some((m) => m.type === 'error')) throw new Error('WGSL compile failed');
  d.pushErrorScope('validation');
  const pipe = await d.createComputePipelineAsync({ layout: 'auto',
    compute: impostorStages({ module, entryPoint: 'main' }, constants) });
  const err = await d.popErrorScope();
  if (err) throw new Error(err.message);
  return { module, pipe };
}
