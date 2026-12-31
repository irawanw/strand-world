/* groundTablesLayout.ts - the driver's second opinion on the GroundTables UBO.
 * Purpose: compare the linked programs' idea of the block (offsets, strides,
 * size) with the CPU model in groundTables.ts. Split out of that file so the
 * pack stays about packing and this stays about GL introspection.
 * Inputs: the WebGLRenderer (its ANGLE context + renderer.info.programs).
 * Outputs: a LayoutCheck the caller (app/App.ts, `?gpucheck=1`) retries every
 * frame until `ready`.
 * Invariants: reads only - never mutates GL state beyond get* queries.
 * How to change safely: the member/offset model lives in groundTables.ts;
 * change the layout there and this check follows automatically. */
import type * as THREE from 'three';
import {
  GROUND_TABLE_BYTES,
  GROUND_TABLE_OFFSETS,
  MEMBERS,
  type GroundTableMember
} from './groundTables';

/** What `verifyGroundTablesPrograms` found. `ready` is false while NO linked program reads
 * the block YET - three links programs on demand and, with KHR_parallel_shader_compile,
 * the object can exist for a frame before its link finishes - so the caller retries
 * instead of crying wolf. `detail` is the diagnostic for the never-linked case. */
export type LayoutCheck = { ready: boolean; error: string | null; detail: string };

/** The `GroundTables` block of one linked program: the size the driver wants and
 * the uniform index of every member we model. `bytes` is -1 when the program does
 * not declare the block at all. */
function readBlock(
  gl: WebGL2RenderingContext,
  prog: WebGLProgram
): { bytes: number; memberIndex: Map<GroundTableMember, number> } {
  // Interface-block introspection, not uniform-name guessing: the block API is what the
  // layout is defined by (UNIFORM_BLOCK_DATA_SIZE is the buffer size the driver wants,
  // UNIFORM_OFFSET each member's byte offset inside it). Matching names against
  // "GroundTables.*" alone is driver-format folklore.
  const memberIndex = new Map<GroundTableMember, number>();
  let bytes = -1;
  const blocks = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORM_BLOCKS) as number;
  for (let b = 0; b < blocks; b++) {
    if (gl.getActiveUniformBlockName(prog, b) !== 'GroundTables') continue;
    bytes = gl.getActiveUniformBlockParameter(prog, b, gl.UNIFORM_BLOCK_DATA_SIZE) as number;
    const members = gl.getActiveUniformBlockParameter(
      prog,
      b,
      gl.UNIFORM_BLOCK_ACTIVE_UNIFORM_INDICES
    ) as Uint32Array;
    for (const i of members) {
      const u = gl.getActiveUniform(prog, i);
      if (!u) continue;
      // Chrome 156 (ANGLE) returns the member WITHOUT the block prefix and with the
      // array's first element indexed: "uMatLo[0]" (measured with
      // tools/gpu_std140_probe.mjs). Other drivers use "GroundTables.uMatLo", so strip
      // an optional prefix and an optional "[0]" rather than trusting one format.
      const short = u.name.slice(u.name.lastIndexOf('.') + 1).replace(/\[0\]$/, '');
      if ((MEMBERS as readonly string[]).includes(short)) {
        memberIndex.set(short as GroundTableMember, i);
      }
    }
  }
  return { bytes, memberIndex };
}

/** Push a mismatch per member whose driver offset/stride disagrees with ours, or
 * per whole-block size/member-count difference. Silent when the block matches. */
function compareBlock(
  gl: WebGL2RenderingContext,
  prog: WebGLProgram,
  label: string,
  block: { bytes: number; memberIndex: Map<GroundTableMember, number> },
  bad: string[]
): void {
  if (block.bytes !== GROUND_TABLE_BYTES) {
    bad.push(`${label}: block is ${block.bytes} B, the CPU pack is ${GROUND_TABLE_BYTES} B`);
  }
  if (block.memberIndex.size !== MEMBERS.length) {
    bad.push(`${label}: ${block.memberIndex.size} of ${MEMBERS.length} members active`);
  }
  for (const name of MEMBERS) {
    const i = block.memberIndex.get(name);
    if (i === undefined) continue;
    const offset = (gl.getActiveUniforms(prog, [i], gl.UNIFORM_OFFSET) as number[])[0]!;
    const stride = (gl.getActiveUniforms(prog, [i], gl.UNIFORM_ARRAY_STRIDE) as number[])[0]!;
    if (offset !== GROUND_TABLE_OFFSETS[name]) {
      bad.push(`${label}.${name}: offset ${offset} != ${GROUND_TABLE_OFFSETS[name]}`);
    }
    if (stride !== 16) {
      bad.push(`${label}.${name}: array stride ${stride} != 16`);
    }
  }
}

/** Compare the linked programs' idea of this block with ours. For every linked program
 * that reads `GroundTables`, the driver's UNIFORM_OFFSET must equal
 * `GROUND_TABLE_OFFSETS` and UNIFORM_ARRAY_STRIDE must be 16 (every member is an array).
 * `error` is null when they all agree, else the mismatch text.
 * Why this exists: a wrong stride or member order compiles, links and paints the ground
 * with its neighbours' bytes - the unit test can only check our own model of std140, the
 * driver is the second opinion. Called from app/App.ts's render step every frame until
 * it is ready, once, when `?gpucheck=1` is in the URL. */
export function verifyGroundTablesPrograms(renderer: THREE.WebGLRenderer): LayoutCheck {
  // three only ever creates a WebGL2 context; getActiveUniforms / UNIFORM_OFFSET are
  // WebGL2-only, so narrow here instead of widening the signature.
  const gl = renderer.getContext() as WebGL2RenderingContext;
  if (typeof gl.getActiveUniforms !== 'function') {
    return { ready: true, error: 'no WebGL2 getActiveUniforms', detail: '' };
  }
  const programs = renderer.info.programs as unknown as
    | readonly { name?: string; program?: WebGLProgram | null }[]
    | undefined;
  if (!programs || programs.length === 0) {
    return { ready: false, error: null, detail: 'no programs yet' };
  }
  const bad: string[] = [];
  const seen: string[] = [];
  let readers = 0;
  let unlinked = 0;

  for (const wrapper of programs) {
    const prog = wrapper.program;
    if (!prog || !gl.isProgram(prog)) continue;
    // LINK_STATUS is the only parameter that is legal to query before a link finishes;
    // ACTIVE_UNIFORMS on an unlinked program returns 0 AND sets a GL error.
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      unlinked++;
      continue;
    }
    const count = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS) as number;
    const blocks = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORM_BLOCKS) as number;
    const block = readBlock(gl, prog);
    const label = wrapper.name ?? '?';
    seen.push(`${label}(${count}u ${blocks}b${block.bytes >= 0 ? ` ${block.bytes}B ${block.memberIndex.size}m` : ''})`);
    if (block.bytes < 0) continue; // a linked program that does not read the tables
    readers++;
    compareBlock(gl, prog, label, block, bad);
  }
  if (readers === 0) {
    return {
      ready: false,
      error: null,
      detail: [
        `linked programs (uniforms/blocks, or bytes/members when the block is found): ${seen.join(', ') || 'none'}`,
        `still linking: ${unlinked}`
      ].join(' | ')
    };
  }
  return { ready: true, error: bad.length > 0 ? bad.join('; ') : null, detail: '' };
}
