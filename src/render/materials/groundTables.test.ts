/* groundTables.test.ts - the ground's uniform-buffer layout.
 * Purpose: the terrain program reads 16 constant tables from ONE std140 block, and the
 * only things tying the CPU packing to the GLSL declaration are the member ORDER and the
 * STRIDES - a mismatch compiles, runs, and paints the ground with the wrong numbers
 * (rules from the tint table, tints from the scan table). So this pins: the block text's
 * member list equals MEMBERS; the block's name equals the group's (WebGLProgram looks the
 * binding point up by name); the sizes come from the config, not from a second literal;
 * the packed floats sit at the std140 offsets (EVERY array element is 16 B, whatever the
 * GLSL type), so a member's element i is always read at float offset 4*i;
 * refreshGroundTables() picks up a change to the scan means, which is the contract
 * materialLibrary.ts keeps; and none of the 16 names is a plain `uniform` in any shader
 * any more, because that per-draw re-upload is exactly what this fix removed.
 * Inputs: the chunk sources (?raw), groundTables.ts, the config tables.
 * Outputs: pass/fail.
 * How to change safely: change the block AND MEMBERS in the same commit; this file is
 * the check, not the spec. */
import { describe, expect, it } from 'vitest';
import groundTablesGlsl from '../../shaders/lib/groundTables.glsl?raw';
import groundGlsl from '../../shaders/lib/ground.glsl?raw';
import splatGlsl from '../../shaders/lib/splat.glsl?raw';
import terrainFrag from '../../shaders/terrain.frag.glsl?raw';
// every ground stage chunk (lib/ground.glsl only includes them)
const GROUND_STAGES = import.meta.glob('../../shaders/ground/*.glsl', {
  query: '?raw',
  import: 'default',
  eager: true
}) as Record<string, string>;
import { GRASS_V1 } from '../../config/grass';
import { MATERIALS_V1, MAT_LAYER } from '../../config/materials';
import { MAT_SLICE_MAX } from '../../config/materialVariants';
import { encodeMaterialLook } from '../../world/materials/splatTable';
import { U } from '../shared/uniforms';
import { groundRule } from './groundUniforms';
import { SPLAT_GLSL_LAYERS } from './splatGlslLayers';
import {
  GROUND_TABLES,
  GROUND_TABLE_BYTES,
  GROUND_TABLE_OFFSETS,
  MEMBERS,
  groundTableBytes,
  refreshGroundTables,
  type GroundTableMember,
} from './groundTables';

/** The block's declaration, parsed out of the chunk text: [name, size] per member. */
function declaredMembers(): [string, number][] {
  const body = /uniform\s+GroundTables\s*\{([^}]*)\}/.exec(groundTablesGlsl)?.[1];
  if (!body) throw new Error('no GroundTables block in groundTables.glsl');
  const sizes = {
    GROUND_LAYERS: Number(/#define\s+GROUND_LAYERS\s+(\d+)/.exec(groundTablesGlsl)?.[1] ?? 0),
    GROUND_SLICES: Number(/#define\s+GROUND_SLICES\s+(\d+)/.exec(groundTablesGlsl)?.[1] ?? 0),
  };
  return [...body.matchAll(/(\w+)\s*\[\s*(\w+)\s*\]\s*;/g)].map((m) => [
    m[1] as string,
    sizes[m[2] as keyof typeof sizes] ?? Number(m[2]),
  ]);
}

describe('the GroundTables uniform buffer (PF FIX 1)', () => {
  it('declares each member in the order the packer fills it', () => {
    // std140 offsets are positional: three writes member i at the offset its ORDER gives
    // it, so a reorder in either file shifts every table after it.
    expect(declaredMembers().map(([name]) => name)).toEqual([...MEMBERS]);
  });

  it('is named exactly like the GLSL block, which is how three binds it', () => {
    // the renderer reads group.name; @types/three types the class without it
    expect((GROUND_TABLES as unknown as { name: string }).name).toBe('GroundTables');
  });

  it('sizes itself from the config, with no second layer count', () => {
    expect(SPLAT_GLSL_LAYERS).toBe(MATERIALS_V1.length);
    const declared = declaredMembers();
    const L = MATERIALS_V1.length;
    for (const [name, size] of declared) {
      const slices = name === 'uMatVarGain' || name === 'uMatVarBias';
      expect(size, name).toBe(slices ? MAT_SLICE_MAX : L);
    }
    // the rule loops alias GROUND_LAYERS instead of repeating the literal
    expect(splatGlsl).toContain('#define SPLAT_LAYERS GROUND_LAYERS');
  });

  it('pads EVERY array element to 16 bytes, whatever the GLSL type', () => {
    // std140 rounds an array element up to max(its own alignment, 16 B), so float[i]
    // starts at byte 16*i exactly like vec4[i] does. caught the first
    // pack writing the float and vec2 tables tightly, which made the shader read its
    // neighbours' bytes - the flat blue-grey ground. The check is therefore deliberately
    // TYPE-INDEPENDENT: 4 floats an element for all 16 members.
    for (const [name, size] of declaredMembers()) {
      expect(
        groundTableBytes(name as GroundTableMember).length,
        `${name}[${size}]: std140 element stride is 16 B`,
      ).toBe(4 * size);
    }
    expect(MEMBERS.reduce((n, m) => n + groundTableBytes(m).length, 0) * 4).toBe(
      GROUND_TABLE_BYTES,
    );
  });

  it('lays the members back to back on 16-byte boundaries', () => {
    // the offsets the driver must agree with (verifyGroundTablesPrograms checks the real
    // UNIFORM_OFFSET at boot with ?gpucheck=1); here the model, in MEMBERS order.
    let offset = 0;
    for (const m of MEMBERS) {
      expect(GROUND_TABLE_OFFSETS[m] % 16, m).toBe(0);
      expect(GROUND_TABLE_OFFSETS[m], m).toBe(offset);
      offset += groundTableBytes(m).byteLength;
    }
    expect(offset).toBe(GROUND_TABLE_BYTES);
  });

  it('puts the numbers where the shader reads them', () => {
    const t = groundRule();
    const lo = groundTableBytes('uMatLo');
    // layer 3's band: slope, height, moisture, curvature at float offset 3 * 4
    expect([...lo.slice(3 * 4, 4 * 4)]).toEqual([t.lo[12], t.lo[13], t.lo[14], t.lo[15]]);
    // a SCALAR table: element 5 lives at float offset 20, and the three floats after it in
    // the slot are padding. This is the case the tight pack got wrong.
    const forest = groundTableBytes('uMatForestMin');
    expect(forest[5 * 4]).toBe(t.forestMin[5]);
    expect([...forest.slice(4 * 4 + 1, 5 * 4)]).toEqual([0, 0, 0]);
    expect([...forest.slice(5 * 4 + 1, 6 * 4)]).toEqual([0, 0, 0]);
    // a vec2 table: element 2 at offset 8, two padding floats
    const look = encodeMaterialLook(MATERIALS_V1);
    const tile = groundTableBytes('uMatTile');
    expect([...tile.slice(2 * 4, 2 * 4 + 2)]).toEqual([look.tile[4], look.tile[5]]);
    expect([...tile.slice(2 * 4 + 2, 3 * 4)]).toEqual([0, 0]);
    const tint = groundTableBytes('uMatTint');
    expect([...tint.slice(2 * 4, 2 * 4 + 3)]).toEqual([
      look.tint[6],
      look.tint[7],
      look.tint[8],
    ]);
    expect(tint[2 * 4 + 3]).toBe(0); // the vec3 slot's padding is never read
    const gain = groundTableBytes('uMatVarGain');
    const g = U.uMatVarGain.value[7]!;
    expect([gain[28], gain[29], gain[30]]).toEqual([g.x, g.y, g.z]);
    expect(gain[31]).toBe(0);
  });

  it('packs the grass density in RULE-LAYER order', () => {
    const bytes = groundTableBytes('uGrassDensityByLayer');
    // a float array: layer i sits at float offset 4*i, which is what the shader reads
    const at = (i: number): number => bytes[i * 4] ?? 0;
    MATERIALS_V1.forEach((m, i) => {
      expect(at(i), m.id).toBeCloseTo(GRASS_V1.grass.densityByLayer[m.id] ?? 0, 6);
    });
    // the PV-b gate: the bare layers grow nothing, so the ground stays soil there
    expect(at(MAT_LAYER.gravel)).toBe(0);
    expect(at(MAT_LAYER.cliff_rock)).toBe(0);
    expect(at(MAT_LAYER.grass_ground)).toBe(GRASS_V1.grass.densityByLayer.grass_ground);
  });

  it('repacks when materialLibrary publishes new means', () => {
    const col = U.uMatAvgCol.value;
    const before = groundTableBytes('uMatAvgCol')[0]!;
    const x = col[0]!.x;
    col[0]!.x = x + 0.25;
    refreshGroundTables();
    const moved = groundTableBytes('uMatAvgCol')[0]!;
    col[0]!.x = x;
    refreshGroundTables();
    // the buffer is a COPY: without the refresh call the far ground would keep the old
    // pack's mean, so this is the one line that keeps materialLibrary honest
    expect(moved).toBeCloseTo(before + 0.25, 5);
    expect(groundTableBytes('uMatAvgCol')[0]).toBeCloseTo(before, 5);
  });

  it('leaves no table as a plain uniform, which is what cost the frame time', () => {
    const names = MEMBERS.join('|');
    for (const [src, label] of [
      [splatGlsl, 'lib/splat.glsl'],
      [groundGlsl, 'lib/ground.glsl'],
      [terrainFrag, 'terrain.frag.glsl'],
      ...Object.entries(GROUND_STAGES).map(([f, src]) => [src, f] as const),
    ]) {
      const re = new RegExp(`^\\s*uniform\\s+\\w+\\s+(${names})\\b`, 'm');
      expect(re.test(src), `${label} still declares a GroundTables member`).toBe(false);
    }
    // and the block is included before the chunks that read it (it owns GROUND_LAYERS)
    const block = terrainFrag.indexOf('#include "lib/groundTables.glsl"');
    expect(block).toBeGreaterThanOrEqual(0);
    expect(block).toBeLessThan(terrainFrag.indexOf('#include "lib/splat.glsl"'));
    expect(block).toBeLessThan(terrainFrag.indexOf('#include "lib/ground.glsl"'));
  });
});
