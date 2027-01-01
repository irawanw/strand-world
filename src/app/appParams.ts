/* appParams.ts - the live telemetry / state bag every system writes into.
 *
 * One object per App: systems write their counters here (Params in
 * systems.ts is its type contract), the HUD and info read them. Grouped by
 * the system that owns each block. A new system adds its block here AND to
 * the Params interface. */

/** the sea's mesh / pass telemetry (water system) */
function seaParams() {
  return {
    seaMesh: {
      gridTris: 0,
      depthBakes: 0,
      depthMs: 0,
      depthPending: false,
      shoreBakes: 0,
      shoreMs: 0,
      shorePending: false,
      shoreHasCoast: false,
      shoreCentreX: 0,
      shoreCentreZ: 0,
      shoreExtentM: 0,
      updateMs: 0,
      refractionMs: 0,
      reflectionMs: 0,
      refractionDrawn: false,
      reflectionDrawn: false,
      reach: 1,
      refractionCalls: 0,
      refractionTris: 0,
      reflectionCalls: 0,
      reflectionTris: 0,
      seaInRange: true
    }
  };
}
/** the material pack state (material library) */
function matParams() {
  return {
    mat: {
      layers: 0,
      size: 0,
      mb: 0,
      pack: 'fallback' as const,
      reason: 'not loaded',
      digest: ''
    }
  };
}
/** the scatter streams: rocks, shrubs, trees, palms (each waits on nearDone) */
function vegParams() {
  return {
    scatter: {
      ready: false,
      reason: '',
      models: 0,
      tris: 0,
      instances: 0,
      cells: 0,
      draws: 0,
      ms: 0,
      streaming: false,
      nearDone: false
    },
    bush: {
      ready: false,
      reason: '',
      variants: 0,
      tris: 0,
      instances: 0,
      cells: 0,
      draws: 0,
      ms: 0,
      streaming: false,
      nearDone: false
    },
    tree: {
      ready: false,
      reason: '',
      variants: 0,
      tris: 0,
      atlasPx: 0,
      instances: 0,
      cells: 0,
      draws: 0,
      ms: 0,
      streaming: false,
      nearDone: false
    },
    palm: {
      ready: false,
      reason: '',
      variants: 0,
      tris: 0,
      atlasPx: 0,
      instances: 0,
      cells: 0,
      draws: 0,
      ms: 0,
      streaming: false,
      nearDone: false
    }
  };
}
/** grass, the near lattice and the forbs */
function grassParams() {
  return {
    grass: {
      patches: 0,
      drawn: 0,
      blades: 0,
      fanBlades: 0,
      draws: 0,
      atlasUsed: 0,
      atlasUploadKB: 0,
      noColour: 0,
      buildsPerS: 0,
      evictionsPerS: 0,
      resamplesPerS: 0,
      rebuildsPerS: 0,
      frontier: 0,
      done: false,
      stop: 'none',
      groundColMin: 0,
      groundColMax: 0,
      groundColMean: 0,
      groundColR: 0,
      groundColG: 0,
      densityMean: 0,
      mossGrain: 'off',
      candidates: 0,
      horizonCulled: 0,
      stopRing: 0,
      cover: { density: 0, bladesPerM2: 0, meanHeightM: 0, coverIndex: 0 },
      ms: 0,
      streaming: false,
      nearDone: false
    },
    grassNear: {
      enabled: false,
      visible: false,
      baking: false,
      rowsPerS: 0,
      rebakesPerS: 0,
      bakeMs: 0,
      camDistM: -1
    },
    forb: {
      visible: false,
      plants: 0,
      instanceCount: 0,
      cells: 0,
      agl: 0,
      camY: 0,
      groundY: 0,
      species: [0, 0, 0] as [number, number, number],
      nearest: [],
      heads: 0
    }
  };
}

export function createAppParams() {
  return {
    timeOfDay: 0.35,
    // lighting lives in the shared uniform object U (render/shared/uniforms.ts),
    // which render/light.ts writes and every material spreads
    // --- streaming / telemetry
    lodStats: {} as Record<string, number>,
    pendingUploads: 0,
    uploadMs: 0,
    uploaded: 0,
    uploadMsMax: 0,
    holes: 0,
    inFlight: 0,
    heightErrorM: 0,
    // which elevation window the ground was built on: every screenshot
    // and bench row says what terrain it actually shows
    dem: 'procedural',
    resident: 0,
    frontier: 0,
    drawn: 0,
    player: { aglM: 0, slopeDeg: 0, speedMps: 0, flying: false, strides: 0, grounded: true },
    wind: { dirDeg: 0, meanMps: 0, localMps: 0, gust: 0 },
    ocean: { windMps: 0, windDirDeg: 0, bakes: 0, updates: 0, ms: 0 },
    cloudShadow: 0,
    cloudBank: 0,
    cloudMs: { screen: 0, apply: 0, map: 0 },
    rainAmount: 0,
    wetness: 0,
    macroMs: 0,
    macroReady: false,
    fieldMs: 0,
    fieldReady: false,
    gpuLayout: '',
    ...seaParams(),
    ...matParams(),
    ...vegParams(),
    ...grassParams()
  };
}

export type AppParams = ReturnType<typeof createAppParams>;
