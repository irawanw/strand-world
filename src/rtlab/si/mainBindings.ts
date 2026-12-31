// mainBindings.ts - M3: the single sorted binding table for the main compute pipeline. One
// literal list (1..45); no splice/push/find by position, so a binding can only be wrong in one
// place. Returns the two entries the frame loop also needs (mode uniform, current texture view).

export interface MainBindRes {
  bAcc: GPUBuffer; bNodes: GPUBuffer; bBoxes: GPUBuffer; bVerts: GPUBuffer; bIdx: GPUBuffer;
  bInst: GPUBuffer; bMesh: GPUBuffer; bTlNodes: GPUBuffer; bG: GPUBuffer; bSeeds: GPUBuffer;
  bSz: GPUBuffer; bNrms: GPUBuffer; bInfo: GPUBuffer;
  atlasAlbedo: GPUTexture; atlasND: GPUTexture; atlasVis: GPUTexture; sampler: GPUSampler;
  imps: GPUBuffer; plants: GPUBuffer;
  visTex: GPUTexture; rankTex: GPUTexture;
  sunShadowTex: GPUTexture | undefined; sunVP: GPUBuffer;
  fIdTex: GPUTexture; fTTex: GPUTexture;
  forestSunTex: GPUTexture; forestSunSamp: GPUSampler; forestSunFarTex: GPUTexture;
  visCfg: GPUBuffer; fade: GPUBuffer; leafCfgU: GPUBuffer; leafCfgF: GPUBuffer; treeFade: GPUBuffer;
  taa: boolean; renderW: number; renderH: number;
  /** FS2: a HOST (the game) reads curTex directly with p5Mode=1 and no TAA, so the
   * full-size current-frame target must exist. SI-page TAA off keeps [1,1] exactly. */
  hostOutput?: boolean;
}

export interface MainBindResult {
  bg: GPUBindGroup;
  p5ModeBuf: GPUBuffer;
  curTexView: GPUTextureView;
}

export function buildMainBindGroup(d: GPUDevice, pipe: GPUComputePipeline, r: MainBindRes): MainBindResult {
  const b = (buf: GPUBuffer): GPUBindingResource => ({ buffer: buf });
  const p5ModeBuf = d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const curTex = d.createTexture({ size: (r.taa || r.hostOutput) ? [r.renderW, r.renderH] : [1, 1], format: 'rgba16float',
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
  const shadow = r.sunShadowTex ?? d.createTexture({ size: [1, 1, 4], format: 'depth32float', usage: GPUTextureUsage.TEXTURE_BINDING });
  // Six matrices in WGSL: four hero layers + two forest cascades.
  const sunVP = r.sunVP;
  const entries: GPUBindGroupEntry[] = [
    { binding: 1, resource: b(r.bAcc) }, { binding: 2, resource: b(r.bNodes) },
    { binding: 3, resource: b(r.bBoxes) }, { binding: 4, resource: b(r.bVerts) },
    { binding: 5, resource: b(r.bIdx) }, { binding: 6, resource: b(r.bInst) },
    { binding: 7, resource: b(r.bMesh) }, { binding: 8, resource: b(r.bTlNodes) },
    { binding: 9, resource: b(r.bG) }, { binding: 10, resource: b(r.bSeeds) },
    { binding: 11, resource: b(r.bSz) }, { binding: 12, resource: b(r.bNrms) },
    { binding: 14, resource: b(r.bInfo) },
    { binding: 15, resource: r.atlasAlbedo.createView({ dimension: '2d-array' }) },
    { binding: 16, resource: r.atlasND.createView({ dimension: '2d-array' }) },
    { binding: 17, resource: r.atlasVis.createView({ dimension: '2d-array' }) },
    { binding: 18, resource: r.sampler },
    { binding: 19, resource: b(r.imps) }, { binding: 20, resource: b(r.plants) },
    { binding: 21, resource: b(p5ModeBuf) }, { binding: 22, resource: curTex.createView() },
    { binding: 30, resource: r.visTex.createView() },
    { binding: 31, resource: shadow.createView({ dimension: '2d-array' }) },
    { binding: 32, resource: d.createSampler({ compare: 'less-equal', magFilter: 'linear', minFilter: 'linear' }) },
    { binding: 33, resource: b(sunVP) },
    { binding: 35, resource: b(r.visCfg) }, { binding: 36, resource: b(r.fade) },
    { binding: 37, resource: r.rankTex.createView() },
    { binding: 38, resource: b(r.leafCfgU) }, { binding: 39, resource: b(r.leafCfgF) },
    { binding: 41, resource: b(r.treeFade) },
    { binding: 42, resource: r.fIdTex.createView() }, { binding: 43, resource: r.fTTex.createView() },
    { binding: 44, resource: r.forestSunTex.createView() },
    { binding: 45, resource: r.forestSunSamp },
    { binding: 46, resource: r.forestSunFarTex.createView() },
  ];
  return { bg: d.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries }),
    p5ModeBuf, curTexView: curTex.createView() };
}
