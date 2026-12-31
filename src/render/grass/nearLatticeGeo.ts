/* nearLatticeGeo.ts - the instanced geometry of the near lattice: ONE blade
 * slot of shape, instanced over a fixed side x side grid.
 * Purpose: the lattice draws `nearWindow.slots` blades over one window period
 * anchored at the world origin; every camera position is served by the wrap
 * (nearWrap.ts / shaders/grass.vert.glsl `#ifdef NEAR`), the attributes never
 * change, so this is a one-time upload.
 * Inputs: `GRASS_V1.nearWindow` (slots, windowM).
 * Outputs: an InstancedBufferGeometry with position/aFan (the slot shape) and
 * aWrapO/aSlot (the lattice identity + wrap origin).
 * Invariants: slots must be a perfect square (side = sqrt(slots)); the blade
 * shape comes from grassGeometry.bladeShape - THE ladder builder the tier
 * geometries use too, so both builders stay identical by construction.
 * How to change safely: the wrap formula and the tile layout are shared with
 * the NEAR shader branch - change both, then run nearWrap.test.ts and one
 * hill_near shot. */
import * as THREE from 'three';
import type { GRASS_V1 } from '../../config/grass';
import { FAN, ROWS_TURF } from './grassLayout';
import { bladeShape } from './grassGeometry';

type NearWindow = (typeof GRASS_V1)['nearWindow'];

export function createNearLatticeGeo(
  win: NearWindow,
  tuftK = 0,
  /* CP2.2b R2: the real arm passes a longer, tip-heavy ladder here (the near
   * lattice is the only blade the eye stands inside, and 4 rows is where the
   * elbow shows). The default is the shipped ROWS_TURF, so live and every test
   * build the same geometry as before. */
  rows: readonly number[] = ROWS_TURF
): THREE.InstancedBufferGeometry {
  /* ---- geometry: ONE slot of blade shape, indexed, built by the shared
   * ladder builder (grassGeometry.bladeShape): same rows, same index stream as
   * every tier geometry. ---- */
  const fans = tuftK > 0 ? tuftK : FAN; // tuft fans: K blades per root
  const sh = bladeShape(fans, rows);
  const geo = new THREE.InstancedBufferGeometry();
  geo.name = `grassNear_${win.slots}`;
  geo.setAttribute('position', new THREE.BufferAttribute(sh.pos, 3));
  geo.setAttribute('aFan', new THREE.BufferAttribute(sh.fan, 1));
  geo.setIndex(new THREE.BufferAttribute(sh.index, 1));

  /* The lattice: slots on a side x side grid over one window period, anchored
   * at the world origin. Slot index = the shader's hash identity (aSlot). */
  const side = Math.round(Math.sqrt(win.slots));
  if (side * side !== win.slots) {
    throw new Error(`nearWindow.slots ${win.slots} is not a perfect square`);
  }
  const spacing = win.windowM / side;
  const wrapO = new Float32Array(win.slots * 2);
  const slotIdx = new Float32Array(win.slots);
  for (let iz = 0; iz < side; iz++) {
    for (let ix = 0; ix < side; ix++) {
      const i = iz * side + ix;
      wrapO[i * 2] = (ix + 0.5) * spacing;
      wrapO[i * 2 + 1] = (iz + 0.5) * spacing;
      slotIdx[i] = i;
    }
  }
  geo.setAttribute('aWrapO', new THREE.InstancedBufferAttribute(wrapO, 2));
  geo.setAttribute('aSlot', new THREE.InstancedBufferAttribute(slotIdx, 1));
  geo.instanceCount = win.slots;
  return geo;
}
