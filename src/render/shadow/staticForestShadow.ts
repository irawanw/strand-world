/* staticForestShadow.ts - R8b: ONE sun shadow map for the 100 stationary stand trees.
 * Purpose: the stand never moves, so drawing every crown into the per-frame cascades is
 * wasteful. Draw all stand casters once into a 4096 ortho map fitted to the stand and redraw
 * only when the sun direction changes; feed that map to forestShadowTsl, which terrain
 * already multiplies into its key light, and which grass also multiplies in R8b.
 * Inputs: static casters registered by sotmOakSystem (wood + every crown bucket), scene,
 * renderer, U.uSunDir. Outputs: one DepthTexture + its VP in forestShadowTsl.
 * Invariants: caster meshes are drawn on layer 31 only (no terrain/rock duplication);
 * materials are the cached depth twins, swapped and restored around the one pass; wind sway
 * is intentionally absent from this map (accepted playbook rule). No per-frame tree pass.
 * How to change safely: keep the PCF/bias in forestShadowTsl, not here. */
import { pageSearch } from '../../core/pageSearch';
import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import type { System } from '../../app/systems';
import { FOREST_WALK_LAB } from '../../config/forestWalkLab';
import { U } from '../shared/uniforms';
import { positionWorld } from 'three/tsl';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { Fn, float, vec4 } from 'three/tsl';
import { forestShadeMap } from './forestShadeMap';
import { createHeightField } from '../../world/height/createField';
import type { DemSource } from '../../world/dem/demMap';
import { forestShadowTsl } from '../rtHybrid/forestShadowShare';
import { lightBasis } from './cascadeFit';
import { staticCastersFor } from './shadowCasters';

const LAYER = 31;
const SIZE = 4096;
const HALF_M = 55; // 34 m stand half-side + crown radius + sun-angle margin
const SHADE_PX = 2048;

/** One caster's saved material during the pass. */
interface Saved { mesh: THREE.Mesh; material: THREE.Material | THREE.Material[] }

interface BakeKit { scene: THREE.Scene; target: THREE.WebGLRenderTarget; cam: THREE.OrthographicCamera }
function makeBakeKit(renderer: THREE.WebGLRenderer | WebGPURenderer,
  ground: ReturnType<typeof createHeightField>, centre: THREE.Vector3,
  bakeMat: MeshBasicNodeMaterial): BakeKit {
  // One flat plane covering the stand XZ; its colour is the static sun term at that world point.
  const bakeScene = new THREE.Scene();
  const bakeTarget = new THREE.WebGLRenderTarget(SHADE_PX, SHADE_PX, {
    depthBuffer: false, stencilBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter
  });
  // Real ground, displaced on the CPU: the stand sits on a hillside at y 20-40 m.
  const seg = 256;
  const geo = new THREE.PlaneGeometry(HALF_M * 2, HALF_M * 2, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  let minH = Infinity, maxH = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    const x = centre.x + pos.getX(i), z = centre.z + pos.getZ(i), y = ground.heightAt(x, z);
    pos.setXYZ(i, x, y, z);
    if (y < minH) minH = y;
    if (y > maxH) maxH = y;
  }
  geo.computeBoundingSphere();
  centre.y = ground.heightAt(centre.x, centre.z);
  const bakePlane = new THREE.Mesh(geo, bakeMat);
  bakePlane.frustumCulled = false;
  bakeScene.add(bakePlane);
  const topCam = new THREE.OrthographicCamera(-HALF_M, HALF_M, HALF_M, -HALF_M, 1, (maxH - minH) + 20);
  topCam.position.set(centre.x, maxH + 10, centre.z);
  topCam.up.set(0, 0, -1);
  topCam.coordinateSystem = renderer.coordinateSystem;
  topCam.lookAt(centre.x, centre.y, centre.z);
  topCam.updateMatrixWorld();
  topCam.updateProjectionMatrix();

  return { scene: bakeScene, target: bakeTarget, cam: topCam };
}

export function createStaticForestShadow(renderer: THREE.WebGLRenderer | WebGPURenderer,
  scene: THREE.Scene, seed: number, map: DemSource['map'] | null = null): System {
  const ground = createHeightField(seed, map);
  const dt = new THREE.DepthTexture(SIZE, SIZE, THREE.UnsignedIntType);
  dt.compareFunction = THREE.LessEqualCompare;
  dt.minFilter = THREE.LinearFilter; dt.magFilter = THREE.LinearFilter;
  const target = new THREE.WebGLRenderTarget(SIZE, SIZE, { depthBuffer: true, stencilBuffer: false, depthTexture: dt });
  const cam = new THREE.OrthographicCamera(-HALF_M, HALF_M, HALF_M, -HALF_M, 1, 400);
  cam.coordinateSystem = renderer.coordinateSystem;
  const c1 = FOREST_WALK_LAB.cams.find((c) => c.name === 'C1')!;
  const centre = new THREE.Vector3(FOREST_WALK_LAB.spawn.x + c1.dxM, 0, FOREST_WALK_LAB.spawn.z + c1.dzM);
  const last = new THREE.Vector3(Number.NaN, Number.NaN, Number.NaN);
  const saved: Saved[] = [];
  let drawn = false;
  const bakeMat = new MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  const shadeDbg = new URLSearchParams(pageSearch()).get('shadeDbg') ?? '';
  bakeMat.colorNode = Fn(() => {
    if (shadeDbg === '1') return vec4(positionWorld.xz.mul(0.1).fract(), 0, 1);
    if (shadeDbg === '2') return forestShadowTsl.debug(positionWorld);
    const lit = forestShadowTsl.term(positionWorld, float(0));
    return vec4(lit, lit, lit, 1);
  })() as never;
  const kit = makeBakeKit(renderer, ground, centre, bakeMat);
  function bake(): void {
  // Bake the shade into a plain colour texture (grass + terrain read it without compare).
  const prevT = renderer.getRenderTarget(), prevA = renderer.autoClear;
  renderer.autoClear = false;
  const prevColor = renderer.getClearColor(new THREE.Color()).clone(), prevAlpha = renderer.getClearAlpha();
  renderer.setClearColor(0x000000, 1);
  renderer.setRenderTarget(kit.target);
  renderer.clear(true, false, false);
  renderer.setClearColor(prevColor, prevAlpha);
  renderer.render(kit.scene, kit.cam);
  renderer.setRenderTarget(prevT as never);
  renderer.autoClear = prevA;
  if (new URLSearchParams(pageSearch()).get('shadeRead') === '1') {
    void (renderer as unknown as { readRenderTargetPixelsAsync(t: unknown, x: number, y: number, w: number, h: number): Promise<Uint8Array> })
      .readRenderTargetPixelsAsync(kit.target, SHADE_PX / 2 - 256, SHADE_PX / 2 - 256, 512, 512)
      .then((px: Uint8Array) => {
        const stats = [0, 1, 2].map((ch) => {
          let lo = 255, hi = 0, sum = 0;
          for (let i = 0; i < px.length; i += 4) { const v = px[i + ch]!; lo = Math.min(lo, v); hi = Math.max(hi, v); sum += v; }
          return [lo, Math.round(sum / (px.length / 4)), hi];
        });
        console.log('[R8B] bake RGB stats', JSON.stringify(stats));
      }).catch((e: unknown) => console.log('[R8B] readback failed', String(e).slice(0, 100)));
  }
  forestShadeMap.set(kit.target.texture, new THREE.Vector2(centre.x - HALF_M, centre.z - HALF_M), HALF_M * 2);
  }

  function draw(): void {
    const sun = U.uSunDir.value as THREE.Vector3;
    last.copy(sun);
    cam.position.copy(centre).addScaledVector(sun, 150);
    const basis = lightBasis(sun, { right: new THREE.Vector3(), up: new THREE.Vector3() });
    cam.up.copy(basis.up);
    cam.lookAt(centre);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    const vp = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const casters = staticCastersFor();
    saved.length = 0;
    for (const c of casters) for (const mesh of c.provider()) {
      mesh.layers.enable(LAYER);
      saved.push({ mesh, material: mesh.material });
      mesh.material = c.depthFor(mesh.material as THREE.Material);
    }
    cam.layers.set(LAYER);
    const prevTarget = renderer.getRenderTarget(), prevClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(target);
    renderer.clear(true, true, false);
    renderer.render(scene, cam);
    renderer.setRenderTarget(prevTarget as never);
    renderer.autoClear = prevClear;
    for (const s of saved) s.mesh.material = s.material;
    saved.length = 0;
    forestShadowTsl.setMaps([dt, dt]);
    forestShadowTsl.setCascades(vp, vp, true);
    bake();
    drawn = true;
  }

  return {
    name: 'staticForestShadow',
    update(): void {
      if (!drawn && staticCastersFor().length) { draw(); return; }
      if (!drawn) return;
      const sun = U.uSunDir.value as THREE.Vector3;
      if (sun.distanceToSquared(last) > 1e-8) draw();
    },
    dispose(): void {
      target.dispose(); dt.dispose(); kit.target.dispose(); bakeMat.dispose();
      kit.scene.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
    }
  };
}
