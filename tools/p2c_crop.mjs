/* p2c_crop.mjs - crown-colour numbers for the P2c brief step 1 (temporary tool).
 * Usage: node tools/p2c_crop.mjs --ref <A.jpg> <other.jpg...> --crop x,y,w,h
 * The arms are the SAME cam on the SAME build, so the only pixels that differ
 * are the trees. The crown mask is therefore pixel-wise: any pixel whose luma
 * differs from the reference arm by > 8 in ANY arm is a tree
 * pixel. No hand-drawn polygons, no percentile guess at "the dark mass".
 * For every file (the ref included) prints over the crop:
 *   share   - masked (tree) pixel share of the crop - sanity: expect 10-35 %
 *   rgb     - mean sRGB of the masked pixels
 *   luma    - Rec.601 luma of the masked pixels, 0-255 (the brief's gate number)
 *   hue     - mean HSV hue (deg) + greenShare (hue in 60-180 deg): green vs olive
 * Deterministic; sharp on the pulled JPGs, no GPU, no Chrome. */
import sharp from 'sharp';

const args = process.argv.slice(2);
const flag = (n) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : null;
};
const ref = flag('--ref');
const cropSpec = flag('--crop');
const others = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--ref' && args[i - 1] !== '--crop');
if (!ref || !cropSpec || others.length === 0) {
  console.error('usage: node tools/p2c_crop.mjs --ref <A.jpg> <other.jpg...> --crop x,y,w,h');
  process.exit(1);
}
const [cx, cy, cw, ch] = cropSpec.split(',').map(Number);

const load = async (f) => {
  const { data, info } = await sharp(f)
    .extract({ left: cx, top: cy, width: cw, height: ch })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const n = info.width * info.height;
  const lum = new Float64Array(n);
  for (let i = 0; i < n; i++)
    lum[i] = 0.299 * data[i * 3] + 0.587 * data[i * 3 + 1] + 0.114 * data[i * 3 + 2];
  return { data, lum, n };
};

const refImg = await load(ref);
const loaded = [[ref, refImg]];
for (const f of others) loaded.push([f, await load(f)]);

const mask = new Uint8Array(refImg.n);
let share = 0;
for (let i = 0; i < refImg.n; i++) {
  for (const [, im] of loaded) {
    // Vegetation-only: the pixel must differ from the ref arm AND be green-dominant
    // in every arm - water (b >= g) and sand (r >= g) animate between launches
    // (sea phase differs per run) and would otherwise own the whole mask.
    const veg = loaded.every(([, im2]) => {
      const r = im2.data[i * 3], g = im2.data[i * 3 + 1], b = im2.data[i * 3 + 2];
      return g > r + 8 && g > b + 4;
    });
    if (veg && Math.abs(im.lum[i] - refImg.lum[i]) > 8) {
      mask[i] = 1;
      share++;
      break;
    }
  }
}

for (const [f, im] of loaded) {
  let r = 0, g = 0, b = 0, l = 0, hueSum = 0, green = 0, k = 0;
  for (let i = 0; i < im.n; i++) {
    if (!mask[i]) continue;
    k++;
    const pr = im.data[i * 3], pg = im.data[i * 3 + 1], pb = im.data[i * 3 + 2];
    r += pr; g += pg; b += pb; l += im.lum[i];
    const mx = Math.max(pr, pg, pb), mn = Math.min(pr, pg, pb), d = mx - mn;
    let h = 0;
    if (d > 0)
      h = mx === pr ? ((pg - pb) / d + 6) % 6 * 60 : mx === pg ? ((pb - pr) / d + 2) * 60 : ((pr - pg) / d + 4) * 60;
    hueSum += h;
    if (h >= 60 && h <= 180) green++;
  }
  console.log(JSON.stringify({
    file: f,
    crop: [cx, cy, cw, ch],
    treeShare: +(share / refImg.n).toFixed(3),
    rgb: [Math.round(r / k), Math.round(g / k), Math.round(b / k)].join(','),
    luma: +(l / k).toFixed(1),
    hue: +(hueSum / k).toFixed(1),
    greenShare: +(green / k).toFixed(2)
  }));
}
