/* drawWhenBuilt.ts - a new object is drawn once its shader exists; until then the picture goes on without it.
 * Purpose: three.js builds an object's shader inside its first draw, in one go: up to 4 s of a frozen page for the sea,
 *   14 s for the first picture of the world. Here the same build is cut into its own steps, a few ms of them a frame.
 * Inputs: the renderer, the scene the player sees (every other scene - baked pictures, masks - must be drawn in the
 *   call that asks for it and is left alone), `hurry` while the loading screen covers the page.
 * Outputs: installDrawWhenBuilt -> BuildGate { hurry, beginFrame, waiting }.
 *   An object left out of a picture gets userData.skipped (veg/pt/ptStand.ts counts real draws by it).
 *   wasDrawn(object): it was in the last picture it was asked for, so what it replaces may go.
 * Method: the steps of NodeBuilder.build() (setup, analyze, generate for each shader stage), run from inside the draw
 *   call, so a step sees the renderer in the state a whole build would. The finished state goes where three.js looks
 *   for it. Then the pipeline is made without waiting for it (createRenderPipelineAsync).
 * Invariants: one build at a time; one whose object left the picture is put aside. The same shader text as without
 *   this file. A build that throws is left to three.js, which reports it.
 * How to change safely: on a three upgrade compare steps() with NodeBuilder.build and NodeManager.getForRender; when a
 *   private name is missing nothing is installed. */

interface FlowNode { build(b: Builder): unknown }
interface Builder {
  prebuild(): void;
  context: { position?: { isNode?: boolean } };
  flowNodes: Record<string, FlowNode[]>;
  setBuildStage(s: string | null): void;
  setShaderStage(s: string | null): void;
  flowNode(n: FlowNode): void;
  flowNodeFromShaderStage(stage: string, n: unknown): void;
  buildCode(): void;
  isUnfilterable(texture: unknown): boolean;
  getUniformFromNode(n: { value: { isTexture?: boolean } }, ...rest: unknown[]): unknown;
  buildUpdateNodes(): void;
}
interface RenderObject { initialCacheKey: number; material: unknown; drawRange: unknown; group: unknown; _nodeBuilderState: unknown }
interface Nodes {
  nodeBuilderCache: Map<number, unknown>;
  _createNodeBuilder(ro: RenderObject, material: unknown): Builder;
  _createNodeBuilderState(b: Builder): unknown;
  updateForRender(ro: RenderObject): void;
  getForRenderAsync(ro: RenderObject): Promise<unknown>;
}
interface Drawn { userData: Record<string, unknown>; count?: number; geometry: { drawRange: unknown; instanceCount?: number } }
type Draw = (object: Drawn, material: unknown, scene: object, camera: unknown, lights: unknown,
  group: unknown, clipping: unknown, passId?: string) => void;
let installed = false;
export const wasDrawn = (o: { userData: Record<string, unknown> }): boolean => !installed || o.userData.missing === false;

interface Inner {
  backend: { get(pipeline: unknown): { pipeline?: unknown } };
  _renderObjectDirect: Draw;
  _currentRenderContext: unknown;
  _currentRenderBundle: unknown;
  _nodes: Nodes;
  _objects: { get(...a: unknown[]): RenderObject };
  _geometries: { updateForRender(ro: RenderObject): void };
  _bindings: { updateForRender(ro: RenderObject): void };
  _pipelines: { get(ro: RenderObject): { pipeline?: unknown }; getForRender(ro: RenderObject, promises: Promise<unknown>[]): void };
}

export interface BuildGate {
  /** True behind the loading screen: longer steps, fewer frames. */
  hurry: boolean;
  /** Call it before a frame's first draw. */
  beginFrame(): void;
  /** Shaders first asked for after this call are late: not waited for, and built after the others. */
  closeList(): void;
  /** Objects with something to show, not late, that the last frame went without. */
  waiting(): number;
}

/** Work in one frame before the next step has to wait, ms. */
const FRAME_MS = 5, HURRY_MS = 250, LONG_MS = 40;
const BUILD_STAGES = ['setup', 'analyze', 'generate'], SHADER_STAGES = ['fragment', 'vertex', 'compute'];

function* steps(b: Builder): Generator<void> {
  b.prebuild();
  for (const stage of BUILD_STAGES) for (const shader of SHADER_STAGES) {
    b.setBuildStage(stage);
    if (shader === SHADER_STAGES[0] && b.context.position?.isNode) b.flowNodeFromShaderStage('vertex', b.context.position);
    b.setShaderStage(shader);
    for (const node of b.flowNodes[shader]!) if (stage === 'generate') b.flowNode(node); else node.build(b);
    yield;
  }
  b.setBuildStage(null);
  b.setShaderStage(null);
  b.buildCode();
  b.buildUpdateNodes();
}
/** A build that lasts frames can see a texture swapped under it (a first picture for the real one). Whether a texture
 *  gets a sampler is asked twice, for the binding and for the shader text: if the answer changed, build again. */
function* build(make: () => Builder): Generator<void, Builder> {
  for (;;) {
    const b = make(), was = new Map<{ value: unknown }, boolean>(), uniform = b.getUniformFromNode;
    b.getUniformFromNode = function noted(n, ...rest): unknown {
      if (n.value?.isTexture && !was.has(n)) was.set(n, b.isUnfilterable(n.value));
      return uniform.call(b, n, ...rest);
    };
    yield* steps(b);
    if ([...was].every(([n, u]) => b.isUnfilterable(n.value) === u)) return b;
  }
}

export function installDrawWhenBuilt(renderer: unknown, seen: object): BuildGate {
  const r = renderer as Inner, draw = r._renderObjectDirect, nodes = r._nodes as Nodes | undefined;
  let skipped = 0, before = 0, spent = 0, turn: number | null = null, asks = false, closed = false;
  const listed = new Set<number>();
  const gate: BuildGate = { hurry: true, waiting: () => before, closeList: () => { closed = true; },
    beginFrame: () => { before = skipped; skipped = 0; spent = 0; if (!asks) turn = null; asks = false; } };
  if (typeof draw !== 'function' || !nodes?.nodeBuilderCache || typeof nodes._createNodeBuilder !== 'function'
    || typeof nodes._createNodeBuilderState !== 'function') return gate;
  installed = true;
  const leaveOut = (o: Drawn): void => { o.userData.skipped = true; o.userData.missing = true; };
  /** Begun builds, and the one worked on; another takes over when nobody asked for it during a frame. */
  const begun = new Map<number, Generator<void, Builder>>();
  const broken = new Set<number>(), asked = new WeakSet<RenderObject>();

  // three's own compileAsync (the warm-up of plants nobody has met yet) comes through here too, or two builds of one
  // shader would mix their bindings; between its steps the page draws on
  const whole = nodes.getForRenderAsync;
  nodes.getForRenderAsync = async function buildBetweenFrames(ro: RenderObject): Promise<unknown> {
    while (!built(ro)) await new Promise((ok) => requestAnimationFrame(ok));
    return whole.call(nodes, ro);
  };

  /** One step can take half a second: as long again goes by without building, or frames would crawl for the whole while. */
  let rested = 0;
  const rest = (t0: number): void => { const now = performance.now(); spent += now - t0; if (now - t0 > LONG_MS) rested = 2 * now - t0; };
  /** True once the shader of `ro` is built. */
  const built = (ro: RenderObject): boolean => {
    const key = ro.initialCacheKey, cache = nodes.nodeBuilderCache, most = gate.hurry ? HURRY_MS : FRAME_MS;
    if (ro._nodeBuilderState || cache.has(key) || broken.has(key)) return true;
    if (key === turn) asks = true;
    if (spent >= most || (turn !== null && turn !== key)) return false;
    const t0 = performance.now();
    if (!gate.hurry && t0 < rested) return false;
    turn = key; asks = true;
    try {
      let job = begun.get(key), step: IteratorResult<void, Builder>;
      if (!job) begun.set(key, job = build(() => nodes._createNodeBuilder(ro, ro.material)));
      while (!(step = job.next()).done) if (spent + performance.now() - t0 >= most) { rest(t0); return false; }
      cache.set(key, nodes._createNodeBuilderState(step.value));
    } catch { broken.add(key); }
    begun.delete(key);
    turn = null;
    rest(t0);
    return true;
  };

  r._renderObjectDirect = function drawWhenBuilt(object, material, scene, camera, lights, group, clipping, passId): void {
    if (scene === seen && r._currentRenderBundle === null) {
      const ro = r._objects.get(object, material, scene, camera, lights, r._currentRenderContext, clipping, passId);
      const key = ro.initialCacheKey;
      if (!closed) listed.add(key);
      // empty tiers and late comers have their turn when nothing else is missing
      const second = !listed.has(key) || (object.count ?? object.geometry.instanceCount ?? 1) === 0;
      if (second && before > 0 && !ro._nodeBuilderState && turn !== key && !nodes.nodeBuilderCache.has(key)) { leaveOut(object); return; }
      if (!built(ro)) { if (!second) skipped++; leaveOut(object); return; }
      if (!asked.has(ro)) {
        asked.add(ro);
        if (!r._pipelines.get(ro).pipeline && !broken.has(key)) {
          ro.drawRange = object.geometry.drawRange; ro.group = group;
          r._geometries.updateForRender(ro); nodes.updateForRender(ro); r._bindings.updateForRender(ro);
          r._pipelines.getForRender(ro, []);
        }
      }
      const made = r._pipelines.get(ro).pipeline;
      object.userData.missing = made !== undefined && r.backend.get(made).pipeline === undefined;
    }
    draw.call(r, object, material, scene, camera, lights, group, clipping, passId);
  };
  return gate;
}
