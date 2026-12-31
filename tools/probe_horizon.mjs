/* THROWAWAY probe (delete before commit): measure whether the fully-fogged
 * terrain colour matches the sky/background colour at the horizon (a mismatch
 * is a visible horizon seam: fog is tone-mapped in the shader, the background
 * clear colour may not be). Reads shots/latest/wide.png. */
import { PNG } from 'pngjs';
import fs from 'node:fs';

const png = PNG.sync.read(fs.readFileSync('shots/latest/wide.png'));
const px = (x, y) => {
  const i = (png.width * y + x) << 2;
  return [png.data[i], png.data[i + 1], png.data[i + 2]];
};
for (const x of [200, 640, 1100]) {
  const rows = [];
  for (let y = 0; y < 560; y += 20) rows.push(`${y}:${px(x, y).join(',')}`);
  console.log(`x=${x}`, rows.join(' | '));
}
