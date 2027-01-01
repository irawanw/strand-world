/* params.ts - the per-frame mutable knobs shared between systems and the debug
 * GUI. Lighting is NOT here: render/light.ts writes the shared uniform object
 * `U` (render/shared/uniforms.ts) that every material spreads. What is left is
 * the time of day plus streaming state and telemetry.
 * Purpose: every number the info panel, the shot report, the bench row and the
 * GUI read is declared once, here, with the unit and the writer named.
 * Invariants: systems WRITE their own fields and read others'; nothing else
 * owns these objects (App creates one instance and passes the same reference to
 * every system). A field with a gate (heightErrorM, nearDone, ...) keeps its
 * documented threshold in the comment, because the harness reads this file as
 * the contract.
 * How to change safely: add the field here, write it in exactly one system,
 * and read it in info()/GUI/report. Removing a field means deleting its rows
 * from the report generators at the same time. */

import type { SeaBufferInfo } from '../render/water/sceneBuffers';

/** The census every ground-cover stream reports (rocks, shrubs, trees, palms):
 * `ready` false with `reason` says why nothing drew; `cells` are cached around
 * the camera (each generated exactly once), `draws` counts instanced meshes
 * with at least one instance = the draw calls it costs, `ms` is the last
 * rebuild (generate + pack; 0 while the camera sat still). `streaming` is true
 * while cells inside the draw ring still wait for the per-frame generation
 * budget; `nearDone` is true once every cell within the kind's settle distance
 * exists - the shot harness opens the shutter on this, not on `streaming` (the
 * far field legitimately keeps streaming while the frame is already complete). */
export interface CoverStreamStats {
  ready: boolean;
  reason: string;
  instances: number;
  cells: number;
  draws: number;
  ms: number;
  streaming: boolean;
  nearDone: boolean;
}

/** Shrubs add the number of generated shapes and the triangles of one set
 * (mesh + card). */
export interface MeshCoverStats extends CoverStreamStats {
  variants: number;
  tris: number;
}

/** Trees and palms add the edge of one impostor atlas cell - 0 for palms,
 * whose far LOD is a cheaper mesh copy, not an impostor bake. */
export interface ImpostorCoverStats extends MeshCoverStats {
  atlasPx: number;
}

export interface Params {
  timeOfDay: number; // 0..1 of the solar day, 0.5 = solar noon
  /** Visible terrain node count per quadtree level; terrain writes, info reads. */
  lodStats: Record<string, number>;
  /** Chunk responses waiting for the per-frame upload budget; shots wait for 0. */
  pendingUploads: number;
  /** Main-thread ms the last frame spent on tile texture uploads, and
   * how many tiles were applied. The flight's >100 ms frames are this path. */
  uploadMs: number;
  uploaded: number;
  /** Worst single-frame upload cost since load (the p99 suspect). */
  uploadMsMax: number;
  /** Terrain nodes the camera wants that are not resident yet. The traversal
   * guarantees 0 (it never emits a node without data); non-zero = a hole. */
  holes: number;
  /** Chunk requests still running; the shot harness waits for 0 so it captures
   * a fully streamed frame rather than a half-built one. */
  inFlight: number;
  /** |rendered mesh height - H(x,z)| at the eye, metres. The mesh the
   * player sees must sit on the surface they walk on; shots fail above 0.2 m. */
  heightErrorM: number;
  /** Which elevation window the ground was built on: source name, grid
   * and land fraction, or 'procedural'. Info panel, shot log and bench print it. */
  dem: string;
  /** Terrain chunks with GPU data resident (drawn + frontier). */
  resident: number;
  /** Nodes the traversal wants but has not finished streaming (request set). */
  frontier: number;
  /** Nodes actually drawn this frame (frustum-culled `out`). */
  drawn: number;
  /** Live player telemetry; player writes, info()/GUI read. aglM is the eye
   * height above H(x,z): PLAYER_V1.eyeM while grounded, larger mid-jump. */
  player: { aglM: number; slopeDeg: number; speedMps: number; flying: boolean;
    /** footfalls since the last teleport (the low points of the head bob), and whether the feet are down */
    strides: number; grounded: boolean };
  /** Live wind telemetry; render/wind.ts writes, info()/GUI read. `dirDeg` and
   * `meanMps` are the tuning, `localMps`/`gust` the sampled value at the eye:
   * the arrow in the debug panel speaks with these. */
  wind: { dirDeg: number; meanMps: number; localMps: number; gust: number };
  /** Live sea telemetry; render/water/waterSurface.ts writes it from the FFT
   * handle. `windMps`/`windDirDeg` are the state the CURRENT spectrum was baked from
   * (our compass convention), `bakes` the spectrum rebuilds and `updates` the cascade
   * updates since load, `ms` the CPU cost of the last update. */
  ocean: { windMps: number; windDirDeg: number; bakes: number; updates: number; ms: number };
  /** The wave MESH, its depth window and the shore fields;
   * render/water/waterSurface.ts writes. `gridTris` is the grid actually drawn (the
   * half-density one above `WATER_V1.grid.coarseFromM`), `depthBakes`/`depthMs` the CPU
   * depth windows, and `depthPending` true while a bake is in flight - the number that
   * explains a frame whose near sea is still flat because the window has not landed.
   * `shoreBakes`/`shoreMs` are the shore (breakers/swash) bakes and `shoreHasCoast`
   * whether the last one found a coastline in range: false is the explanation for a dry
   * beach with no surf line, and it is NOT an error over open sea. `shoreCentreX/Z`
   * and `shoreExtentM` are the published window centre/extent, so a review harness
   * can print how far the window lags the eye. `updateMs` is the
   * CPU wall time of the whole water update (~50-frame average), the number that says
   * whether a slow frame is our JS or the GPU. `seaInRange` is the sea's own answer
   * on whether it can be seen at all: false means no water cell within the gate's range,
   * so neither the mesh nor the two offscreen passes drew - the inland pose case. */
  seaMesh: {
    gridTris: number;
    depthBakes: number;
    depthMs: number;
    depthPending: boolean;
    shoreBakes: number;
    shoreMs: number;
    shorePending: boolean;
    shoreHasCoast: boolean;
    /** Current shore-window centre (world XZ, metres) and edge length: the
     * camera-following window that can lag the eye by `rebakeM` in play. */
    shoreCentreX: number;
    shoreCentreZ: number;
    shoreExtentM: number;
    updateMs: number;
    seaInRange: boolean;
  } & SeaBufferInfo;
  /** Cloud shade 0..1 over the eye's ground point; the cloud system
   * writes it with the CPU twin of the terrain's shadow tap, so a shaded valley
   * in a screenshot has a number behind it in shots/info. */
  cloudShadow: number;
  /** Low bank cover 0..1 at the eye: non-zero only while the eye is
   * inside the bank's altitude band, so a shot of a summit lost in cloud has a
   * number behind it too. */
  cloudBank: number;
  /** PLAYBOOK_CLOUD_SCREEN: rolling mean GPU ms (30 samples) of the screen
   * cloud trace, the apply pass and the equirect map trace; 0 when a pass is
   * absent or timestamp-query is unavailable. */
  cloudMs: { screen: number; apply: number; map: number };
  /** Rain intensity 0..1: a pose, `?rain=` or the GUI writes it, the rain
   * system reads it and copies it to U.uRainAmount. */
  rainAmount: number;
  /** Ground wetness 0..1: the rain system's lagged state, so a shot of dark
   * mud has a number behind it in shots/info. */
  wetness: number;
  /** Macro-field bake time in ms (0 until the worker lands); App writes,
   * info()/GUI read. The field itself lives on App.macroField. */
  macroMs: number;
  /** True once this seed's macro field is baked and in memory. */
  macroReady: boolean;
  /** Field bake (moisture + canopy into one texture) time in ms, 0 until the
   * worker lands; fieldLibrary writes, info()/GUI read. */
  fieldMs: number;
  /** True once this seed's field texture is bound into U.uField. */
  fieldReady: boolean;
  /** Ground material pack: what the terrain shader samples. `pack` is
   * 'packed' when the CC0 arrays are live, 'fallback' when the 1x1 tint stand-in
   * is bound (assets never fetched here, or a pack/config layer mismatch - the
   * `reason` says which). info() reports it so a flat-brown screenshot traces to
   * a missing pack instead of a shader bug. */
  mat: {
    layers: number;
    size: number;
    mb: number;
    pack: 'packed' | 'fallback';
    reason: string;
    /** per-layer centre texel `id:rrgggb/rough`, from the CPU bytes: proves in a
     * report that layer 0 is grass, layer 5 cliff rock, and not a shifted order */
    digest: string;
  };

  /** (`?gpucheck=1`) the driver's verdict on the `GroundTables` uniform buffer.
   * '' until the check runs, then 'ok' or the mismatch text. It rides in info() and the
   * shot report because a wrong std140 stride compiles, links and paints the ground with
   * its neighbours' bytes - err=0 alone cannot tell that apart. */
  gpuLayout: string;

  /** Rocks: what the scatter system drew at the last rebuild.
   * `reason` says why it drew nothing when `ready` is false (a missing rock
   * bake, a manifest mismatch), so an empty shot traces to a command to run. */
  scatter: CoverStreamStats & {
    models: number;
    /** triangles across all rock models, both LODs (what the bake produced) */
    tris: number;
  };

  /** Shrubs: the same stream as the rocks, the shrub's own numbers.
   * `variants` is the number of generated shapes, `tris` the triangles of one set
   * (mesh + card), `reason` why nothing drew when `ready` is false. */
  bush: MeshCoverStats;

  /** Trees: the same stream as the rocks and shrubs, the tree's own numbers.
   * `variants` is species x shapes, `tris` the triangles of all six meshes (the
   * billboard costs 2 per variant), `atlasPx` the edge of one impostor cell. */
  tree: ImpostorCoverStats;

  /** Coastal palms: the shore-only kind on the same cell stream. `atlasPx`
   * stays 0 because a palm has no impostor bake - its far LOD is a cheaper copy of
   * the mesh (a palm's silhouette IS its fronds). */
  palm: ImpostorCoverStats;

  /** Grass + moss tufts: what the grass system drew at the last rebuild.
   * `patches` is the atlas's live blocks, `drawn` the patches inside the
   * frustum, `blades` the blade count they cost (patches x the tier's count). */
  grass: {
    /** patches sampled and cached around the camera */
    patches: number;
    /** patches actually drawn at the last rebuild */
    drawn: number;
    /** blades + tufts submitted = sum over tiers of patches x tier blades */
    blades: number;
    /** the same count in FAN BLADES (a moss dome counts once; a
     * blade slot counts its geometry fans, K under `?gTuft=K`). */
    fanBlades: number;
    /** instanced meshes with at least one patch = the draw calls it costs */
    draws: number;
    /** atlas blocks in use / capacity */
    atlasUsed: number;
    /** KiB the last atlas flush pushed to the GPU (both textures). A rebuild that
     * touches one or two patches should cost a few block rows (~30 KiB), not the
     * whole atlas (~3 370 KiB) - the texSubImage2D wall the 3060 profile hit. */
    atlasUploadKB: number;
    /** Patches this rebuild refused to draw because atlas B carried no ground
     * colour for them: a patch with a zero B block is a black spike, so it is
     * dropped and counted instead. */
    noColour: number;
    /** Patches sampled and written to the atlas in the last second. At a camera
     * that has stopped moving this must fall to 0 within a second or two: a
     * steady non-zero value means the patch set is churning (the 3060 profile's
     * ~940 atlas rows a second at a still camera). */
    buildsPerS: number;
    /** Patches freed in the last second (camera left them behind / resampled). */
    evictionsPerS: number;
    /** `rebuild()` passes in the last second: ~1 per frame is normal while the
     * field streams; a still, settled field must be able to skip it entirely. */
    rebuildsPerS: number;
    /** Cells inside the draw ring that had NO cached patch during the LAST
     * rebuild (the frontier): what the walk built plus what it refused once its
     * budget was spent. 0 with `done` below = a settled field. */
    frontier: number;
    /** The last ring walk reached the edge of the draw disc: every patch the
     * field can hold exists (a full atlas also ends the walk, and shows up in
     * `stop`). Harnesses and the profiler may treat the field as settled
     * (the 3060 profile once measured a still camera while the field was
     * still filling, which is what looked like churn). */
    done: boolean;
    /** Rebuilds in the last second that dropped EVERY cached patch because the
     * layer means moved (the material library republished its scan means).
     * Non-zero at a still camera = the whole atlas is re-sampled over and over,
     * which is the churn the static-camera profile saw. */
    resamplesPerS: number;
    /** Why the ring walks stopped early,
     * as a per-second rate over the last second, e.g.
     * `budget=26.0/s atlas=0.0/s allocate=0.0/s`: `budget` = the per-frame patch
     * budget was spent (the fill is throttled), `atlas` = the atlas reported
     * itself full, `allocate` = allocate() failed anyway.
     * `none` = every walk finished the disc. */
    stop: string;
    /** The smallest / largest atlas-B rgb seen in the last rebuild. Max 0 means
     * the layer means were still empty when the patches were sampled, i.e.
     * every blade would be drawn with albedo 0. */
    groundColMin: number;
    groundColMax: number;
    /** The mean atlas-B colour over the patches drawn last rebuild: the number
     * to read when the field looks black (a healthy meadow is 0.03-0.15). */
    groundColMean: number;
    /** The mean atlas-B ground albedo per channel (linear), R and G: the number
     * that says whether a brown field is the data or the lighting. */
    groundColR: number;
    groundColG: number;
    /** The mean atlas-A grass density over the patches drawn last rebuild
     * (CPU side): ~1 in a meadow, 0 on scree. */
    densityMean: number;
    /** The moss tufts' borrowed ground scan, e.g. `lichen_rock slice 10`, or
     * `off` while the pack has no such slice: the number that proves the
     * tufts are textured rather than painted. */
    mossGrain: string;
    /** patch cells the ring walk offered this rebuild (before the frustum test) */
    candidates: number;
    /** horizon cull (`?gHorizon=1`): frustum-passing patches skipped as behind-ridge */
    horizonCulled: number;
    /** the ring the walk reached: Infinity when the whole disc was walked */
    stopRing: number;
    /** What the eye stands in (world/scatter/grass.censusAt), at the near tier
     * of the eye's own patch: the gate's number for "the ground is hidden". */
    cover: {
      density: number;
      bladesPerM2: number;
      meanHeightM: number;
      coverIndex: number;
    };
    /** ms of the last rebuild (sampling + bucketing); 0 while the camera sat still */
    ms: number;
    streaming: boolean;
    nearDone: boolean;
  };
  /** Wrapped near lattice (render/grass/nearGrassSystem): the bake/draw
   * state the gate table reads. `visible` is false until the first tile bake
   * lands, so a missing near draw traces to a bake that never finished. */
  grassNear: {
    /** `nearWindow.enabled && config.near` - the honest reason for a 0-triangle
     * grassNear row in the cost ledger (the lattice is OFF by default;
     * config/grass.ts nearWindow). */
    enabled: boolean;
    visible: boolean;
    baking: boolean;
    /** tile rows baked in the last full second */
    rowsPerS: number;
    /** full tile swaps completed in the last full second */
    rebakesPerS: number;
    /** wall ms of the last completed bake */
    bakeMs: number;
    /** metres camera -> tile centre (the rebake fires past 5.2 m) */
    camDistM: number;
  };
  /** Forb field (render/veg/forbSystem): the streaming state the forb
   * gate reads (plants drawn, cells baked, AGL gate). */
  forb: {
    visible: boolean;
    plants: number;
    instanceCount: number;
    cells: number;
    agl: number;
    camY: number;
    groundY: number;
    /** drawn plants per species (dandelion, daisy, yarrow) */
    species: [number, number, number];
    /** nearest drawn plant per species (world x,y,z + squared distance) */
    nearest: { x: number; y: number; z: number; d2: number }[];
    /** instanced near-geometry heads drawn this frame (render/veg/
     * nearHeadSystem.ts): 0 while the `?nh` arm is off. */
    heads: number;
  };
}
