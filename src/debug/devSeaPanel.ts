/* devSeaPanel.ts - the `sea` folder of the debug panel (one section of the
 * split installDebug; see dev.ts for the panel's frame).
 * Purpose: every WATER_V1 knob that a shot A/B actually drags, in one place,
 * bound to the live config object - the sea's step copies these into the
 * uniforms every frame, so a drag shows on the next frame.
 * Inputs: the lil-gui root. Outputs: the folder tree (closed at the end).
 * Invariants: the dropdown for `passesContent` lists SEA_PASS_CONTENTS - the
 * same list `core/config.ts` validates `?seapass=` against, so the panel and a
 * shot URL can never disagree. `shoreWave.amplitudeM` at 0 is the kill switch
 * for the whole shore feature (every gate in lib/shore.glsl reads it), so this
 * panel doubles as the cost A/B.
 * How to change safely: knobs whose value is baked (grid vertices, bake
 * texels) take effect on the NEXT re-bake/rebuild, not live - say so in the
 * row comment. Do not fork WATER_V1 here; bind the live object. */
import type GUI from 'lil-gui';
import { WATER_V1 } from '../config/water';
import { SEA_PASS_CONTENTS } from '../config/waterPasses';
/** The sea STATE: the spectrum the wind blew, the mesh and damp, the bed tint. */
function seaState(water: ReturnType<GUI['addFolder']>): void {
  // The cost A/B of `?sea=0`: the quad and the FFT pipeline off, the shared
  // water slots still written, so the land looks exactly the same either way.
  water.add(WATER_V1, 'enabled').name('draw sea');
  water.add(WATER_V1, 'seaLevelM', -20, 20, 0.5).name('sea level m');
  water.add(WATER_V1.fft, 'fetchKm', 1, 900, 1).name('fetch km');
  water.add(WATER_V1.fft, 'gamma', 1, 12, 0.05).name('spectrum gamma');
  water.add(WATER_V1.fft, 'spreadBlend', 0, 1, 0.01).name('young/old spread');
  water.add(WATER_V1.fft, 'windSwell', 0, 1, 0.01).name('wind swell mix');
  water.add(WATER_V1.fft, 'swellWindSpeedMps', 0, 25, 0.1).name('swell wind m/s');
  water.add(WATER_V1.fft, 'swellDirectionDeg', -180, 180, 1).name('swell from deg');
  water.add(WATER_V1.fft, 'swellFetchKm', 1, 3000, 5).name('swell fetch km');
  water.add(WATER_V1.fft, 'waveScale', 0, 2, 0.01).name('wave height');
  water.add(WATER_V1.fft, 'swellScale', 0, 2, 0.01).name('swell height');
  water.add(WATER_V1.fft, 'choppiness', 0, 2, 0.01).name('choppiness');
  water.add(WATER_V1.fft, 'foamRecovery', 0, 2, 0.01).name('foam persist');
  water.add(WATER_V1.fft, 'shortWavesFade', 0, 0.2, 0.002).name('short fade');
  water.add(WATER_V1.fft, 'capillaryFade', 0, 0.2, 0.002).name('capillary fade');
  water.add(WATER_V1.fft, 'timeScale', 0, 4, 0.01).name('wave time');
  water.add(WATER_V1.fft, 'gustSteep', 0, 1, 0.01).name('gust steepens');
  water.add(WATER_V1.fft, 'mssFloor', 0.0005, 0.05, 0.0005).name('roughness floor');
  water.add(WATER_V1, 'specClamp', 2, 200, 1).name('spec clamp');
  water.add(WATER_V1, 'roughSkyMix', 0, 8, 0.1).name('rough sky');
  // The wave mesh and the shallow-water damp. `depth.*` are live for the NEXT
  // re-bake (the window only changes when the camera moves past `rebakeM`),
  // which is why dragging them shows up a step later than the rest here.
  water.add(WATER_V1.grid, 'coarseFromM', 10, 400, 5).name('coarse grid from m');
  water.add(WATER_V1.grid, 'ringScaleM', 0.5, 20, 0.5).name('ring scale m');
  water.add(WATER_V1.waveDamp, 'swellFullDepthM', 2, 60, 1).name('swell depth m');
  water.add(WATER_V1.waveDamp, 'chopShallow', 0, 1, 0.01).name('shallow chop');
  water.add(WATER_V1.depth, 'texelN', 64, 512, 64).name('depth texels');
  water.add(WATER_V1.depth, 'extentM', 512, 8192, 256).name('depth extent m');
  water.add(WATER_V1.depth, 'rebakeM', 50, 2000, 50).name('depth rebake m');
  water.add(WATER_V1.fft, 'framesPerUpdate', 1, 8, 1).name('frames/update');
  water.add(WATER_V1.fft, 'reSpectrumMinMps', 0.05, 3, 0.05).name('re-bake m/s');
  water.add(WATER_V1, 'underwaterAbsorb', 0.02, 2, 0.01).name('bed tint 1/m');
  water.add(WATER_V1, 'bedLight', 0, 1.5, 0.01).name('bed light');
}

/** The interface folder, optics half: absorption, scatter, foam, SSS, surface.
 * The triples get a getter/setter row per channel (lil-gui only edits plain
 * numbers) that writes back into WATER_V1, not a copy. */
function seaOptics(iface: ReturnType<GUI['addFolder']>): void {
  const channel = (
    obj: object,
    key: string,
    labels: [string, string, string],
    min: number,
    max: number,
    step: number
  ): void => {
    const tuple = (obj as unknown as Record<string, [number, number, number]>)[key]!;
    labels.forEach((label, i) => {
      iface
        .add(
          {
            get v(): number {
              return tuple[i]!;
            },
            set v(x: number) {
              tuple[i] = x;
            }
          },
          'v',
          min,
          max,
          step
        )
        .name(label);
    });
  };
  channel(WATER_V1.optics, 'absorption', ['absorb r 1/m', 'absorb g 1/m', 'absorb b 1/m'], 0, 1.5, 0.001);
  channel(WATER_V1.optics, 'scatterColor', ['scatter r', 'scatter g', 'scatter b'], 0, 0.5, 0.005);
  channel(WATER_V1.optics, 'foamTint', ['foam r', 'foam g', 'foam b'], 0, 1, 0.01);
  iface.add(WATER_V1.sss, 'peak', 0, 8, 0.05).name('sss crest');
  iface.add(WATER_V1.sss, 'view', 0, 1, 0.01).name('sss view');
  iface.add(WATER_V1.sss, 'diffuse', 0, 1, 0.01).name('sss diffuse');
  iface.add(WATER_V1.foam, 'jacBias', 0, 0.5, 0.005).name('foam jac bias');
  iface.add(WATER_V1.foam, 'jacScale', 0.2, 4, 0.05).name('foam jac scale');
  iface.add(WATER_V1.foam, 'contactBandM', 0.05, 3, 0.05).name('foam contact m');
  iface.add(WATER_V1.foam, 'brightness', 0, 2, 0.01).name('foam bright');
  iface.add(WATER_V1.surface, 'baseRoughness', 0, 0.3, 0.005).name('roughness floor');
  iface.add(WATER_V1.surface, 'refraction', 0, 0.3, 0.005).name('refract bend');
  iface.add(WATER_V1.surface, 'reflectionDistort', 0, 0.3, 0.005).name('reflect distort');
}

/** The interface folder, passes half: what the offscreen buffers draw is their
 * cost, so it is a live dropdown - `full` (no scatter, dome rasterised),
 * `opaqueOnly` (rocks + trees + palms, no dome), `bare` (terrain only). Same
 * slot as `?seapass=`, so a live tweak and a bench run agree. */
function seaPasses(iface: ReturnType<GUI['addFolder']>): void {
  iface.add(WATER_V1.refraction, 'enabled').name('refraction pass');
  iface.add(WATER_V1.refraction, 'scale', 0.25, 1, 0.05).name('refraction px');
  iface.add(WATER_V1.reflection, 'enabled').name('reflection pass');
  iface.add(WATER_V1.reflection, 'scale', 0.25, 1, 0.05).name('reflection px');
  iface.add(WATER_V1, 'passesAlternate').name('passes take turns');
  iface.add(WATER_V1, 'passesContent', [...SEA_PASS_CONTENTS]).name('pass content');
  // How much of the scatter the MIRROR draws. 0 is "hills only", 600 is the
  // whole packed ring, which costs ~10 ms of GPU for pixels the pass cannot
  // resolve.
  iface.add(WATER_V1, 'passesScatterReachM', 0, 600, 10).name('mirror scatter m');
  // How near real water must be for each half of the sea to cost anything. Both
  // are read every frame, so a drag shows up at once; the ring ladder's cap
  // (`grid.waveOuterM`) is baked into the vertices and has no knob.
  iface.add(WATER_V1, 'passesRangeM', 0, 1500, 10).name('pass water range m');
  iface.add(WATER_V1.grid, 'cullRangeM', 100, 6000, 50).name('sea cull range m');
  iface.add(WATER_V1.grid, 'edgeKeepM', 0, 8000, 100).name('sea at world edge m');
  iface.add(WATER_V1, 'glint', 0, 3, 0.05).name('glitter');
  // The seabed's light net: off at night and with the sea off, so the pass
  // itself is a switch here, not only the `caustics: 0` of a bench run.
  iface.add(WATER_V1.caustics, 'enabled').name('caustic pass');
  iface.add(WATER_V1.caustics, 'gain', 0, 1, 0.01).name('caustic gain');
  iface.add(WATER_V1, 'debug', 0, 10, 1).name('sea debug view');
}

/** The shore folders: the sand band, the damp strip and the foam line the
 * TERRAIN paints, plus the vertex shore clamp that stops a coarse node
 * standing in the sea. They are two vec4 packs and one vec3 in `U`, so a drag
 * here moves the beach, the grass edge and the rock edge together (the CPU
 * scatter re-reads them on the next resample). The sine swash knobs are gone:
 * the line's timing comes from the shore field, i.e. from the wave folder.
 * The bake knobs are not live pixels: texels/extent/gate take effect on the
 * next re-bake. */
function seaShore(water: ReturnType<GUI['addFolder']>): void {
  const shore = water.addFolder('shore (beach)');
  shore.add(WATER_V1.shore, 'sandFootM', 0, 6, 0.1).name('sand from m');
  shore.add(WATER_V1.shore, 'sandTopM', 1, 20, 0.5).name('sand to m');
  shore.add(WATER_V1.shore, 'sandEdgeJitterM', 0, 4, 0.1).name('edge jitter m');
  shore.add(WATER_V1.shore, 'slopeFoot', 0, 0.8, 0.01).name('flat from');
  shore.add(WATER_V1.shore, 'slopeTop', 0.05, 1, 0.01).name('flat to');
  shore.add(WATER_V1.shore, 'wetDepthM', 0, 3, 0.05).name('damp depth m');
  shore.add(WATER_V1.shore, 'wetAlbedo', 0.2, 1, 0.01).name('wet dark');
  shore.add(WATER_V1.shore, 'wetRough', 0, 1, 0.01).name('wet rough');
  shore.add(WATER_V1.shore, 'filmRough', 0, 1, 0.01).name('film rough');
  shore.add(WATER_V1.shore, 'wetSheen', 0, 2, 0.05).name('wet sheen');
  shore.add(WATER_V1.shore, 'foamStrength', 0, 1, 0.01).name('foam');
  shore.add(WATER_V1.shore, 'foamMaxM', 0, 2, 0.05).name('foam to m');
  shore.add(WATER_V1.shore, 'vegFootM', 0, 6, 0.1).name('veg from m');
  shore.add(WATER_V1.shore, 'vegTopM', 0.5, 12, 0.1).name('veg to m');
  shore.add(WATER_V1.shore, 'sandDesat', 0, 1, 0.01).name('sand desat');
  shore.add(WATER_V1.shore, 'lodClampFromM', 0, 2, 0.05).name('lod clamp from m');
  shore.add(WATER_V1.shore, 'lodClampToM', 0.1, 6, 0.05).name('lod clamp to m');
  shore.close();
  // The shore WAVE: the one train the breakers in the water and the swash on
  // the sand both run on. Amplitude 0 is the kill switch for the whole feature.
  const swave = water.addFolder('shore wave');
  swave.add(WATER_V1.shoreWave, 'amplitudeM', 0, 3, 0.05).name('amp m');
  swave.add(WATER_V1.shoreWave, 'wavelengthM', 8, 120, 1).name('wavelength m');
  swave.add(WATER_V1.shoreWave, 'speed', 0.2, 2, 0.05).name('speed');
  swave.add(WATER_V1.shoreWave, 'steepness', 0, 2, 0.05).name('steepness');
  swave.add(WATER_V1.shoreMap, 'texelN', 128, 1024, 128).name('texels');
  swave.add(WATER_V1.shoreMap, 'extentM', 1024, 4096, 128).name('window m');
  swave.add(WATER_V1.shoreMap, 'rebakeM', 100, 2000, 50).name('rebake m');
  swave.add(WATER_V1.shoreMap, 'fadeS', 0, 6, 0.1).name('fade s');
  swave.add(WATER_V1.shoreMap, 'coastDepthM', -20, 0, 0.5).name('coast gate m');
  swave.close();
}

/** Build the whole `sea` folder tree (and close it). */
export function installSeaPanel(gui: GUI): void {
  const water = gui.addFolder('sea (FFT spectrum)');
  seaState(water);
  const iface = water.addFolder('interface');
  seaOptics(iface);
  seaPasses(iface);
  seaShore(water);
  water.close();
}
