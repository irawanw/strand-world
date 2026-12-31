/* scan_ridge.mjs - pose scout for the P2.0b2 ridge-aliasing regression pose.
 * The agreed screenshot shows spires and ridge crests with a sawtooth
 * silhouette: steep flanks sampled at the CDLOD lattice spacing. This finds a
 * spot that frames exactly that: a sharp crest within ~300 m ahead, sky behind
 * it, the eye low enough that the crest reads against the sky, and enough
 * relief stacked behind it that several LOD rings are in the frame.
 * Scores candidates by crest sharpness (mean |second difference| of H across the
 * crest at 8 m spacing - the same roughness the lattice has to represent) times
 * the height of the crest above the eye.
 * Run: node tools/scan_ridge.mjs [seed]  (throwaway; the pick lands in App.ts
 * POSES + tools/poses.json). */
import { createServer } from 'vite';

const SEED = Number(process.argv[2] ?? 7);
const EYE_AGL = 25; // metres above the local ground

const s = await createServer({ server: { middlewareMode: true }, logLevel: 'silent' });
const m = await s.ssrLoadModule('/src/world/height/height.ts');
await s.close();
const H = new m.HeightV1(SEED);

// App pose convention: yaw 0 faces -Z
const fwd = (yaw) => [-Math.sin(yaw), -Math.cos(yaw)];

/** Mean |second difference| of H along the transect through (x,z) perpendicular
 * to `yaw`, at 8 m spacing: high on a spine/crease, low on a rounded hill. */
function crestSharpness(x, z, yaw) {
  const [fx, fz] = fwd(yaw);
  const px = -fz; // perpendicular
  const pz = fx;
  let sum = 0;
  let n = 0;
  for (let d = -160; d <= 160; d += 8) {
    const a = H.heightAt(x + px * (d - 8), z + pz * (d - 8));
    const b = H.heightAt(x + px * d, z + pz * d);
    const c = H.heightAt(x + px * (d + 8), z + pz * (d + 8));
    sum += Math.abs(a - 2 * b + c);
    n++;
  }
  return sum / n;
}

/** Steepest slope (rise per metre) within a 60 m box around (x,z). */
function maxGrad(x, z) {
  const e = 8;
  const dx = (H.heightAt(x + e, z) - H.heightAt(x - e, z)) / (2 * e);
  const dz = (H.heightAt(x, z + e) - H.heightAt(x, z - e)) / (2 * e);
  return Math.hypot(dx, dz);
}

const best = [];
for (let x = -7000; x <= 7000; x += 200) {
  for (let z = -7000; z <= 7000; z += 200) {
    const g = H.heightAt(x, z);
    if (g < 120 || g > 700) continue; // in the mountains, not under water
    for (let k = 0; k < 16; k++) {
      const yaw = (k * Math.PI) / 8;
      const [fx, fz] = fwd(yaw);
      // the crest: highest ground on the view ray 150..450 m ahead
      let crest = -Infinity;
      let crestD = 0;
      for (let d = 150; d <= 450; d += 25) {
        const h = H.heightAt(x + fx * d, z + fz * d);
        if (h > crest) {
          crest = h;
          crestD = d;
        }
      }
      const rise = crest - g;
      if (rise < 120) continue; // must poke well above the eye line
      const cx = x + fx * crestD;
      const cz = z + fz * crestD;
      const sharp = crestSharpness(cx, cz, yaw);
      if (sharp < 6) continue; // a rounded hill would not show a sawtooth
      // relief stacked behind the crest, so the frame spans several LOD rings
      let far = -Infinity;
      let near = Infinity;
      for (let d = 600; d <= 4000; d += 200) {
        const h = H.heightAt(x + fx * d, z + fz * d);
        far = Math.max(far, h);
        near = Math.min(near, h);
      }
      best.push({
        x,
        z,
        ground: +g.toFixed(1),
        y: +(g + EYE_AGL).toFixed(1),
        yaw: +yaw.toFixed(2),
        crestD,
        crest: +crest.toFixed(0),
        rise: +rise.toFixed(0),
        sharp: +sharp.toFixed(1),
        crestGrad: +maxGrad(cx, cz).toFixed(2),
        spread: +(far - near).toFixed(0)
      });
    }
  }
}

best.sort((a, b) => b.sharp * b.rise - a.sharp * a.rise);
console.log(`seed ${SEED}: ${best.length} candidates`);
for (const c of best.slice(0, 10)) console.log(JSON.stringify(c));

const pick = best[0];
if (pick) {
  console.log(
    `\neye (${pick.x},${pick.z}) y=${pick.y} yaw=${pick.yaw}  crest ${pick.crest} m at ${pick.crestD} m, ` +
      `grad ${pick.crestGrad}, sharpness ${pick.sharp}`
  );
  console.log(`map ('#' above the eye, '+' within 60 m below, '.' within 200 m):`);
  for (let j = -10; j <= 10; j++) {
    let row = '';
    for (let i = -14; i <= 14; i++) {
      const h = H.heightAt(pick.x + i * 50, pick.z + j * 50);
      row += h > pick.y ? '#' : h > pick.y - 60 ? '+' : h > pick.y - 200 ? '.' : ' ';
    }
    console.log(`z${String(pick.z + j * 50).padStart(6)} |${row}|`);
  }
}
