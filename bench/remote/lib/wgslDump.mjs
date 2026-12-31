/* wgslDump.mjs — dump the WGSL modules the GPU device compiled.
 * Purpose: `?bench=1` wraps `GPUDevice.prototype.createShaderModule`, so the exact
 * emitted TSL can be inspected instead of guessed. Writes one file per module and
 * logs a crude instruction count.
 * Inputs: the page, the output dir, a logger.
 * Outputs: `wgsl-<i>-<stage>.wgsl` files plus one log line per module.
 * Invariants: no page mutation; a missing `window.__wgsl` yields an empty list.
 * How to change safely: the file name carries the stage, so a diff of two runs can
 * compare the same module without opening the app. */
import fs from 'node:fs';
import path from 'node:path';

export async function dumpWgsl({ page, dir, log }) {
  const mods = await page.evaluate('window.__wgsl || []');
  log(`wgsl modules captured: ${mods.length}`);
  fs.mkdirSync(dir, { recursive: true });
  for (let i = 0; i < mods.length; i++) {
    const code = mods[i];
    const isFrag = code.includes('@fragment');
    const isVert = code.includes('@vertex');
    // ops: statements in the entry points (an unrolled TSL graph shows up as a huge
    // block of `let`/`var` lines); reported per module so a before/after compares.
    const lines = code.split('\n');
    const ops = lines.filter((l) => /^\s*(let|var|const)\s/.test(l)).length;
    const name = `wgsl-${i}-${isFrag ? 'frag' : isVert ? 'vert' : 'other'}.wgsl`;
    fs.writeFileSync(path.join(dir, name), code);
    log(
      `wgsl ${name}: ${code.length} bytes, ${lines.length} lines, ${ops} let/var, ` +
        `fragment ${isFrag ? 'yes' : 'no'}`
    );
  }
}
