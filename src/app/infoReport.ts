/* infoReport.ts - `__STRAND.info()`: everything a harness or the HUD reads
 * about the running frame, in one flat record.
 *
 * Grouped by what it answers: frame/draw counts, GPU timing, terrain stream,
 * and world/system state (each system writes its own block in params). Keys are
 * the harness contract (golden.mjs waits on tiles/scatter/grass/bush/tree/palm
 * `nearDone`, the bench reads gpu/cpuFrameMs) - extend, never rename. */
import type * as THREE from 'three';
import { formatFetchBands } from '../render/materials/groundCost';
import { linkCensusReport } from '../render/linkCensus';
import { triangleCensus } from '../debug/triCensus';
import { U } from '../render/shared/uniforms';
import { textureNodeFastStats } from '../render/tsl/textureNodeFastUpdate';
import { appSplitReport } from '../debug/appSplit';
import type { App } from './App';

type Info = Record<string, unknown>;

/** What was drawn and how fast the CPU submitted it. */
function frameInfo(app: App): Info {
  const f = app.frameStats;
  return {
    seed: app.config.seed,
    quality: app.config.quality,
    pose: app.pose,
    calls: f.calls,
    triangles: f.triangles,
    // main-pass triangles per object: `triangles` counts the sea's two extra
    // scene passes too, so the 6 M budget check uses this one
    tris: triangleCensus(app.scene),
    frame: f.frame,
    simSteps: app.clock.steps,
    // one per app frame: the number harnesses wait on (frame counts sea passes)
    appFrames: f.appFrames,
    cpuFrameMs: +f.cpuFrameMs.toFixed(2),
    cpuRenderMs: +f.cpuRenderMs.toFixed(2),
    // programs compiled after the boot preload (gate: 0) and their keys
    programsAfterBoot: app.programs.afterBoot.count,
    programsAfterBootKeys: app.programs.afterBoot.keys,
    linkCensus: linkCensusReport(),
    steps: app.clock.steps,
    slowFrames: app.prof.slowest()
  };
}

/** GPU ms per segment, and why the table may be empty. */
function gpuInfo(app: App): Info {
  const t = app.timer;
  return {
    gpu: t?.average() ?? {},
    // 'off' (no timer), 'unsupported' (no timer extension) or 'ok'
    gpuTimer: t === null ? 'off' : t.available ? 'ok' : 'unsupported',
    gpuTimerLost: t?.lostQueries() ?? 0,
    gpuTimerOutstanding: t?.outstanding() ?? 0,
    gpuBackend: {
      requested: app.config.gpu,
      actual: app.backend,
      timing: app.backend === 'webgpu' ? 'webgpu_timestamp' : 'ext_disjoint_timer_query'
    },
    // without float-linear the height tiles fall back to NEAREST (plates)
    ext: {
      floatLinear:
        app.backend === 'webgl'
          ? (app.renderer as THREE.WebGLRenderer).extensions.has('OES_texture_float_linear')
          : true
    }
  };
}

/** The terrain stream and its diagnostics (only the terrain system answers). */
function terrainInfo(app: App): Info {
  const p = app.params;
  return {
    lodStats: p.lodStats,
    pending: p.pendingUploads,
    uploadMs: +p.uploadMs.toFixed(2),
    uploaded: p.uploaded,
    uploadMsMax: +p.uploadMsMax.toFixed(2),
    holes: p.holes,
    inFlight: p.inFlight,
    heightErr: p.heightErrorM,
    resident: p.resident,
    frontier: p.frontier,
    drawn: p.drawn,
    tiles: app.systems.map((s) => s.streamStats?.()).find(Boolean) ?? null,
    nodes: app.systems.flatMap((s) => s.nodes?.() ?? []),
    seam: app.systems.map((s) => s.seamStats?.()).find(Boolean) ?? null,
    alias: app.systems.map((s) => s.aliasStats?.()).find(Boolean) ?? null,
    macroMs: p.macroMs,
    macroReady: p.macroReady,
    mat: p.mat,
    gpuLayout: p.gpuLayout,
    // the ground pass's texture-fetch budget, counted from config (groundCost.ts)
    groundFetch: formatFetchBands(),
    fieldMs: p.fieldMs,
    fieldReady: p.fieldReady
  };
}

/** Camera, weather and every content system's own block. */
function worldInfo(app: App): Info {
  const p = app.params;
  const cam = app.camera;
  return {
    camX: cam.position.x,
    camY: cam.position.y,
    camZ: cam.position.z,
    // the LIVE camera angles (`?pan=` turns the camera, not the pose)
    camYawRad: cam.rotation.y,
    camPitchRad: cam.rotation.x,
    player: p.player,
    wind: p.wind,
    ocean: p.ocean,
    seaMesh: p.seaMesh,
    // the live sea occlusion verdict (waterSurface.seaHidden); null when the
    // sea system is absent. The seam gate's sea-pop check reads this (11-06).
    seaHidden:
      app.systems.map((s) => (s as { seaHidden?: () => boolean }).seaHidden?.())
        .find((v) => v !== undefined) ?? null,
    // S1: the mirror's world->UV transform, for the planar-seam diagnosis.
    seaMirror:
      app.systems.map((s) => (s as { mirrorInfo?: () => Record<string, unknown> }).mirrorInfo?.())
        .find((v) => v !== undefined) ?? null,
    cloudShadow: p.cloudShadow,
    cloudBank: p.cloudBank,
    cloudMs: p.cloudMs,
    rain: p.rainAmount,
    wetness: p.wetness,
    scatter: p.scatter,
    grass: p.grass,
    grassNear: p.grassNear,
    forb: p.forb,
    // R0.4: the macro state the renderer was handed this frame (1 crouched, 0 standing)
    macro: U.uRealMacro.value,
    bush: p.bush,
    tree: p.tree,
    palm: p.palm
  };
}

export function infoReport(app: App): Info {
  return { ...frameInfo(app), ...gpuInfo(app), ...terrainInfo(app), ...worldInfo(app),
    ...textureNodeFastStats(), split: appSplitReport() };
}
