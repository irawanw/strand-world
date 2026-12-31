/* labApi.ts - OAK3-N14: the window.__LAB surface the shot/strip/bench tools drive.
 * Purpose: keep main.ts under the 400-line cap and make the live-slider hooks directly callable
 *  from a script (one page load -> a 5-frame strip with no rebuild).
 * Inputs: typed callbacks and the built tree's stats; Outputs: globalThis.window.__LAB.
 * Invariants: info() reads the CURRENT uniforms, so a strip shows the live values, not the boot
 *  profile. How to change safely: add fields here and in bench/remote/treelab_live.mjs together. */
import type * as THREE from 'three';

export interface LabApiCtx {
  setView(name: string): void;
  views: readonly string[];
  setDensity(d: number): void;
  setWidth(w: number): void;
  setDay(doy: number): void;
  setSize(h: number): void;
  setAge(y: number): void;
  setSeed(s: number): void;
  setBackfill(on: boolean): void;
  setLod(level: string): void;
  step(dt: number): void; // ?clock=manual: advance exactly dt seconds and render one frame
  info(): Record<string, unknown>;
  gpuStats(): Record<string, unknown>;
  partTris(): { leaf: number; caster: number; meshes: number; wood: number; shell: number };
  lodVisible(): boolean[];
  setTreeVisible(on: boolean): void; // L3: the tree-hidden fixed-cost probe
  setCamera(x: number, y: number, z: number, tx?: number, ty?: number, tz?: number): void;
  setLook(x: number, y: number, z: number): void; // L7a review 3: aim the telephoto at the crown
  crownBox(): { cx: number; cy: number; cz: number; h: number; minY: number; maxY: number };
  hideUi(): void; // L7a review 3: the coverage plates must not include the settings panel
  setFov(deg: number): void; // L7a: telephoto coverage gate
  setOverride(level: string): void; // L4c: lock the tier for the A/B no-pop run
  setLambda(frac: number | null): void; // L7a F: force the continuous volume level (0..1 of floor)
  gpuReset(): void;
  setLeaves(on: boolean): void;
  programs(): Record<string, unknown>;
}

/** The crown's bbox centre + height in WORLD space (model pos x uTreeScale, then -sink), for
 *  the telephoto gate to aim at the crown instead of a fixed (0,6,0). Pure. */
export function crownBoxOf(items: readonly { p: readonly number[] }[], k: number, sink: number) {
  let y0 = Infinity, y1 = -Infinity, cx = 0, cz = 0;
  for (const l of items) { y0 = Math.min(y0, l.p[1]!); y1 = Math.max(y1, l.p[1]!); cx += l.p[0]!; cz += l.p[2]!; }
  const n = Math.max(1, items.length);
  return { cx: (cx / n) * k, cy: ((y0 + y1) / 2) * k - sink, cz: (cz / n) * k,
    h: Math.max(0.5, (y1 - y0) * k), minY: y0 * k - sink, maxY: y1 * k - sink };
}

export function publishLabApi(ctx: LabApiCtx): void {
  (window as unknown as { __LAB: unknown }).__LAB = { ready: true, ...ctx };
}

/** Fields that depend on live uniforms/geometry - assembled by main.ts, read by every tool. */
export interface LabInfoParts {
  current: string; H: number; trunkR: number; leaf: [number, number, number];
  tris: number; sink: number; bakeInfo: { workerMs: number; mainMs: number } | null;
  flare: { moved: number; baseRadiusM: number; flaredBaseRadiusM: number };
  leaf3d: { leaves: number; tris: number; verts: number; cards: number; cardH: number };
  barkUvMoved: number; lodKey: string; scLeafLod: { key(): string; macroTris(): number } | null;
  sc: unknown; // SCStage from scLines; only its reported fields are read here
  lodProbe: { info(): unknown };
  scLeafLodLevel?: Record<string, unknown> | null; // L7a review 2: floorLevel/growth for the coverage gate
  profileH: number; rowH: number; rowInternode: number; seasonDoy: number;
  density: number; width: number; sizeScale: number; birth: number; keptLeaves: number; visibleLeaves: number;
  shellVisible?: { visible: boolean; instances: number };
  shellW?: number;
  shellMinY: { shell: number; leaf: number; scale: number } | undefined;
  forestBudget?: { lod0: number; lod1: number; lod2: number };
  volume?: { lambda: number; kept: number; count: number; growth: number[] | undefined; floor: number | undefined;
    level: { floorLevel: number; growth: number[]; target: number; force: number | null; kept: number; lambda: number } | null } | null;
  backfill: { shells: number; tris: number } | null;
  treeGeoIndexCount: number; rankMin: number;
  stageReadyMs: number; firstFrameMs: number; heapMB: number;
}

interface ScShape { stats: unknown; tubes: unknown; bark: unknown; sotm: unknown;
  leaf: { items: unknown[]; eligibleShoots: number; leafShoots: number; maxPerShoot: number } | null }

export function labInfo(p: LabInfoParts): Record<string, unknown> {
  const sc = p.sc as ScShape;
  const leaf = sc.leaf;
  return {
    view: p.current, heightM: p.H, trunkRM: p.trunkR, leaf: p.leaf, tris: p.tris, sink: p.sink,
    bark: p.bakeInfo ? 'baked' : 'scan',
    bakeMs: p.bakeInfo?.workerMs ?? 0, bakeMainMs: p.bakeInfo?.mainMs ?? 0,
    flareMoved: p.flare.moved, baseR: p.flare.baseRadiusM, flaredBaseR: p.flare.flaredBaseRadiusM,
    mossPx: 512, // OAK_LAB_MOSS.bake.size - a constant, kept in info for the shot tools
    leaf3dLeaves: p.leaf3d.leaves, leaf3dTris: p.leaf3d.tris, leaf3dVerts: p.leaf3d.verts,
    leaf3dCards: p.leaf3d.cards, leaf3dCardH: p.leaf3d.cardH, barkUv: p.barkUvMoved,
    lod: p.scLeafLod?.key() || p.lodKey, sc: sc.stats, tubes: sc.tubes, scBark: sc.bark, sotm: sc.sotm,
    lodDecider: p.lodProbe.info(), levelInfo: p.scLeafLodLevel ?? null,
    sotmLeaf: leaf ? { ...leaf, items: undefined, macroTris: p.scLeafLod?.macroTris() ?? 0 } : undefined,
    profileH: p.profileH, rowH: p.rowH, rowInternode: p.rowInternode, seasonDoy: p.seasonDoy,
    visibleLeaves: p.visibleLeaves, backfill: p.backfill, shellVisible: p.shellVisible, shellW: p.shellW, shellMinY: p.shellMinY, forestBudget: p.forestBudget, volume: p.volume,
    // OAK3-N14/N14b: one build; kept count follows the uniform rank/birth cull.
    live: { density: p.density, width: p.width, sizeScale: p.sizeScale, birth: p.birth,
      buildCount: 1, keptLeaves: p.keptLeaves },
    shootStats: leaf ? { eligible: leaf.eligibleShoots, withLeaves: leaf.leafShoots,
      mean: +(leaf.items.length / Math.max(1, leaf.leafShoots)).toFixed(1), max: leaf.maxPerShoot } : undefined,
    lodTris: p.treeGeoIndexCount / 3, rankMin: p.rankMin,
    stageReadyMs: Math.round(p.stageReadyMs), firstFrameMs: Math.round(p.firstFrameMs), heapMB: p.heapMB
  };
}

/** LINK_STATUS of every program (TOOL TRAP 3: a rejected program draws nothing). */
export function labPrograms(renderer: THREE.WebGLRenderer): Record<string, unknown> {
  const gl = renderer.getContext();
  const progs = (renderer.info.programs ?? []) as unknown as { name?: string; program?: WebGLProgram }[];
  const failed = progs.filter((p) => p.program && !gl.getProgramParameter(p.program, gl.LINK_STATUS));
  return { total: progs.length, failed: failed.length, failedNames: failed.map((p) => String(p.name ?? '?')) };
}
