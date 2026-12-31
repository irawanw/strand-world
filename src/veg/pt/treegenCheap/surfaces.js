/* treegenCheap/surfaces.js - PT.15 CP1: TreeGen's own plants/surfaces.js
 * (threejs-tree-gen 2.6.1, MIT, Copyright (c) 2026 SamG-Coder and contributors;
 * full licence text in node_modules/threejs-tree-gen/LICENSE) copied here and
 * changed ONLY in the primitive RESOLUTIONS, which become one module knob:
 *   tube  sides        -> level ? max(3, sides >> 1) : sides
 *   bead  sides, rows  -> level 1: 4, 2   level 2: 3, 1
 *   blade rows, cols   -> level 1: min(rows,4), 2   level 2: 2, 1
 * Every caller, UV/panel rule and colour rule is byte-identical to the
 * original. The planner's 16:10 direction: cheap primitives at GENERATION time
 * (like our own daisy head, ~2.4k tris) instead of post-collapsing the built
 * mesh (meshopt shards). setCheap is module state set by the pt worker right
 * before each createTree grow: L0 = setCheap(1), L1 = setCheap(2), same seed.
 * vite.config redirects TreeGen's own './surfaces.js' / './flowers.js' imports
 * to this folder (also in worker.plugins), so the package and our copies share
 * ONE module instance. Level 0 is the untouched original behaviour. */
let CHEAP = 0
/** 0 = original resolutions, 1 = L0 cheap, 2 = L1 cheaper. */
export function setCheap(level) { CHEAP = level | 0 }
/** Current level (read by the flowers.js copy). */
export function cheapLevel() { return CHEAP }
const maxSeam = (angle) => Math.max(0, Math.cos(angle)) ** 64
import { Vector3, Color } from 'three'
import { NEAR_HEAD_YARROW_V1 } from '../../../config/forbNearHeadYarrow.ts'
import { yarrowPetalOutline } from '../../../render/veg/nearYarrowPetal.ts'
const { PI, cos, sin, pow, abs } = Math
const up = new Vector3(0, 1, 0)
const shifted = (p, d, x) => p.clone().addScaledVector(d, x)
const tint = (colour, t) => colour.clone().multiplyScalar(t)
// Local units are fractions of the specimen height. Orient the flower's
// frame around its own axis so lateral florets open away from the stalk.
export function frame(axis) {
  const u = new Vector3().crossVectors(axis, abs(axis.x) < 0.9 ? new Vector3(1, 0, 0) : up).normalize()
  const v = new Vector3().crossVectors(axis, u)
  return (a) => u.clone().multiplyScalar(cos(a)).addScaledVector(v, sin(a))
}

export function surfaces(batch, p) {
  function vertex(pos, panel, u, v, c) {
    batch.vertex(
      pos.multiplyScalar(p.height),
      up,
      0.5 + 0.25 * ((panel % 2) + 0.055 + 0.89 * u),
      0.5 + 0.25 * ((panel >> 1) + 0.055 + 0.89 * v),
      c,
    )
  }
  function stitch(i, w) {
    batch.quad(i - w - 2, i - w - 1, i, i - 1)
  }
  function tube(from, to, radius, tip, colour, sides = 6, keep = false) {
    if (CHEAP && !keep) sides = Math.max(3, sides >> 1) // PT.15: half the ring, never a line
    const normal = to.clone().sub(from).normalize(),
      dir = frame(normal)
    for (let j = 0; j <= 1; j++)
      for (let i = 0; i <= sides; i++) {
        const pos = shifted(j ? to : from, dir((i * 2 * PI) / sides), j ? tip : radius)
        vertex(pos, 0, i / sides, j, tint(colour, j ? 1.08 : 0.91))
        if (j && i) stitch(batch.count - 1, sides)
      }
  }
  function bead(center, axis, width, height, colour, sides = 7, rows = 4, fruit) {
    if (CHEAP && fruit !== 'bud') { sides = CHEAP === 1 ? 4 : 3; rows = CHEAP === 1 ? 2 : 1 } // PT.15: coarse bead; 'bud' opts out -> round ellipse
    const dir = frame(axis)
    for (let j = 0; j <= rows; j++) {
      const a = PI * ((j + 0.016) / (rows + 0.032) - 0.5)
      const apple = fruit === 'apple'
      const z = sin(a)
      const base = shifted(center, axis, z * height * (apple ? 1 - 0.19 * z ** 10 : 1))
      for (let i = 0; i <= sides; i++) {
        const theta = (2 * PI * i) / sides
        let lobe = apple ? 1 - 0.089 * z + 0.026 * cos(5 * theta) * z * z : 1
        if (fruit === 'ribbed') lobe = 1 + 0.14 * cos(8 * theta) - 0.11 * z * z
        if (fruit === 'cone') lobe = 1 - 0.29 * z + 0.061 * cos(theta * 6 + 14 * a)
        if (fruit === 'persimmon') lobe = 1 + 0.042 * cos(4 * theta) - 0.09 * z
        if (fruit === 'pear') lobe = 1 + 0.36 * z - 0.109 * cos(z * 4)
        if (fruit === 'pear' || fruit === 'avocado') lobe *= 1 + 0.19 * z
        if (fruit === 'lemon') lobe = 1 - 0.115 * z * z + 0.032 * cos(9 * theta)
        if (fruit === 'peach' || fruit === 'apricot') lobe = 1 - 0.126 * maxSeam(theta)
        if (fruit === 'almond') lobe = 0.87 + 0.1 * cos(2 * theta) - 0.16 * z * z
        const shade = tint(colour, 0.74 + (0.4 * j) / rows)
        if (apple)
          shade.lerp(
            new Color('#f3ae46'),
            0.16 * (1 - z) * (0.5 + 0.5 * cos(theta * 3 + sin(theta * 17))),
          )
        vertex(shifted(base, dir(theta), width * cos(a) * lobe), 3, i / sides, j / rows, shade)
        if (i && j) stitch(batch.count - 1, sides)
      }
    }
  }
  // Loft a folded ribbon along a curved midrib. The arch and endpoint
  // elevations are independent so e.g. iris falls can turn back down.
  function blade(
    base,
    axis,
    dir,
    length,
    width,
    rise,
    arch,
    colour,
    {
      panel = 0,
      notch = 0,
      shape = 0.72,
      fold = 0.18,
      flare = 0,
      ripple = 0,
      rows: rowsIn = 8,
      cols: colsIn = 4,
      phase = 0,
      torsion = 0,
      profile = null, // PT.16 00:10 F: custom half-width profile t -> 0..1
    } = {},
  ) {
    // PT.15: a cheap blade keeps its outline with fewer rings and columns
    const rows = CHEAP ? Math.min(rowsIn, CHEAP === 1 ? 4 : 2) : rowsIn
    const cols = CHEAP ? Math.min(colsIn, CHEAP === 1 ? 2 : 1) : colsIn
    const across = dir.clone().cross(axis).normalize()
    for (let j = 0; j <= rows; j++) {
      // PT.16 20:30: a 1-row cheap blade (any cheap level) would sample t=0/1 where half is ~0 (invisible)
      const t = CHEAP && rows === 1 ? (j ? 0.92 : 0.28) : j / rows
      const half = profile
        ? width * profile(t)
        : width * (0.022 + pow(Math.max(0, sin(PI * t)), shape) * (1 + flare * (t - 0.5)))
      const mid = shifted(base, dir, length * t).addScaledVector(axis, rise * t + arch * 4 * t * (1 - t))
      for (let i = 0; i <= cols; i++) {
        const x = (i / cols) * 2 - 1
        const lift =
          fold * x * x + ripple * (sin(12 * t + phase + 6 * x) + 0.41 * sin(27 * t + 13 * x)) * t
        const twist = torsion * t * t
        const pos = shifted(mid, across, x * half * cos(twist)).addScaledVector(
          axis,
          half * (lift + x * sin(twist)),
        )
        if (notch) pos.addScaledVector(dir, -length * notch * t ** 6 * (1 - x * x))
        const light =
          (0.65 + 0.48 * Math.sqrt(t)) * (1 - 0.11 * abs(x) + 0.045 * sin(x * 12 + phase + t * 6))
        const shade = tint(colour, light)
        if (panel === 1 && p.species === 'Silk Floss Tree') {
          shade.lerp(new Color('#ffeab0'), Math.max(0, 1 - 1.76 * t))
          if (t < 0.45 && sin(57 * x + cos(19 * t)) > 0.75 && cos(48 * t + phase) > 0.35)
            shade.multiplyScalar(0.29)
        }
        if (panel === 1 && notch && t > 0.86 && abs(x) < 0.45) shade.multiplyScalar(0.46)
        if (panel === 1 && p.species === 'Blanketflower' && t < 0.68 + 0.045 * sin(6 * x))
          shade.setRGB(light * 0.63, light * 0.026, light * 0.008)
        if (panel === 1 && p.species === 'Flannel Flower' && t > 0.864)
          shade.multiply(new Color('#afbc77'))
        if (panel === 1 && p.species === 'Tidy Tips' && t > 0.71 + 0.043 * cos(5 * x))
          shade.setRGB(light, light, light * 0.94)
        if (panel === 1 && p.species === 'Royal Bluebell')
          shade.lerp(new Color('#d3d6ff'), 0.83 * (1 - t) ** 3)
        vertex(pos, panel, i / cols, t, shade)
        if (j && i) stitch(batch.count - 1, cols)
      }
    }
  }
  // PT.16 00:05: emit ONE triangle into the batch (headMesh needs direct
  // indexed triangles; reserve keeps idx room even if vertices did not grow).
  function tri(a, b, c) {
    if ((batch.triangles + 1) * 3 > batch.idx.length) batch.reserve(batch.capacity * 2)
    let i = batch.triangles * 3
    batch.idx[i] = a
    batch.idx[i + 1] = b
    batch.idx[i + 2] = c
    batch.triangles++
  }
  // PT.16 00:05: emit our REAL near-head daisy unit (nearHeadUnit.ts) in a
  // blossom's frame: X,Y = disc plane, +Z = face normal, units = head radius.
  // Single fixed texel (no UV stripes); per-layer normals give the dome/rays
  // real shading, colourOf(layer, t, side) supplies the NEAR_HEAD_V1 palette.
  function headMesh(unit, base, axis, r, colourOf, panel = 1) {
    const dir = frame(axis)
    const ex = dir(0), ey = dir(PI / 2), v0 = batch.count
    const uTex = 0.5 + 0.25 * ((panel % 2) + 0.055 + 0.89 * 0.5)
    const vTex = 0.5 + 0.25 * ((panel >> 1) + 0.055 + 0.89 * 0.5)
    let R = 1e-6, H = 1e-6
    for (let k = 0; k < unit.layer.length; k++) {
      if (unit.layer[k] !== 0) continue
      const x = unit.pos[3 * k], y = unit.pos[3 * k + 1], z = unit.pos[3 * k + 2]
      R = Math.max(R, Math.hypot(x, y))
      H = Math.max(H, abs(z))
    }
    for (let k = 0; k < unit.layer.length; k++) {
      const x = unit.pos[3 * k], y = unit.pos[3 * k + 1], z = unit.pos[3 * k + 2]
      const pos = base.clone().addScaledVector(ex, x * r).addScaledVector(ey, y * r).addScaledVector(axis, z * r)
      const layer = unit.layer[k]
      let nx = 0, ny = 0, nz = 1
      if (layer === 0) {
        // dome: outward normal of the unit half-ellipsoid
        const gx = x / (R * R), gy = y / (R * R), gz = z / (H * H)
        const l = Math.hypot(gx, gy, gz) || 1
        nx = gx / l; ny = gy / l; nz = gz / l
      } else if (layer === 5) {
        // rim bullets: mostly face-normal (the live bullet's key boost) with a
        // little radial lean, so the ring reads as gold bumps not dark teeth
        const rr = Math.hypot(x, y) || 1
        nx = (x / rr) * 0.15; ny = (y / rr) * 0.15; nz = 1
      } else if (layer === 4) {
        nz = -1 // calyx cup faces down
      }
      const nrm = ex.clone().multiplyScalar(nx).addScaledVector(ey, ny).addScaledVector(axis, nz).normalize()
      // The dome wears the flower atlas's BUMP panel (3) mapped across the disc
      // in its own plane (same disc UV convention as the live paint): the dot
      // grain + normal map gives the golden floret texture instead of a flat
      // yellow disc. Other layers stay on the single flat texel (no stripes).
      let uu = uTex, vv = vTex
      if (layer === 1 || layer === 2) {
        // the ray strap on the painted daisy-ray panel (flowerPanels.ts, panel 1):
        // u across (side -1..1), v along (t). Its alpha is the live round tip cut.
        uu = 0.5 + 0.25 * (1 + 0.055 + 0.89 * (0.5 + 0.5 * unit.side[k]))
        vv = 0.5 + 0.25 * (0 + 0.055 + 0.89 * unit.t[k])
      } else if (layer === 0) {
        const ua = 0.5 + 0.5 * (x / R), va = 0.5 + 0.5 * (y / R)
        uu = 0.5 + 0.25 * (1 + 0.055 + 0.89 * ua)
        vv = 0.5 + 0.25 * (1 + 0.055 + 0.89 * va)
      }
      batch.vertex(pos.multiplyScalar(p.height), nrm, uu, vv, colourOf(layer, unit.t[k], unit.side[k], unit.petal[k]))
      // growFlowers recomputes vertex normals for the merged mesh; keep the
      // real head unit's per-layer normals (dome/rays/bullets/collar/calyx)
      // exactly as nearHeadGeometry emits them.
      ;(batch.headNorms || (batch.headNorms = [])).push(batch.count - 1, nrm.x, nrm.y, nrm.z)
    }
    for (let i = 0; i < unit.idx.length; i += 3) tri(v0 + unit.idx[i], v0 + unit.idx[i + 1], v0 + unit.idx[i + 2])
  }
  // PT.16 23:45 M2: heart-shaped WRINKLED leaf bowl: 4 rings (s 0/0.35/0.7/1),
  // bowl lift cup*R*s^2 + pleats along the fan veins (sin 7th+phase + sin 17th),
  // deeper notch + lobes behind the stalk, soft point at th=PI (tip).
  // Polar uv (u=angle, v=s) fans the panel-1 stripes from the notch apex.
  function leafDisc(attach, normal, out, R, notch, colour, sides = 14, cup = 0.22, panel = 1, seedPhase = 0) {
    const across = out.clone().cross(normal).normalize()
    // PT.16 00:30: heart = sinus tucked at the petiole with the two rounded
    // lobes reaching behind it (was 0.6R, which left only a shallow notch).
    const C = shifted(attach, out, R * 0.42)
    const S = [0, 0.35, 0.7, 1]
    for (let j = 0; j <= 3; j++) {
      const s = S[j]
      for (let i = 0; i <= sides; i++) {
        const th = notch / 2 + (i / sides) * (2 * PI - notch) // theta 0 points back at the stem
        const r = R * (1 + 0.035 * cos(9 * th))
          * (1 + 0.12 * Math.pow(Math.max(0, -cos(th)), 4)) // soft point opposite the stalk
        const rim = shifted(C, out, -r * cos(th)).addScaledVector(across, r * sin(th))
        const lift = cup * R * s * s
          + R * s * (0.035 * sin(7 * th + seedPhase) + 0.015 * sin(17 * th))
        const pos = attach.clone().lerp(rim, s).addScaledVector(normal, lift)
        const sh = j === 3 ? 1.04 + 0.05 * sin(5 * th) : j === 2 ? 0.98 : j === 1 ? 0.92 : 0.86
        vertex(pos, panel, i / sides, s, tint(colour, sh))
        if (j && i) stitch(batch.count - 1, sides)
      }
    }
  }
  // PT.16 00:30 Y3: one milfoil floret = our REAL near-yarrow petal shape
  // (nearYarrowPetal.ts = the yarrowPetal SDF from forbHeadYarrow.frag.glsl):
  // 4-6 fat overlapping oval petals around the cream button (centreFrac),
  // emitted as real triangles in the corymb's plane. 3 tris per petal + a
  // 2-tri cream centre = 17 tris/floret at n=5. Colours are the same LINEAR
  // NEAR_HEAD_YARROW_V1 triples the near yarrow shader uses.
  const ycPetal = new Color()
  const ycRoot = new Color()
  const ycSide = new Color()
  const ycTip = new Color()
  const ycCentre = new Color()
  const ycCentreL = new Color()
  const ycMix = (out, a, b, t) => out.setRGB(
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  )
  function yarrowPetalColours(c) {
    // the near yarrow colours are linear; lift them a little so the white petals
    // stay white under the leaf material's sun (the near shader adds its own key)
    const WHITE = 1.22
    ycPetal.setRGB(c.petalCol[0], c.petalCol[1], c.petalCol[2])
    ycMix(ycRoot, c.petalCol, c.petalShadeCol, 0.20)
    ycMix(ycSide, c.petalCol, c.petalLightCol, 0.45)
    ycMix(ycTip, c.petalCol, c.petalLightCol, 0.90)
    for (const col of [ycRoot, ycSide, ycTip]) {
      col.multiplyScalar(WHITE)
      // counter the sky/ambient blue deficit: reference petals read cool white
      col.g *= 1.30; col.b *= 1.36
    }
  }
  // PT.16 LOD match: the L1 floret - one 2-tri diamond over the same footprint
  // (petal outline reaches ~0.98 S) in the same petal colours, so the L1 corymb
  // keeps L0's 70-floret layout instead of 7 big florets.
  function yarrowDot(center, axis, S, rot, shade) {
    yarrowPetalColours(NEAR_HEAD_YARROW_V1)
    const dir = frame(axis)
    const v0 = batch.count
    for (let q = 0; q < 4; q++) {
      ycPetal.copy(q % 2 ? ycSide : ycTip).multiplyScalar(shade)
      vertex(shifted(center, dir(rot - (q * PI) / 2), 0.92 * S), 1, 0.5, 0.5, ycPetal)
    }
    tri(v0, v0 + 1, v0 + 2)
    tri(v0, v0 + 2, v0 + 3)
  }
  function yarrowFloret(center, axis, S, n, rot, shade, centreCore = null) {
    const c = NEAR_HEAD_YARROW_V1
    const dir = frame(axis)
    const u = dir(0), v = dir(PI / 2)
    const outline = yarrowPetalOutline()
    yarrowPetalColours(c)
    // cream/tan button; seeded toward the species' own yellow core (p.core) so
    // the tiny centre reads against the white petals like the reference
    if (centreCore) {
      // golden-yellow near-yarrow button (p.core) - reference centres are warm
      // yellow dots against the white petals, not the same cream as the petals
      const gr = centreCore.r * 1.05, gg = centreCore.g * 0.90, gb = centreCore.b * 0.50
      ycCentre.setRGB(gr, gg, gb)
      ycMix(ycCentreL, [c.centreLightCol[0], c.centreLightCol[1], c.centreLightCol[2]], [gr, gg, gb], 0.55)
    } else {
      ycCentre.setRGB(c.centreCol[0], c.centreCol[1], c.centreCol[2])
      ycMix(ycCentreL, c.centreCol, c.centreLightCol, 0.75)
    }
    // petals: 3-tri fan per fat oval (nearYarrowPetal outlines), vertex-colour
    // ramp root shade -> side -> light rounded tip, per-floret shade + petal jitter
    for (let i = 0; i < n; i++) {
      const ang = rot + (i * 2 * PI) / n
      const rad = u.clone().multiplyScalar(cos(ang)).addScaledVector(v, sin(ang))
      const tan = u.clone().multiplyScalar(-sin(ang)).addScaledVector(v, cos(ang))
      const v0 = batch.count
      for (let q = 0; q < 5; q++) {
        const px = outline[q][0] * S, py = outline[q][1] * S
        const pos = center.clone().addScaledVector(rad, px).addScaledVector(tan, py)
        const col = q === 0 ? ycRoot : q === 1 || q === 4 ? ycSide : ycTip
        ycPetal.copy(col).multiplyScalar(shade)
        vertex(pos, 1, 0.5, 0.5, ycPetal)
      }
      tri(v0, v0 + 1, v0 + 2)
      tri(v0, v0 + 2, v0 + 3)
      tri(v0, v0 + 3, v0 + 4)
    }
    // cream button (centreFrac of the floret radius): 2-tri rotated quad just
    // above the petal roots, its four corners alternating cream/tan-seam so the
    // tiny centre reads as a bead cluster, not a flat sticker.
    const cr = c.centreFrac * S * 1.08
    const cb = center.clone().addScaledVector(axis, 0.004 * S)
    const vc = batch.count
    for (let q = 0; q < 4; q++) {
      const ang = rot + PI / 4 + (q * PI) / 2
      const pos = cb.clone().addScaledVector(u, cos(ang) * cr).addScaledVector(v, sin(ang) * cr)
      ycPetal.copy(q % 2 ? ycCentre : ycCentreL).multiplyScalar(shade)
      vertex(pos, 1, 0.5, 0.5, ycPetal)
    }
    tri(vc, vc + 1, vc + 2)
    tri(vc, vc + 2, vc + 3)
  }
  return { tube, bead, blade, leafDisc, headMesh, yarrowFloret, yarrowDot }
}
