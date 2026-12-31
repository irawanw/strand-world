// gpu_std140_probe.mjs - ask the real driver how it lays out the GroundTables block
// .
// Purpose: `npm run check` can only test OUR model of std140. This opens headless Chrome,
// compiles the SAME uniform block into a throwaway WebGL2 program, and prints the driver's
// UNIFORM_BLOCK_DATA_SIZE, per-member UNIFORM_OFFSET / UNIFORM_ARRAY_STRIDE, and the exact
// names getActiveUniform returns for block members. That is the same second opinion
// render/materials/groundTables.ts's verifyGroundTablesPrograms() applies at runtime,
// without needing the whole app: it answers "does float[i] really start at byte 16*i" and
// "what does this driver call a block member" in one ~20 s run.
// Usage: node tools/gpu_std140_probe.mjs   (prints JSON; exit 1 if the block is missing)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CHROME = path.join(
  process.env.HOME ?? '',
  '.cache/puppeteer/chrome/linux-156.0.8078.47/chrome-linux64/chrome',
);

// The block text is read from shaders/lib/groundTables.glsl itself - the point is to ask
// the driver about THAT declaration, so there is no second copy to drift (?raw is a
// bundler thing; a plain node script reads the file). Every member is
// read once so the driver cannot optimize any of them out of the active set.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const chunk = fs.readFileSync(path.join(ROOT, 'src/shaders/lib/groundTables.glsl'), 'utf8');
const block = chunk.match(/#define GROUND_LAYERS[\s\S]*?^};$/m)?.[0];
if (!block) throw new Error('GroundTables block not found in lib/groundTables.glsl');
const FS = `#version 300 es
precision highp float;
out vec4 fragColor;
${block}
void main() {
  fragColor = vec4(
    uMatLo[3].x + uMatHi[5].y + uMatSoftLo[0].w + uMatSoftHi[7].w + uMatForestMin[5]
    + uMatForestSoft[2] + uMatPrefer[1] + uMatTile[2].y + uMatTint[1].z + uMatHBlend[4]
    + uMatAvgCol[0].w + uMatAvgRough[6] + uGrassDensityByLayer[7] + uMatVar[3].x
    + uMatVarGain[23].x + uMatVarBias[0].y);
}
`;

const VS = '#version 300 es\nvoid main() { gl_Position = vec4(0.0); }';

const browser = await puppeteer.launch({
  executablePath: CHROME,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage();
const out = await page.evaluate(
  (fsSource, vsSource) => {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return { error: 'no webgl2' };
    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(s) ?? 'compile failed');
      }
      return s;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, vsSource));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fsSource));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      return { error: gl.getProgramInfoLog(prog) ?? 'link failed' };
    }
    const blocks = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORM_BLOCKS);
    const result = { renderer: gl.getParameter(gl.RENDERER), blocks: [], uniformNames: [] };
    for (let b = 0; b < blocks; b++) {
      const name = gl.getActiveUniformBlockName(prog, b);
      const size = gl.getActiveUniformBlockParameter(prog, b, gl.UNIFORM_BLOCK_DATA_SIZE);
      const indices = gl.getActiveUniformBlockParameter(
        prog,
        b,
        gl.UNIFORM_BLOCK_ACTIVE_UNIFORM_INDICES,
      );
      const members = [];
      for (const i of indices) {
        const u = gl.getActiveUniform(prog, i);
        members.push({
          name: u ? u.name : null,
          offset: gl.getActiveUniforms(prog, [i], gl.UNIFORM_OFFSET)[0],
          stride: gl.getActiveUniforms(prog, [i], gl.UNIFORM_ARRAY_STRIDE)[0],
        });
      }
      result.blocks.push({ name, size, memberCount: members.length, members });
    }
    const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const u = gl.getActiveUniform(prog, i);
      result.uniformNames.push(u ? u.name : null);
    }
    return result;
  },
  FS,
  VS,
);
await browser.close();
if (out.error) {
  console.error('probe failed:', out.error);
  process.exit(1);
}
const gt = out.blocks.find((b) => b.name === 'GroundTables');
console.log(out.renderer);
console.log(JSON.stringify({ blockNames: out.blocks.map((b) => b.name), gt }, null, 1));
if (!gt) process.exit(1);
