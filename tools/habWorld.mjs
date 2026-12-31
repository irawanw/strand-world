/* habWorld.mjs - load the habitat tools' world once (docs/G13_HABITAT.md 4).
 *
 * Purpose: every habitat scout asks the same question - give me the shipped world
 * in Node, with no browser and no WebGL. `src/world` is pure data, so one vite
 * SSR server and the config files are enough. This is that loader, shared by
 * tools/hab_skirt.mjs and tools/hab_rockspot.mjs so the two cannot drift apart
 * about WHICH world they are describing.
 *
 * Inputs: a world seed (7 is the shot seed; every lab plot was measured with it).
 * Outputs: one object with the DEM height field (`field`) and the functions and
 * configs a scout reads: `queryAt`, `splatWeights`, `MaterialFields`,
 * `createRockScatter`, `forbDensityAt`, `skirtInfluence`, `skirtForbMul`,
 * `SCATTER_V1`, `FORBS_V1`, `WATER_V1`, `LOD_V1`, `LAB_PLOTS` and
 * `HABITAT_COMPOSITIONS` (a plot wears a composition by name, so a scout that
 * asks "what does this square look like under its rules" needs both).
 * Invariants: the server is closed before this resolves - the modules are already
 * instantiated, and a tool that leaves vite running never exits. Read-only: a
 * tool that wants to CHANGE the world passes its own config object into the
 * function it calls, exactly as the game does; nothing here mutates a config.
 * How to change safely: add a module here when two tools need it; keep one in its
 * own tool while only one does, so this stays the short list. */
import { loadField } from './demField.mjs';

export async function loadHabWorld(seed = 7) {
  const { field } = await loadField(seed);
  const { createServer } = await import('vite');
  const srv = await createServer({ server: { middlewareMode: true }, logLevel: 'silent' });
  const mod = (p) => srv.ssrLoadModule(p);
  const [
    splat,
    fieldsMod,
    flora,
    scatterCfg,
    waterCfg,
    forbs,
    forbsCfg,
    lod,
    labPlots,
    comps,
    skirt
  ] = await Promise.all([
      mod('/src/world/materials/splat.ts'),
      mod('/src/world/materials/fields.ts'),
      mod('/src/world/scatter/flora.ts'),
      mod('/src/config/scatter.ts'),
      mod('/src/config/water.ts'),
      mod('/src/world/scatter/forbs.ts'),
      mod('/src/config/forbs.ts'),
      mod('/src/config/terrain.ts'),
      mod('/src/config/habitat/labPlots.ts'),
      mod('/src/config/habitat/compositions/index.ts'),
      mod('/src/world/habitat/skirt.ts')
    ]);
  await srv.close();
  return {
    seed,
    field,
    queryAt: splat.queryAt,
    splatWeights: splat.splatWeights,
    MaterialFields: fieldsMod.MaterialFields,
    createRockScatter: flora.createRockScatter,
    forbDensityAt: forbs.forbDensityAt,
    SCATTER_V1: scatterCfg.SCATTER_V1,
    FORBS_V1: forbsCfg.FORBS_V1,
    WATER_V1: waterCfg.WATER_V1,
    LOD_V1: lod.LOD_V1,
    LAB_PLOTS: labPlots.LAB_PLOTS,
    HABITAT_COMPOSITIONS: comps.HABITAT_COMPOSITIONS,
    skirtInfluence: skirt.skirtInfluence,
    skirtForbMul: skirt.skirtForbMul
  };
}

/** The probe every scatter in the game is built from, at this seed. */
export function rockProbe(world) {
  return {
    height: world.field,
    fields: new world.MaterialFields(world.seed, world.field),
    seaLevelM: world.WATER_V1.seaLevelM
  };
}

/** The habitat RULE modules, loaded apart from the terrain ones.
 *
 * Why a second loader: `loadHabWorld` is what a terrain scout needs and nothing
 * else, and the rule modules are only useful to a tool that walks a composition
 * (tools/hab_roles.mjs). Keeping them apart also keeps the header rule above
 * honest - a tool that needs one module keeps it in its own file; two tools
 * sharing a module means it comes here. `habitatLab` is the config module the
 * game arms, so a rule tool measures what the game computes; importing it does
 * not arm it (its URL read is guarded by `typeof window`), so the tool arms it
 * on purpose and can also leave it closed and measure the shipped world. */
export async function loadHabitatRules() {
  const { createServer } = await import('vite');
  const srv = await createServer({ server: { middlewareMode: true }, logLevel: 'silent' });
  const mod = (p) => srv.ssrLoadModule(p);
  const [composition, habitat, record, fieldRecord, trail, rockIndex, flowerField, habitatLab, flowerCfg] =
    await Promise.all([
      mod('/src/world/habitat/composition.ts'),
      mod('/src/world/habitat/habitat.ts'),
      mod('/src/world/habitat/record.ts'),
      mod('/src/world/habitat/fieldRecord.ts'),
      mod('/src/world/habitat/trail.ts'),
      mod('/src/world/scatter/rockIndex.ts'),
      mod('/src/world/scatter/flowerField.ts'),
      mod('/src/config/habitatLab.ts'),
      mod('/src/config/flowerComposition.ts')
    ]);
  await srv.close();
  return {
    habitatScore: composition.habitatScore,
    habitatAt: habitat.habitatAt,
    sunTerm: habitat.sunTerm,
    colocateGain: record.colocateGain,
    NO_COLOCATION: record.NO_COLOCATION,
    fieldRecordAt: fieldRecord.fieldRecordAt,
    trailDistanceM: trail.trailDistanceM,
    createRockIndex: rockIndex.createRockIndex,
    flowerWeightsAt: flowerField.flowerWeightsAt,
    habitatLab,
    FLOWER_COMPOSITION_V1: flowerCfg.FLOWER_COMPOSITION_V1
  };
}
