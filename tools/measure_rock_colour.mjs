/* measure_rock_colour.mjs - mean sRGB albedo and warmth of Poly Haven rock
 * assets, so the "dark grey basalt" choice is measured rather than guessed (the
 * PM3c method, same idea as measure_albedo.mjs). warmth = (mean r - mean b) /
 * luma: above ~0.3 the stone reads as sandstone. Reads the 1K Diffuse map from
 * the API. Run: node tools/measure_rock_colour.mjs [asset ...]
 * Measured 10-30 (PV-a2): every set we ship is 0.28-0.60, and the greyest rock
 * in the whole CC0 catalogue (moon_rock_01, 0.14) is ONE 21 cm pebble shipped in
 * four LOD variants - which is why the grey comes from the shader instead. */
const API = 'https://api.polyhaven.com/files/';
const IDS = process.argv.slice(2).length
  ? process.argv.slice(2)
  : [
      'coast_rocks_01',
      'coast_rocks_02',
      'coast_rocks_03',
      'coast_rocks_05',
      'coast_land_rocks_02',
      'coast_land_rocks_03',
      'coast_line_01',
      'coast_line_02',
      'coastal_cliff_04',
      'mountainside',
      'rock_09',
      'moon_rock_01',
      'sand_rocks_small_01',
      'rock_moss_set_01',
      'stone_01'
    ];
const sharp = (await import('sharp')).default;

for (const id of IDS) {
  try {
    const api = await (await fetch(API + id)).json();
    const res = api.Diffuse['1k']?.jpg?.url ? '1k' : '2k';
    const url = api.Diffuse[res].jpg.url;
    const buf = Buffer.from(await (await fetch(url)).arrayBuffer());
    const { data, info } = await sharp(buf).raw().toBuffer({ resolveWithObject: true });
    let r = 0,
      g = 0,
      b = 0;
    const n = data.length / info.channels;
    for (let i = 0; i < data.length; i += info.channels) {
      r += data[i];
      g += data[i + 1];
      b += data[i + 2];
    }
    r /= n * 255;
    g /= n * 255;
    b /= n * 255;
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const warmth = (r - b) / Math.max(0.01, lum);
    const sat = (Math.max(r, g, b) - Math.min(r, g, b)) / Math.max(0.01, Math.max(r, g, b));
    console.log(
      id.padEnd(22),
      `${res}  rgb ${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)}  lum ${lum.toFixed(3)}`,
      ` warmth ${warmth.toFixed(3)}  sat ${sat.toFixed(3)}`,
      (api.name ?? '').slice(0, 28)
    );
  } catch (e) {
    console.log(id.padEnd(22), 'ERR', String(e).slice(0, 60));
  }
}
