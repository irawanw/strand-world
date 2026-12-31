/* scatterMaterial.ts (PV-a) - the one rock shader, six texture bindings.
 * Purpose: every scanned rock draws with the SAME program (one compile, one
 * entry in the program cache); what differs per Poly Haven SET is the map triple,
 * so this builds one ShaderMaterial per set and shares every other uniform
 * between them BY REFERENCE.
 * Inputs: the loaded `RockAssets`, the shared uniform object `U` (render/light.ts
 * writes it each frame), CUTS_UNIFORM (render/terrain/cutsUniform.ts) for the cut-blend bands.
 * Outputs: `materials` keyed by set id, and `u` - the live shared bag the scatter
 * system writes each frame (uCamXZ / uFade / uMoss*). The same `{value}` objects
 * sit in all six materials, so one write per frame updates all of them.
 * Invariants: uniform names must match shaders/scatter.*.glsl exactly; the moss
 * colour is the grass layer's MEAN albedo (U.uMatAvgCol), which is what the
 * ground shows where moss should be, so the two can never disagree about green.
 * The ground's per-layer GUI tint (uMatTint) is deliberately NOT read here - it
 * lives in the terrain material's own bag, and reaching into it would make the
 * ground's GUI silently repaint boulders; the equivalent knob here is
 * SCATTER_V1.mossAmount.
 * How to change safely: a new shared knob goes in `shared` below (built once);
 * anything per-set goes in the literal inside the loop. */
import * as THREE from 'three';
import { resolveGlsl } from '../shared/glslIncludes';
import { U } from '../shared/uniforms';
import type { SharedUniforms } from '../shared/uniformTypes';
import { uHorizon, uHorizonA, uHorizonB, uSkyAo } from '../shadow/horizonBake';
import { SCATTER_V1 } from '../../config/scatter';
import { MAT_LAYER } from '../../config/materials';
import type { RockAssets } from './rockAssets';
import vertSrc from '../../shaders/scatter.vert.glsl?raw';
import fragSrc from '../../shaders/scatter.frag.glsl?raw';
import { CUTS_UNIFORM } from '../terrain/cutsUniform';
import { fadeBandM } from '../shared/vegFade';
import { realDefines } from '../shared/realDefines';
import { hzDefines } from '../../lod/horizonRule';
import { REAL_V1, horizonCompiled, realOn } from '../../config/realism';

const VERT = resolveGlsl(vertSrc);
const FRAG = resolveGlsl(fragSrc);

/* The real-mode defines, built once for all six materials: `REAL_SHADOW` (the key goes
 * through lib/shadow.glsl) and the tap count, which is a define and not a branch so 1-tap
 * and 5-tap are separate programs. Empty on a live URL, so the shipped rock program is
 * byte-for-byte the one it was before R1. */
const REAL_DEFS = {
  // CP1.9s: a stone's hemisphere is scaled by the skyline map too (scatter.frag.glsl).
  ...realDefines({ SHADOW: REAL_V1.shadow.enabled, HORIZON: horizonCompiled() }),
  ...(realOn() ? { SHADOW_PCF: String(REAL_V1.shadow.pcf) } : {}),
  ...hzDefines() // ?hz=1 horizon-rule POC (lod/horizonRule.ts); {} otherwise
};

/** The uniforms every rock material shares (one object, six materials). */
export interface ScatterShared {
  /** CP1.9s: the sky-visibility map pair and its strength (lib/horizon.glsl
   * horizonSkyVis), the singletons render/shadow/horizonBake.ts owns. scatter.frag
   * scales the stone's hemisphere ambient by it, never the key. */
  uHorizonA: { value: THREE.Texture };
  uHorizonB: { value: THREE.Texture };
  uHorizon: { value: THREE.Vector4 };
  uSkyAo: { value: number };
  /** This frame's camera world XZ: the same value the terrain's cutsBlend gets,
   * so a rock and the ground under it agree on the LOD cut. */
  uCamXZ: { value: THREE.Vector2 };
  /** Far dissolve: x = distance where it starts, y = ramp width, metres. */
  uFade: { value: THREE.Vector2 };
  uCuts: { value: THREE.Vector4 };
  /** The grass layer's mean albedo, and how far a top face may go toward it. */
  uMoss: { value: THREE.Color };
  uMossAmt: { value: number };
  uMossUp: { value: THREE.Vector2 };
  /** Rock albedo toward its own luma: x = mix, y = gain (PV-a2, no sandstone). */
  uGrey: { value: THREE.Vector2 };
}

export interface ScatterUniforms extends SharedUniforms, ScatterShared {
  uAlbedo: { value: THREE.Texture };
  uNormalMap: { value: THREE.Texture };
  uArm: { value: THREE.Texture };
}

export interface ScatterMaterialSet {
  /** Poly Haven set id -> its material (six for the 32 rocks). */
  materials: Map<string, THREE.ShaderMaterial>;
  u: ScatterShared;
  dispose(): void;
}

export function createScatterMaterials(assets: RockAssets): ScatterMaterialSet {
  const shared: ScatterShared = {
    uHorizonA,
    uHorizonB,
    uHorizon,
    uSkyAo,
    uCamXZ: { value: new THREE.Vector2() },
    uFade: {
      value: new THREE.Vector2(
        SCATTER_V1.rock.drawM - fadeBandM(SCATTER_V1.rock.fadeM),
        fadeBandM(SCATTER_V1.rock.fadeM)
      )
    },
    uCuts: { value: CUTS_UNIFORM },
    uMoss: { value: new THREE.Color(0.1, 0.2, 0.06) },
    uMossAmt: { value: SCATTER_V1.mossAmount },
    uMossUp: { value: new THREE.Vector2(SCATTER_V1.mossUpLo, SCATTER_V1.mossUpHi) },
    uGrey: { value: new THREE.Vector2(SCATTER_V1.greyMix, SCATTER_V1.greyGain) }
  };
  const materials = new Map<string, THREE.ShaderMaterial>();
  for (const model of assets.models) {
    const set = model.set;
    if (materials.has(set.asset)) continue;
    const u: ScatterUniforms = {
      ...U,
      ...shared,
      uAlbedo: { value: set.albedo },
      uNormalMap: { value: set.normal },
      uArm: { value: set.arm }
    };
    materials.set(
      model.set.asset,
      new THREE.ShaderMaterial({
        name: 'scatter.rock',
        vertexShader: VERT,
        fragmentShader: FRAG,
        defines: REAL_DEFS,
        uniforms: u as unknown as Record<string, THREE.IUniform>
      })
    );
  }
  return {
    materials,
    u: shared,
    dispose() {
      for (const m of materials.values()) m.dispose();
    }
  };
}

/** Copy this frame's grass mean into the moss slot: the material pack can arrive
 * after the scatter (both load async), and the GUI may swap it at runtime. */
export function updateMossColour(u: ScatterShared): void {
  const grass = U.uMatAvgCol.value[MAT_LAYER.grass_ground];
  if (grass) u.uMoss.value.setRGB(grass.x, grass.y, grass.z);
}
