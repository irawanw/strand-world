/* rainSystem.ts - rain: falling streaks, wet ground, rings on the sea.
 * Purpose: one instanced mesh for the streaks plus the weather uniforms that the
 * terrain and the sea read. Nothing here simulates: a drop's position is a closed
 * form of (its seed, uTime), so the whole system costs one draw call and zero CPU
 * per frame, and a shot at a given step shows the same rain as any other run.
 * Inputs: the scene, the camera (only for the eye position the box follows), the
 * renderer (only for the drawing-buffer size, which converts the streak's pixel
 * width to world units), the world seed, and params.rainAmount - the ONE weather
 * knob this system reads (a pose, `?rain=`, or the GUI sets it). It reads U
 * (uTime, uWindDir, uWindSpeed, uKeyColor, uSkyColor), so it registers after
 * render/light.ts and render/wind.ts.
 * Outputs: one draw call (transparent, renderOrder 2 - after the sea at 1, so a
 * streak over open water blends over the surface it is falling into);
 * U.uRainAmount (intensity), U.uWet + U.uWetDarken (the ground blend in
 * lib/rain.glsl), U.uRainRings + U.uRainRingAmp (the sea's ripple lattice in
 * water.frag), and params.wetness for the shot report and the GUI readout.
 * Model: the streak box is eye-centred and follows the camera, which is what every
 * real-time rain does - the alternative (a fixed 180 m box the player walks out of)
 * shows the rain ending mid-field. Wetness is a first-order lag with an asymmetric
 * rate: the ground reaches full wetness in RAIN_V1.wetRiseS seconds of steady rain
 * and dries in wetDryS, so stopping the rain leaves the mud dark for a while, which
 * is the part that sells it.
 * Invariants: wetness never exceeds the rain amount that produced it (a drizzle
 * cannot puddle a field) and never jumps; dispose() removes the mesh and restores
 * every U slot it owns to 0, so a second App instance starts dry and clear.
 * How to change safely: the drop seeds come from core/rng.ts with the purpose tag
 * 'rain-drop' - changing the count changes which drops exist but never their
 * positions. The ring amplitude must stay PRE-MULTIPLIED by the amount, because
 * water.frag branches on it to keep a dry frame free. */
import * as THREE from 'three';
import { RAIN_V1 } from '../../config/rain';
import { hashString, rand } from '../../core/rng';
import type { Config } from '../../core/config';
import type { System } from '../../app/systems';
import type { Params } from '../../app/params';
import { U } from '../shared/uniforms';
import { resolveGlsl } from '../shared/glslIncludes';
import { hideFromSeaPass } from '../shared/seaPassHidden';
import rainVert from '../../shaders/rain.vert.glsl?raw';
import rainFrag from '../../shaders/rain.frag.glsl?raw';

/** Instances at the High/Medium presets; a low (shot) run takes 35 % of them. */
const QUALITY_LOW = 0.35;

/** Streak colour: the sky brightened by the key light. Water reflects the sky and
 * catches a specular hit from the sun, so streaks read as lit rather than grey, and
 * go red at sunset and near-black at night without a special case. */
const SKY_MIX = 0.6;
const KEY_MIX = 0.35;

const scratchSize = new THREE.Vector2();

/** The material's private slots, typed so update() needs no casts. */
interface StreakOwn {
  uBox: { value: THREE.Vector3 };
  uFallMps: { value: number };
  uStreakLenM: { value: number };
  uWidthPx: { value: number };
  uOpacity: { value: number };
  uViewport: { value: THREE.Vector2 };
  uStreakColor: { value: THREE.Color };
}

/** A unit quad, x across the streak and y along it; the vertex shader turns both
 * into a camera-facing ribbon, so no per-frame attribute upload exists. */
function makeStreakGeometry(drops: number, seed: number): THREE.InstancedBufferGeometry {
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), 3)
  );
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const seeds = new Float32Array(drops * 3);
  const tag = hashString('rain-drop');
  for (let i = 0; i < drops; i++) {
    seeds[i * 3] = rand(seed, tag, i, 0);
    seeds[i * 3 + 1] = rand(seed, tag, i, 1);
    seeds[i * 3 + 2] = rand(seed, tag, i, 2);
  }
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 3));
  geo.instanceCount = drops;
  return geo;
}

/** The material's private uniform slots (typed; see StreakOwn). */
function makeStreakOwn(): StreakOwn {
  return {
    uBox: { value: new THREE.Vector3(RAIN_V1.boxXm, RAIN_V1.boxYm, RAIN_V1.boxZm) },
    uFallMps: { value: RAIN_V1.fallMps },
    uStreakLenM: { value: RAIN_V1.fallMps * RAIN_V1.streakS },
    uWidthPx: { value: RAIN_V1.widthPx },
    uOpacity: { value: RAIN_V1.opacity },
    uViewport: { value: new THREE.Vector2(1, 1) },
    uStreakColor: { value: new THREE.Color(1, 1, 1) }
  };
}

/** The one weather knob, clamped to 0..1 (a pose or the GUI may overshoot). */
function rainAmount(params: Params): number {
  return Math.min(Math.max(params.rainAmount, 0), 1);
}

/** First-order wetness lag: rise at 1/wetRiseS, dry at 1/wetDryS. */
function advanceWet(wet: number, amount: number, dt: number): number {
  if (amount > wet) return Math.min(amount, wet + dt / RAIN_V1.wetRiseS);
  return Math.max(amount, wet - dt / RAIN_V1.wetDryS);
}

/** The ground/sea weather uniforms (the streak slots are applyStreakUniforms). */
function applyWeather(amount: number, wet: number): void {
  U.uRainAmount.value = amount;
  U.uWet.value = wet;
  U.uWetDarken.value = RAIN_V1.wetDarken;
  U.uRainRings.value.set(
    RAIN_V1.ringCellM,
    RAIN_V1.ringLifeS,
    RAIN_V1.ringMaxM,
    RAIN_V1.ringWidthM
  );
  U.uRainRingAmp.value = RAIN_V1.ringAmpM * amount;
}

/** Copy the static knobs, the live viewport and the lit streak colour. */
function applyStreakUniforms(own: StreakOwn, renderer: THREE.WebGLRenderer): void {
  own.uBox.value.set(RAIN_V1.boxXm, RAIN_V1.boxYm, RAIN_V1.boxZm);
  own.uFallMps.value = RAIN_V1.fallMps;
  own.uStreakLenM.value = RAIN_V1.fallMps * RAIN_V1.streakS;
  own.uWidthPx.value = RAIN_V1.widthPx;
  own.uOpacity.value = RAIN_V1.opacity;
  // the streak width is in SCREEN pixels, so it needs the real buffer size
  renderer.getDrawingBufferSize(scratchSize);
  own.uViewport.value.set(scratchSize.x, scratchSize.y);
  // streak = sky * SKY_MIX + key * KEY_MIX, linear light: lit by the same key
  // that shades the ground, so rain goes amber at sunset and near-black at night
  const key = U.uKeyColor.value;
  const sky = U.uSkyColor.value;
  own.uStreakColor.value.setRGB(
    sky.r * SKY_MIX + key.r * KEY_MIX,
    sky.g * SKY_MIX + key.g * KEY_MIX,
    sky.b * SKY_MIX + key.b * KEY_MIX
  );
}

export function createRainSystem(
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  renderer: THREE.WebGLRenderer,
  params: Params,
  config: Config
): System {
  const drops =
    config.quality === 'low'
      ? Math.round(RAIN_V1.drops * QUALITY_LOW)
      : RAIN_V1.drops;
  const geo = makeStreakGeometry(drops, config.seed);
  const own = makeStreakOwn();
  const mat = new THREE.ShaderMaterial({
    name: 'rain',
    vertexShader: resolveGlsl(rainVert),
    fragmentShader: resolveGlsl(rainFrag),
    uniforms: { ...U, ...own },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide
  });

  const mesh = new THREE.Mesh(geo, mat);
  // the box is built around cameraPosition in the shader, so the mesh itself never
  // moves and must never be culled (its bounding sphere would be a point at origin)
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = 2; // over the sea (1): a drop blends onto the surface it hits
  mesh.visible = false;
  scene.add(mesh);
  // Not part of the opaque scene the two offscreen sea passes want: the streak box is
  // built around the EYE, so in the mirrored camera it would paint drops under the
  // seabed, and at 0.35 a drop is sub-texel anyway (PF1b).
  hideFromSeaPass(mesh, 'subTexel');

  let wet = 0;
  /** hide-sweep: true while the bench prices the frame with
   * the streaks out of the scene draw; the uniforms keep their values either way. */
  let hidden = false;
  return {
    name: 'rain',
    benchHide(hide: boolean): void {
      hidden = hide;
      mesh.visible = !hide && rainAmount(params) > 0.001;
    },
    update(dt: number): void {
      const amount = rainAmount(params);
      wet = advanceWet(wet, amount, dt);
      applyWeather(amount, wet);
      params.wetness = wet;

      mesh.visible = !hidden && amount > 0.001;
      if (!mesh.visible) return;
      applyStreakUniforms(own, renderer);
    },
    dispose(): void {
      scene.remove(mesh);
      geo.dispose();
      mat.dispose();
      U.uRainAmount.value = 0;
      U.uRainRingAmp.value = 0;
      U.uWet.value = 0;
    }
  };
}
