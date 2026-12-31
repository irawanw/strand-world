/* shaderUniforms.test.ts - every `uniform` a shader graph declares must be set
 * by the material(s) that build it. An unset GLSL uniform silently reads 0:
 * a shared chunk (lib/meadow.glsl) once gained two uniforms that only one of
 * its two materials defined, and the whole ground tint rendered black.
 * Inputs: the shader sources under src/shaders (quoted `#include "dir/x.glsl"`
 * chunks resolved transitively) and the material TS files that build the
 * uniform objects. Outputs: pass/fail per shader entry, naming the missing keys.
 * How to change safely: when a shader gains a uniform, add the key to the
 * material listed for it (or to shared/uniforms.ts `U`, which both spread);
 * never add a name to the allowlist unless three.js injects it. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SHADERS = 'src/shaders';

/** three injects these into every ShaderMaterial; a shader that re-declares
 * one still compiles, so they never need a material key. */
const BUILTINS: Record<string, true> = {
  modelMatrix: true,
  modelViewMatrix: true,
  projectionMatrix: true,
  viewMatrix: true,
  normalMatrix: true,
  cameraPosition: true,
  isOrthographic: true
};

interface Entry {
  /** the shader whose graph is scanned (vertex or fragment) */
  shader: string;
  /** TS files that together define every uniform the graph declares */
  providers: string[];
}

const ENTRIES: Entry[] = [
  {
    shader: 'terrain.frag.glsl',
    providers: [
      'src/render/shared/uniforms.ts',
      // R2 FIX.1: uAir fades the parallax shell (ground/groundShell.glsl) and
      // lifts the stand-in; it arrives through cardUniforms.ts in U.
      'src/render/shared/cardUniforms.ts',
      'src/render/materials/groundUniforms.ts',
      // CP2.5c: the ground's canopy stand-in (uStandInAlb, uStandInLift) and the blades'
      // own fade (uBladeCover) are written by the detail group groundUniforms.ts spreads.
      'src/render/materials/groundUniformGroups.ts',
      'src/render/terrain/terrainMaterial.ts'
    ]
  },
  {
    shader: 'terrain.vert.glsl',
    providers: [
      'src/render/shared/uniforms.ts',
      'src/render/materials/groundUniforms.ts',
      'src/render/terrain/terrainMaterial.ts'
    ]
  },
  {
    shader: 'grass.vert.glsl',
    providers: [
      'src/render/shared/cardUniforms.ts',
      'src/render/shared/uniforms.ts',
      'src/render/grass/grassMaterial.ts',
      'src/render/grass/grassKindUniforms.ts',
      // CP1.9s: the horizon map pair + uSkyAo, whose owner is the bake that writes them
      // (grassKindUniforms.ts spreads those singletons, it does not define them).
      'src/render/shadow/horizonBake.ts'
    ]
  },
  {
    shader: 'grass.frag.glsl',
    providers: [
      'src/render/shared/uniforms.ts',
      'src/render/grass/grassMaterial.ts',
      'src/render/grass/grassKindUniforms.ts',
      // CP2.5: uSheen + uTransmitTint, owned by the light group's own bag (spread by
      // grassMaterial.ts, defined here) - the same reason horizonBake.ts is listed.
      'src/render/grass/grassLight.ts',
      // RL2.4b: uTintToward + uTintK, the olive tint's own bag (spread by stripUniforms).
      'src/render/grass/grassTint.ts'
    ]
  },
];

/** the shader source with every quoted `#include "lib/x.glsl"` replaced by
 * that chunk's source, transitively (same contract as resolveGlsl). */
function resolveGraph(file: string, seen: Set<string>): string {
  const abs = path.resolve(SHADERS, file);
  if (seen.has(abs)) return '';
  seen.add(abs);
  const src = readFileSync(abs, 'utf8');
  return src.replace(/#include\s+"([^"]+)"/g, (_m, inc: string) =>
    resolveGraph(inc, seen)
  );
}

/** every `uniform <type> <name>;` declaration in the source */
function declaredUniforms(src: string): string[] {
  const out: string[] = [];
  const re = /^\s*uniform\s+\w+\s+(\w+)\s*(\[[^\]]*\])?\s*;/gm;
  for (let m = re.exec(src); m; m = re.exec(src)) if (m[1]) out.push(m[1]);
  return out;
}

describe('shader uniform coverage (unset uniform guard)', () => {
  for (const entry of ENTRIES) {
    it(`every uniform in ${entry.shader} has a material key`, () => {
      const graph = resolveGraph(entry.shader, new Set());
      const declared = [...new Set(declaredUniforms(graph))].filter(
        (n) => !(n in BUILTINS)
      );
      // the scan actually found the graph (a vertex shader legitimately has ~11)
      expect(declared.length).toBeGreaterThan(5);
      const providers = entry.providers
        .map((f) => readFileSync(path.resolve(f), 'utf8'))
        .join('\n');
      const missing = declared.filter(
        (name) => !new RegExp(`(^|[^\\w.])${name}\\s*:`).test(providers)
      );
      // The message names the exact chunk each missing uniform came from,
      // because a SHARED chunk (lib/meadow.glsl) is the usual cause.
      expect(missing, `add these to ${entry.providers.join(' + ')}: ${missing.join(', ')}`).toEqual(
        []
      );
    });
  }
});
