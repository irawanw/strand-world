/* main.ts - entry point. Stays thin (AGENTS.md): config -> elevation window -> App
 * -> debug UI. All behavior lives in app/App.ts, app/systems.ts, debug/dev.ts. */
import { pageSearch } from './core/pageSearch';
import { parseConfig } from './core/config';
import { App } from './app/App';
import { dropStartQuery } from './app/cleanUrl';
import { loadDem } from './app/loadDem';
import { attachLoadingScreen } from './app/loading';
import { installDebug } from './debug/dev';
import { installHud } from './debug/hud';
import { installGlobe } from './ui/globe/globeMap';
import { installSoundButton } from './ui/soundButton';
import { AudioSystem } from './audio/audioSystem';
import { createTraveller } from './app/travel';
import { applyDetailRings, setGrassBladeMaxM, DETAIL_RINGS } from './config/detailRings';
import { startEarly } from './core/early';
import { loadMaterialArrays } from './render/materials/materialArrays';
import { loadRockAssets } from './render/scatter/rockAssets';
import { loadCells } from './render/clouds/lab/cloudLabCells';
import { GRASS_V1 } from './config/grass';
import { syncDetailUniforms } from './render/terrain/cutsUniform';
import { applyHorizonRuleFlowers } from './lod/horizonRule';
import { FORBS_V1 } from './config/forbs';
import { NEAR_HEAD_V1 } from './config/forbNearHead';
import { NEAR_HEAD_DANDELION_V1 } from './config/forbNearHeadDandelion';
import { NEAR_HEAD_YARROW_V1 } from './config/forbNearHeadYarrow';
import { NEAR_HEAD_POPPY_V1 } from './config/forbNearHeadPoppy';

const config = parseConfig(pageSearch());
if (config.detailM !== null) applyDetailRings(config.detailM, syncDetailUniforms);
// PT.11 level 0 (?g11g0=1, or the ?g11=1 master): the blade field ends at 30 m
// (fadeM 10) - level 1 tufts take over from 20 m. Direct write like ?gBladeM
// below (a rings re-apply would rewrite the texture-detail rings too), and
// gThin 0.5 comes from configArms. Widths are never touched.
if (config.g11g0) {
  for (const kind of [GRASS_V1.grass, GRASS_V1.moss]) {
    kind.farM = 30;
    kind.fadeM = 10;
  }
}
// PT.10h ARM B: ?gBladeM=<m> pushes the blade farM to <m> (cap raised for any
// later ring re-apply; the grass/moss kinds' farM+fadeM written directly -
// a full applyDetailRings rewrite would also move the texture-detail rings
// and confound the arm). Bench arm only; blade width never changes.
const gBladeM = Number(new URLSearchParams(pageSearch()).get('gBladeM') ?? 0);
if (Number.isFinite(gBladeM) && gBladeM > 0) {
  setGrassBladeMaxM(gBladeM);
  const farM = Math.min(DETAIL_RINGS.ringM, gBladeM);
  for (const kind of [GRASS_V1.grass, GRASS_V1.moss]) {
    kind.farM = farM;
    kind.fadeM = 0.25 * farM;
  }
}
// `?hz=1` only: the horizon-rule POC's one-head-form flowers (lod/horizonRule.ts)
applyHorizonRuleFlowers(FORBS_V1.fade.farM, [NEAR_HEAD_V1, NEAR_HEAD_DANDELION_V1, NEAR_HEAD_YARROW_V1, NEAR_HEAD_POPPY_V1]);
// the DEM: the elevation window must be decoded before any worker pool exists, so
// the entry point waits once - a ~2 MB same-origin fetch plus an integer decode,
// ~10 ms locally, well inside the 8 s first-frame budget.
// The loading bar's worker comes up in the same wait: boot blocks the page right after.
const opening = loadDem();
startEarly('materials', loadMaterialArrays);
startEarly('rocks', loadRockAssets);
startEarly('cloudCells', loadCells);
const [dem] = await Promise.all([opening, attachLoadingScreen(document.body).running]);
// `App.create` is async because the WebGPU renderer needs `await init()`; the
// WebGL path just resolves immediately.
const app = await App.create(config, dem);
void app.ready.then(() => setTimeout(dropStartQuery, 2000));
installDebug(app, config);
// the always-visible perf line + Key C report; it gates on
// config.debug itself, same contract as installDebug's panel.
installHud(app, config);
const sound = app.systems.find((s) => s instanceof AudioSystem);
if (sound) void app.ready.then(() => installSoundButton(sound));
// the start globe: only where the ground has a place on Earth
if (app.dem) void app.ready.then(() => { const t = createTraveller(app); installGlobe(t.where, t.go); });
