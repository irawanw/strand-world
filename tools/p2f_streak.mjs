/* p2f_streak.mjs - TEMP P2f: did hiding one bucket delete the ground streak?
 * Usage: node tools/p2f_streak.mjs --ctl shots/p2f/ctl_B.jpg shots/p2f/faroff.jpg ...
 * Same cam, same build, so any pixel that differs between arms was drawn by
 * the hidden bucket. Prints, per arm: changed-pixel counts over the streak
 * crop (850,700,500,240 - the P2d crop that contains the dotted line) and the
 * ground band (y 600-1080, x 0-1920), plus the luma-mean shift. A bucket that
 * draws the line shows a large crop count AND a line-shaped cluster; a bucket
 * that only draws crowns shows ~0 in the crop. Writes <arm>-diff.png: changed
 * pixels white, rest black - read that image to see the shape. */
import sharp from 'sharp';
const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const CTL = flag('--ctl');
const arms = args.filter((a, i) => !a.startsWith('--') && i !== args.indexOf(CTL));
const CROP = [850, 700, 500, 240];
const BAND = [0, 600, 1920, 480];
const lum = (px, i) => 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
async function grey(file, box) {
  const { data, info } = await sharp(file).extract({ left: box[0], top: box[1], width: box[2], height: box[3] })
    .raw().toBuffer({ resolveWithObject: true });
  const g = new Float64Array(info.width * info.height);
  for (let i = 0; i < g.length; i++) g[i] = lum(data, i * info.channels);
  return { g, info };
}
const ctlCrop = await grey(CTL, CROP);
const ctlBand = await grey(CTL, BAND);
for (const arm of arms) {
  const lines = [arm];
  for (const [name, box, ref] of [['crop', CROP, ctlCrop], ['band', BAND, ctlBand]]) {
    const t = await grey(arm, box);
    let changed = 0, dsum = 0;
    const mask = Buffer.alloc(ref.info.width * ref.info.height * 3);
    for (let i = 0; i < ref.g.length; i++) {
      const d = Math.abs(ref.g[i] - t.g[i]);
      dsum += d;
      const on = d > 8 ? 255 : 0;
      if (on) changed++;
      mask[i * 3] = mask[i * 3 + 1] = mask[i * 3 + 2] = on;
    }
    lines.push(`  ${name}: changed=${changed} (${(100 * changed / ref.g.length).toFixed(2)} %) meanDiff=${(dsum / ref.g.length).toFixed(2)}`);
    if (name === 'crop')
      await sharp(mask, { raw: { width: ref.info.width, height: ref.info.height, channels: 3 } })
        .png().toFile(arm.replace(/\.jpg$/, '') + '-diff.png');
  }
  console.log(lines.join('\n'));
}
