/* treegenCheap/flowers.js - PT.15 CP1: TreeGen's own plants/flowers.js
 * (threejs-tree-gen 2.6.1, MIT, Copyright (c) 2026 SamG-Coder and contributors;
 * full licence text in node_modules/threejs-tree-gen/LICENSE) copied here and
 * changed ONLY where primitive COUNTS are decided:
 *   stem tube segments   12 -> 5 (cheap L0) / 3 (L1)   [growFlowers]
 *   floret count         x0.35 (L0) / x0.15 (L1), min 2, each survivor scaled
 *                        about its own centre by sqrt(1/keep) clamp 1.6
 *                        [blossom's disc florets + cluster's florets]
 * Primitive resolutions (tube/bead/blade) come from the surfaces.js copy next
 * to this file; every position, colour and UV rule is unchanged.
 * Level 0 is the untouched original behaviour. */
import { fieldHeads, fieldLeaves } from './field-flowers.js'
import { bluebells, poker, troutLily } from './inflorescences.js'
import { frame, surfaces, cheapLevel } from './surfaces.js'
import { Vector3, Color } from 'three'
import { cover } from './catalog.js'
import { NEAR_HEAD_V1 } from '../../../config/forbNearHead.ts'
import { buildNearHeadUnit } from '../../../render/veg/nearHeadUnit.ts'
import { hash1 } from '../../../render/veg/nearYarrowPetal.ts'
const { PI, cos, sin } = Math
const up = new Vector3(0, 1, 0)
const radial = (a) => new Vector3(cos(a), 0, sin(a))
// PT.16 00:10 F: fireweed petal = rounded obovate (narrow claw, broad blade,
// round tip cap) instead of the 3-row diamond.
// user 12-17 ref_fireweed: petal hue pulled toward violet, sepals dark red-purple
const FIREWEED_VIOLET = new Color('#a85ad6')
const FIREWEED_SEPAL = new Color('#6e1f48')
// a narrow lance: full at the base, tapering straight to a point (rows 2 = 3 samples)
function sepalProfile(t) {
  return Math.max(0.02, 1 - t * 0.98)
}
function racemePetalProfile(t) {
  // PT.16 00:30 F2: fuller rounded obovate petal - the outer half keeps its
  // width almost to the end and closes on a blunt round cap (was a skinny
  // diamond ending in a point).
  const claw = Math.min(1, 0.20 + 0.80 * Math.min(1, t / 0.45))
  const tip = t > 0.62 ? Math.sqrt(Math.max(0.08, 1 - Math.pow((t - 0.62) / 0.38, 2))) : 1
  return claw * tip
}
// PT.16 00:30 M3: marsh marigold = 5 broad but separate rounded petals:
// narrow claw at the centre, widest over the outer half, blunt round tip, so
// the five petals show real spacing between them instead of one fat blob.
function marshPetalProfile(t) {
  const claw = 0.22 + 0.78 * Math.pow(Math.min(1, t / 0.42), 0.8)
  const tip = t > 0.68 ? Math.sqrt(Math.max(0.03, 1 - Math.pow((t - 0.68) / 0.32, 2))) : 1
  return claw * tip
}
const shifted = (p, d, x) => p.clone().addScaledVector(d, x)
const tint = (colour, t) => colour.clone().multiplyScalar(t)
// PT.16 00:05: the REAL near-head daisy head unit (nearHeadUnit.ts): L0 is the
// live daisy template, L1 is a coarser head (16 rays, 3 segments, 16 dome
// sides, 3 rings, fewer rim bullets) still built by the same code. Each head
// is built with its own plant seed so the vertex shader's per-petal jitter
// (pitch/yaw/length/fold/roll + round tip cap) is baked like the live daisy.
const UNIT_L1_CFG = {
  ...NEAR_HEAD_V1, petalsLower: 16, petalSegments: 3, domeSides: 16, domeRings: 3, bulletRimCount: 8,
}
const nhCol = new Color()
// Palette straight from NEAR_HEAD_V1 (no new colours): rays petalLit with the
// near-head edge/outer/root-contact shading, dome bulletTop darkened at the
// occluded rim, rim bullets bulletGap -> bulletTop along t, collar/calyx leaf.
// rayDarken()'s neighbour band (headRayShade.glsl): a share of the rays lie UNDER
// the next one along one edge; that edge darkens toward neighbourShade, gone by
// the tip. The live hashes key on the ray azimuth; here on the ray index.
const rayHash = (p, salt) => { const v = Math.sin(p * 12.9898 + salt * 78.233) * 43758.5453; return v - Math.floor(v) }
function neighbourBand(petal, t, side) {
  if (petal === undefined || rayHash(petal, 17) < 0.62) return 0
  const castSide = rayHash(petal, 5) < 0.5 ? -1 : 1
  if (side !== castSide) return 0
  return NEAR_HEAD_V1.neighbourDark * (1 - Math.min(1, Math.max(0, (t - 0.75) / 0.25)))
}
function oxeyeColour(layer, t, side, leaf, shadeScale = 0.93, petal) {
  if (layer === 0) {
    // the dome's colour + floret grain are painted into the leaf atlas panel 3
    // (paintNearHeadDiscAlbedo); the vertex colour is only the material scale
    return nhCol.setRGB(1, 1, 1).multiplyScalar(0.9)
  }
  if (layer === 1 || layer === 2) {
    const lit = NEAR_HEAD_V1.petalLit, rootTint = NEAR_HEAD_V1.petalRootTint
    const rootK = Math.max(0, 1 - t / 0.14)
    let r = lit[0] * (1 + (rootTint[0] - 1) * rootK)
    let g = lit[1] * (1 + (rootTint[1] - 1) * rootK)
    let b = lit[2] * (1 + (rootTint[2] - 1) * rootK)
    let m = 1 - (1 - NEAR_HEAD_V1.outerDark) * t * t
    m *= 1 - NEAR_HEAD_V1.contactDark * Math.exp(-14 * t)
    if (Math.abs(side) > 0.5) m *= NEAR_HEAD_V1.edgeDark
    if (side === 0) m *= 1 - NEAR_HEAD_V1.petalFoldShade
    const over = neighbourBand(petal, t, side), ns = NEAR_HEAD_V1.neighbourShade
    r = r * m + (ns[0] - r * m) * over
    g = g * m + (ns[1] - g * m) * over
    b = b * m + (ns[2] - b * m) * over
    return nhCol.setRGB(r, g, b).multiplyScalar(shadeScale)
  }
  if (layer === 5) {
    // rim bullets: the live shader adds its own key boost/axis normal here; the
    // leaf material recomputes normals, so keep the ring a pale gold close to
    // the dome (gold bumps, not dark teeth) with a slight lit-tip gradient.
    // the live bullet: bulletTop, its base falling toward bulletGap at the dome
    const bt = NEAR_HEAD_V1.bulletTop, bg = NEAR_HEAD_V1.bulletGap
    const k = 0.35 + 0.65 * t
    return nhCol.setRGB(bg[0] + (bt[0] - bg[0]) * k, bg[1] + (bt[1] - bg[1]) * k,
      bg[2] + (bt[2] - bg[2]) * k).multiplyScalar(shadeScale)
  }
  return nhCol.copy(leaf)
}
const turn = Math.PI * (3 - Math.sqrt(5))
// PT.15 CP1: cheap levels draw fewer florets but grow each survivor about its
// own centre by sqrt(1/keep) (clamp 1.6) - the same rule the card LODs used, so
// the head keeps its silhouette and density instead of going sparse.
const floretKeep = () => (cheapLevel() ? 0.35 : 1)
const florets = (n, keep = floretKeep()) =>
  keep >= 1 ? n : Math.max(2, Math.round(n * keep))
const floretGrow = (n, m) => (m >= n ? 1 : Math.min(1.6, Math.sqrt(n / m)))

// Half-width, tip elevation and midrib arch in units of bloom radius.
// Iris falls and pea-shaped lupine florets vary within a single whorl.
const petalProfiles = {
  whorl: [0.44, 0.26, -0.13],
  rayBand: [0.173, -0.092, 0.122],
  hat: [0.239, -0.91, 0.043],
  flannel: [0.143, 0.01, 0.067],
  goblet: [0.381, 1.19, -0.21],
  chalice: [0.315, 0.88, -0.192],
  tickseed: [0.29, 0.045, 0.1],
  tormentil: [0.56, 0.26, -0.025],
  ice: [0.042, 0.22, 0.04],
  gerbera: [0.085, 0.015, 0.083],
  woodPoppy: [0.66, 0.57, -0.12],
  primrose: [0.49, 0.27, 0.056],
  fiveSpot: [0.65, 0.89, -0.26],
  anemone: [0.54, 0.35, -0.12],
  cup: [0.69, 0.7, -0.14],
  lily: [0.32, 0.68, -0.07],
  wool: [0.205, -0.04, 0.095],
  star: [0.38, 0.62, -0.22],
  marsh: [0.42, 0.16, -0.02], // PT.16 00:30 M3: narrower so the 5 petals have clear gaps (was 0.56 fat overlap)
  raceme: [0.46, -0.04, 0.095],
  umbel: [0.43, -0.04, 0.095],
}
const centres = {
  whorl: 0.13,
  rayBand: 0.41,
  hat: 0.18,
  flannel: 0.379,
  goblet: 0.16,
  chalice: 0.12,
  tickseed: 0.28,
  tormentil: 0.19,
  ice: 0.165,
  gerbera: 0.3,
  woodPoppy: 0.18,
  primrose: 0.16,
  cone: 0.37,
  cup: 0.15,
  lily: 0.15,
  eye: 0.31,
  daisy: 0.31,
}

function blossom(brush, base, axis, r, colour, plant, mini = false) {
  const { bead, tube, blade, headMesh } = brush
  const { form, core, s, rng, leaf } = plant
  const discCol = core
  const direction = frame(axis)
  const phase = rng() * PI
  const iris = form === 'iris',
    lily = form === 'lily',
    cup = form === 'cup',
    wool = form === 'wool'
  const cone = form === 'cone',
    susan = plant.p.species === 'Black-eyed Susan',
    poppy = plant.p.species === 'Common Poppy'
  const rays = form === 'spire' ? 3 : form === 'umbel' ? 5 : s.count
  const layered = form === 'ice' || form === 'gerbera'
  const disc = susan ? 0.335 : (centres[form] ?? 0.245)
  const [halfWidth, tipElevation, midrib] = petalProfiles[form] ?? [
    2.3 / rays,
    cone ? -0.43 : -0.04,
    0.095,
  ]
  if (form === 'daisy' && cheapLevel()) {
    // PT.16 00:05: oxeye = the REAL near-head daisy unit (unit head triangles +
    // NEAR_HEAD_V1 colours), not a blade/bead re-creation. Per-head seed bakes
    // the near-head shader's per-petal jitter + round tip so it cannot read as a
    // circular gear of identical straps.
    const unit = buildNearHeadUnit(cheapLevel() === 1 ? NEAR_HEAD_V1 : UNIT_L1_CFG, rng())
    headMesh(unit, base, axis, r,
      (layer, t, side, petal) => oxeyeColour(layer, t, side, leaf, 0.93, petal))
    return
  }
  if (form === 'spire' && cheapLevel() === 1)
    bead(base, axis, 0.42 * r, 0.46 * r, colour, 6, 3) // violet core packs the spike
  else bead(shifted(base, axis, -0.08 * r), axis, 0.21 * r, 0.16 * r, leaf, 6, 3)
  // user 12-17 "fireweed too skinny, too symmetric" vs ref_fireweed: the flower is
  // bilateral - two broad upper petals close together, two narrower lower ones spread
  // apart, dark narrow sepals showing in the gaps, stamens hanging down. aUp = the
  // world-up direction inside this flower's petal plane (frame() angle).
  const fwUp = form === 'raceme' && rays === 4
  const aUp = fwUp ? Math.atan2(direction(PI / 2).y, direction(0).y) : 0
  const fwA = [0.74, -0.74, PI - 0.88, -(PI - 0.88)] // upper R/L, lower R/L (rad from up)
  for (let i = 0; i < rays; i++) {
    // PT.16 00:30 F2: fireweed petals are not a clock face - per-petal yaw,
    // length, width, tilt and torsion are hashed independently (was symmetric)
    const aJit = form === 'raceme' ? (rng() - 0.5) * (fwUp ? 0.16 : 0.52) : 0.09 * sin(13 * i + phase)
    const a = fwUp ? aUp + fwA[i] + aJit : phase + (2 * PI * (i + aJit)) / rays
    const lower = fwUp && i >= 2
    const inner = i % 2 === 1
    const dir = direction(a)
    const reach = r * (fwUp ? (lower ? 0.84 : 0.94) + 0.14 * rng()
      : form === 'raceme' ? 0.72 + 0.48 * rng() : 0.88 + 0.21 * rng())
    const marked = form === 'fiveSpot' || (iris && !inner) || (lily && inner) || form === 'eye'
    let width = r * halfWidth,
      rise = r * tipElevation,
      length = reach,
      arch = midrib * r
    if (layered) {
      const tier = i % 3
      length *= 1 - tier * 0.17
      rise += r * tier * (form === 'ice' ? 0.17 : 0.081)
    }
    if (iris) {
      width = r * (inner ? 0.135 : 0.385)
      length = reach * (inner ? 0.37 : 1)
      rise = r * (inner ? 0.86 : -0.54)
      arch = r * (inner ? -0.1 : 0.44)
    }
    if (form === 'raceme') {
      width *= fwUp ? (lower ? 0.70 : 0.88) * (0.92 + 0.16 * rng()) // ~0.8x as wide as long (ref), lower narrower
        : 1.38 * (0.74 + 0.52 * rng()) // PT.16 00:35 F3: broad + clearly varied
      length *= 1.15
    }
    const shade = tint(colour, 0.9 + rng() * 0.25)
    if (fwUp) shade.lerp(FIREWEED_VIOLET, 0.5) // ref_fireweed reads violet-magenta, not hot pink
    if (form === 'spire' && i === 0) shade.lerp(core, 0.49)
    if (form === 'spire') {
      // PT.15 CP1fix2: the cheap L0 petals were ~1.4x the base spike's, so
      // scale the spire's width/rise/length by 0.7 there (L1 keeps the cheap
      // 2x1 tessellation and its own size).
      const sc = cheapLevel() === 1 ? 0.22 : 1
      width = r * (i === 0 ? 0.63 : 0.36) * sc
      rise = r * (i === 0 ? 0.88 : 0.41) * sc
      length = r * (i === 0 ? 0.58 : 0.71) * sc
    }
    const fringe = form === 'fringe'
    const options = {
      panel: marked ? 2 : 1,
      shape: wool || form === 'eye' ? 0.86 : cup ? 0.5 : form === 'raceme' || form === 'marsh' ? 0.9 : 0.62,
      flare: cup ? 0.58 : form === 'marsh' ? 0.25 : 0.82, // PT.16 21:40: open almost flat petals
      fold: cup ? 0.51 : form === 'marsh' ? 0.10 : form === 'raceme' ? 0.10 + 0.12 * rng() : 0.21,
      ripple: cup ? 0.21 : form === 'marsh' ? 0 : 0.095,
      phase: a,
      rows: mini || layered ? 5 : 12,
      cols: layered ? 3 : mini ? 4 : 8,
    }
    if (form === 'marsh') options.profile = marshPetalProfile
    if (form === 'marsh') width *= 0.9 + 0.18 * rng()
    if (form === 'raceme') options.torsion = (rng() - 0.5) * 0.8
    // PT.15 CP1fix2: folded petals at cheap L0 (3x2 gives a real fold), only
    // the far L1 keeps the flat 2x1 quad.
    if (form === 'spire' && cheapLevel()) { options.rows = cheapLevel() === 1 ? 2 : 2; options.cols = cheapLevel() === 1 ? 2 : 1 }
    // PT.16 00:10 F: rounded obovate raceme petals with an explicit profile,
    // 4 rows x 2 cols at L0 (round tip cap resolves), flat 1x1 at L1
    if (form === 'raceme' && cheapLevel()) {
      // PT.16 LOD match: L1 2x1 rows (root to tip, same outline); a 1-row cheap
      // blade spans only t 0.28..0.92 and read as smaller, holed flowers
      options.rows = cheapLevel() === 1 ? 4 : 2; options.cols = cheapLevel() === 1 ? 2 : 1
      options.profile = racemePetalProfile
    }
    // PT.16 00:30: fireweed petals overlap at the centre (small 0.06 r root);
    // marsh keeps a small gap at the claw
    const petalBase = form === 'raceme' ? shifted(base, dir, 0.06 * r)
      : form === 'marsh' ? shifted(base, dir, 0.12 * r)
        : base
    const riseJit = form === 'raceme' ? (0.34 * rng() - 0.17) * r : (0.13 * rng() - 0.06) * r
    const archJit = form === 'raceme' ? arch + (rng() - 0.5) * 0.09 * r : arch
    blade(petalBase, axis, dir, length, width, rise + riseJit, archJit, shade, options)
    if (fringe)
      for (const tilt of [-0.12, 0.12])
        blade(base, axis, direction(a + tilt), reach * 1.14, width * 0.41, 0.18 * r, 0, shade, {
          ...options,
          rows: 5,
          cols: 2,
        })
  }
  // user 12-17: three narrow dark sepals in the petal gaps (behind the petals), the
  // same flat 2-tri quad at L0 and L1 so both levels show them
  if (fwUp && cheapLevel()) {
    for (const sa of [0, PI / 2, -PI / 2]) { // top + side gaps (the stamens fill the bottom one)
      const a = aUp + sa + (rng() - 0.5) * 0.3
      blade(shifted(base, axis, -0.03 * r), axis, direction(a), r * (1.0 + 0.2 * rng()), 0.11 * r,
        -0.06 * r, 0, tint(FIREWEED_SEPAL, 0.9 + 0.2 * rng()), { panel: 1, shape: 0.3, flare: 0.82, fold: 0,
          ripple: 0, phase: a, rows: 2, cols: 1, profile: sepalProfile })
    }
  }
  // PT.16 CP-C: white stamens of a fireweed flower (L0 only); 12-17: they hang DOWN
  // out of the lower gap like ref_fireweed (three stamens + a longer style)
  if (form === 'raceme' && cheapLevel() === 1) {
    const from = shifted(base, axis, 0.06 * r)
    for (let i = 0; i < 4; i++) {
      const style = i === 3
      const sd = direction((fwUp ? aUp + PI : phase) + (style ? 0.05 : (i - 1) * 0.36))
      const to = shifted(from, sd, (style ? 1.25 : 0.85 + 0.1 * rng()) * r).addScaledVector(axis, 0.3 * r)
      tube(from, to, 0.02 * r, 0.006 * r, new Color(style ? '#fbf7fb' : '#efe4ee'), 3)
    }
  }
  if (iris) return
  if (wool) {
    for (let i = 0; i < 7; i++) {
      const c = shifted(base, direction((i * PI) / 3), i === 6 ? 0 : 0.205 * r).addScaledVector(
        axis,
        r * 0.12,
      )
      bead(c, axis, r * 0.113, r * 0.125, tint(core, 0.9), 8)
      for (let k = 0; k < 5; k++)
        bead(
          shifted(c, direction(k * turn), r * 0.069).addScaledVector(axis, 0.106 * r),
          axis,
          0.029 * r,
          0.052 * r,
          new Color('#dbad36'),
          4,
          2,
        )
    }
    return
  }
  if (form === 'star') {
    const tip = shifted(base, axis, 0.59 * r)
    tube(base, tip, 0.052 * r, 0.034 * r, core)
    bead(tip, axis, 0.07 * r, 0.13 * r, tint(colour, 0.71))
    return
  }
  const h = r * (form === 'hat' ? 0.67 : cone ? 0.37 : susan ? 0.24 : 0.14)
  const centre = shifted(base, axis, r * (form === 'hat' ? 0.59 : 0.074))
  if (form === 'raceme') bead(centre, axis, r * disc, h, core, 4, 1, 'bud') // PT.16 21:00: 8-tri centre, not 6x3
  else if (form === 'marsh' && cheapLevel())
    bead(centre, axis, r * disc, h, discCol, 6, 3, 'bud') // PT.16 00:35 M3: round 6x3 centre, not a square
  else bead(centre, axis, r * disc, h, poppy ? new Color('#a2973d') : discCol, mini ? 6 : 16, mini ? 3 : 7)
  if (poppy)
    for (let k = 0; k < 10; k++) {
      const side = direction((k * PI) / 5)
      tube(
        shifted(centre, axis, h * 1.04),
        shifted(centre, side, r * disc).addScaledVector(axis, 0.041 * r),
        0.013 * r,
        0.006 * r,
        new Color('#ded790'),
        4,
      )
    }
  if (mini) return
  if (form === 'whorl' || form === 'goblet' || form === 'chalice') {
    for (let i = 0; i < 6; i++) {
      const dir = direction((i * PI) / 3)
      const tip = shifted(base, axis, r * (form === 'whorl' ? 0.24 : 0.64)).addScaledVector(
        dir,
        0.11 * r,
      )
      tube(base, tip, 0.015 * r, 0.012 * r, core, 5)
      bead(tip, axis, 0.033 * r, 0.11 * r, core)
    }
    return
  }
  const filaments = lily || poppy || cup || ['marsh', 'anemone', 'fiveSpot'].includes(form)
  const countFull = lily ? 6 : filaments ? 27 : cone || susan ? 117 : 94
  // CP1fix3: a doubled head count needs fewer disc florets per head to hold
  // the 8k tris gate; the white rays (form.js:88) stay at full count.
  const count = florets(countFull, form === 'daisy' && cheapLevel() ? 0.08 : floretKeep())
  const fgrow = floretGrow(countFull, count) // PT.15: survivors grow, clamp 1.6
  for (let k = 0; k < count; k++) {
    const dir = direction(k * turn + 0.075 * sin(k * 7.3))
    const t = poppy ? 0.88 + 0.11 * rng() : Math.sqrt((k + 0.5 + 0.23 * sin(k * 2.88)) / count)
    const pt = shifted(centre, dir, r * disc * t).addScaledVector(axis, h * Math.sqrt(1 - t * t))
    if (cone || form === 'fringe') {
      const ray = axis.clone().addScaledVector(dir, t).normalize()
      const end = shifted(pt, ray, r * (cone ? 0.115 : 0.29) * (0.63 + 0.57 * rng()))
      tube(pt, end, 0.034 * r * fgrow, 0.008 * r * fgrow, core, 4)
      bead(end, ray, 0.015 * r * fgrow, 0.034 * r * fgrow, new Color(cone ? '#f08b19' : '#dcd3fc'), 4, 2)
      continue
    }
    if (filaments) {
      const end = shifted(pt, axis, r * (lily ? 0.59 : 0.14) * (0.72 + rng() * 0.42)).addScaledVector(
        dir,
        r * (lily ? 0.2 : 0.092),
      )
      tube(pt, end, 0.009 * r, 0.007 * r, lily ? colour : core, 4)
      pt.copy(end)
    }
    bead(
      pt,
      axis,
      r * (0.023 + 0.009 * sin(k * 1.81)) * fgrow,
      r * (lily ? 0.069 : 0.041) * fgrow,
      tint(discCol, 0.88 + rng() * 0.5),
      5,
      3,
    )
  }
}

function cluster(brush, base, r, colour, plant) {
  const { blade, tube, bead } = brush
  const { form, rng, leaf, core } = plant
  const bract = form === 'bract',
    flat = form === 'umbel',
    lily = form === 'lily'
  const spire = form === 'spire'
  const countFull = bract ? 5 : flat ? 14 : lily ? 3 : spire ? 32 : 20
  // PT.15 CP1 fix: 35% of 32 florets read as a few broad pea-flowers, not a
  // spike. Keep the full whorl at L0/L1 (the spike silhouette needs density);
  // per-floret tessellation is cut in blossom() instead to hold the tris gate.
  const count = spire && cheapLevel() === 1 ? 26
    : form === 'raceme' && cheapLevel() ? 21 // PT.16 21:00: 16 open + 5 tip buds per stem
      : florets(countFull, spire ? (cheapLevel() === 2 ? 0.19 : 1) : floretKeep())
  const fgrow = spire ? 1 : floretGrow(countFull, count)
  const height = bract ? 0.22 : flat || lily ? 0 : form === 'raceme' ? 0.38 : 0.31
  const axis = radial(rng() * PI * 2)
    .multiplyScalar(0.08 + 0.2 * rng())
    .add(up)
    .normalize()
  const dir = frame(axis)
  // PT.16 00:30 Y3: yarrow head = clusters of REAL near-yarrow florets
  // (nearYarrowPetal.ts = forbHeadYarrow.frag.glsl yarrowPetal: 4-6 fat
  // overlapping oval petals around a cream button), not invented 5-blade stars.
  // L0: 7 sub-clusters x (9 ring + 1 centre) = 70 florets/head, 5 heads = 350.
  if (flat && cheapLevel()) {
    const L0 = cheapLevel() === 1
    // PT.16 LOD match: L1 = the same 7 x (9+1) layout, each floret a 2-tri dot
    const SUB = 7, R = 0.03, FL = 9
    const pr = 0.006
    const S = pr * 1.02 // floret petal radius (card -1..1 = 1.0)
    for (let k = 0; k < SUB; k++) {
      const t = Math.sqrt((k + 0.5) / SUB), a = k * turn
      const c0 = shifted(base, axis, 0.018 * (1 - t * t)).addScaledVector(radial(a), R * t)
      for (let f = 0; f <= FL; f++) {
        const fc = f === FL ? c0 : shifted(c0, axis, 0.002 * ((f * 7) % 3))
          .addScaledVector(radial(a + f * 2.4), 2.15 * pr * Math.sqrt((f + 0.5) / FL))
        const h0 = hash1(k * 19.1 + f * 7.3 + 1.7)
        const nP = 4 + Math.floor(hash1(k * 5.7 + f * 13.1 + 2.9) * 3) // 4..6 petals
        const rot = h0 * PI * 2
        // rim of the corymb a shade darker/cooler, centre lit (near shader vShade/rim)
        const rimK = 0.86 + 0.16 * (1 - t)
        const shade = rimK * (0.93 + 0.14 * hash1(k * 3.3 + f * 11.7 + 5.1))
        if (L0) brush.yarrowFloret(fc, axis, S, nP, rot, shade, core)
        else brush.yarrowDot(fc, axis, S, rot, shade)
      }
    }
    return undefined
  }
  // PT.16 20:30: pea-flower spire - 16 whorls x6, florets doubled, cylinder then
  // pointed tip, no cylinder core. L0/L1 same layout (fewer facets at L1).
  if (spire && cheapLevel()) {
    const L0 = cheapLevel() === 1
    const W = 16, per = 6
    const H = 0.26 // PT.16 20:40: shorter spike so thickness:length ~ 1:5
    tube(base, shifted(base, axis, H), 0.004, 0.0015, leaf, 4) // thin green rachis, visible
    for (let w = 0; w < W; w++) for (let j = 0; j < per; j++) {
      // PT.16 20:40: break the stacked tiers - per-floret height +-0.35 whorl
      // spacing and yaw +-0.4 rad jitter
      const t = Math.min(0.999, (w + 0.5) / W + (rng() - 0.5) * (0.7 / W))
      const side = dir(((j + 0.5 * (w & 1)) / per) * 2 * PI + 0.3 * w + (rng() - 0.5) * 0.8)
      // spike profile: cylinder up to t=0.7, then pointed tip
      const s = t < 0.7 ? 1 : 1 - 1.6 * (t - 0.7)
      const ped = 0.014 * 1.4 * s // reach x1.4
      const o = shifted(base, axis, t * H).addScaledVector(side, ped) // floret root at the pedicel end
      const out = side.clone().addScaledVector(axis, -0.35).normalize() // keel: out and down below the banner
      const shade = tint(colour, 0.88 + 0.25 * rng())
      if (t > 0.88) { // closed tip buds (rows 1 in bead = poles only = needle, so 2 rows at L0)
        bead(o, side.clone().addScaledVector(axis, 0.6).normalize(), 0.004, 0.006,
          shade.clone().lerp(new Color('#9aa070'), 0.4), L0 ? 4 : 3, L0 ? 2 : 1, 'bud')
        continue
      }
      // keel + wings: small pointed pod quad x1.4 (a rows-1 bead is a needle,
      // and 96 florets x 4 spikes cannot fit 6-tri beads under 2500 at L1)
      blade(shifted(o, out, -0.011 * s), axis, out, 0.028 * s, 0.0126 * s, 0, 0, shade, {
        rows: 1,
        cols: L0 ? 2 : 1,
      })
      // banner: saturated violet (pale patch only 1 in 4), upright ~65 deg not a skirt
      const ban = shade.clone()
      if ((w * per + j) % 4 === 0) ban.lerp(new Color('#f4eefc'), 0.2)
      blade(o, axis, side.clone().multiplyScalar(-0.4).addScaledVector(axis, 1.0).normalize(),
        0.022 * s, 0.02 * s, 0.004, -0.003, ban, { shape: 0.9, fold: 0.35, rows: 1, cols: 2 })
    }
    return undefined
  }
  let flower
  const rachis = form === 'raceme' ? leaf.clone().lerp(new Color('#7a3346'), 0.8) : leaf
  const rw = form === 'raceme' && cheapLevel() ? 0.6 : 1 // PT.16 21:10: rachis x0.6
  if (height) tube(base, shifted(base, axis, height), 0.004 * rw, 0.0015 * rw, bract ? colour : rachis)
  for (let k = 0; k < count; k++) {
    const t = (k + 0.5) / count
    // PT.16 00:10 F: fireweed conical raceme - per-flower scale and outward
    // offset x 1.0 at the bottom -> 0.4 at the top (8-12 cm wide at the base)
    const cone = form === 'raceme' ? 1 - 0.6 * t : 1
    // PT.16 21:00: raceme flowers alternate sides along the stem (slight spiral)
    const side = form === 'raceme' ? dir((k % 2 ? 0 : PI) + 0.35 * Math.sin(k * 1.7)) : dir(k * (bract ? PI : turn))
    const origin = shifted(base, axis, t * height)
    if (bract) {
      blade(origin, axis, side, 0.098 * (1 - 0.31 * t), 0.021, 0.165, 0.005, colour, {
        panel: 1,
        fold: 0.78,
        shape: 1.24,
        flare: -0.53,
        rows: 11,
      })
      blade(origin, axis, side, 0.094 * (1 - 0.31 * t), 0.012, 0.157, 0.005, tint(colour, 0.82), {
        panel: 1,
        fold: -0.25,
        shape: 1.2,
        flare: -0.53,
      })
      const tip = shifted(origin, axis, 0.15).addScaledVector(side, 0.024)
      tube(origin, tip, 0.009, 0.005, core)
      bead(tip, axis, 0.005, 0.009, new Color('#49283a'))
      bead(shifted(tip, axis, 0.009), axis, 0.004, 0.003, new Color('#ffe394'))
      continue
    }
    const offset = flat ? r * 2.35 * Math.sqrt(t)
      : lily ? 0.068
        : form === 'raceme' ? (0.025 + 0.01 * rng()) * cone // PT.16 00:10 F: 2-3 cm pedicels, conical
          : 0.041 * (1 - 0.76 * t) * (spire && cheapLevel() === 1 ? 0.6 : 1)
    const joint = shifted(origin, side, offset).addScaledVector(
      axis,
      flat ? 0.08 - 0.023 * t
        : lily ? 0.083 + 0.043 * rng()
          : form === 'raceme' ? offset + 0.005 // 45 deg up-out pedicel
            : 0.02,
    )
    const outward = side
      .clone()
      .addScaledVector(axis, flat ? 4 : lily ? 0.79 : form === 'raceme' ? 1 : 0.31 + t)
      .normalize()
    if (lily && (!flower || joint.z > flower.point.z)) flower = { point: joint, view: outward }
    tube(origin, joint, 0.0023, 0.0011, leaf, 5)
    if (height && t > 0.76) bead(joint, outward, 0.006 * (form === 'raceme' ? cone : 1),
      0.013 * (form === 'raceme' ? cone : 1), tint(colour, 0.94))
    else
      blossom(brush, joint, outward, r * (flat ? 0.49 : lily ? 0.78 : 1 - 0.5 * t) * fgrow
        * (spire && cheapLevel() === 1 ? 1 - 0.72 * t : 1)
        * (form === 'raceme' ? 0.55 * cone : 1), colour, plant, !lily)
  }
  return flower
}

function foliage(brush, stem, plant, index) {
  if (plant.s.stems) return fieldLeaves(brush, stem, plant, index)
  const { form, leaf, rng, p } = plant
  const fan = ['iris', 'bells', 'torch'].includes(form),
    broad = form === 'bract',
    marsh = form === 'marsh' || form === 'fiveSpot'
  const basal =
    ['gerbera', 'woodPoppy'].includes(form) ||
    fan ||
    form === 'anemone' ||
    form === 'marsh' ||
    form === 'eye' ||
    form === 'wool'
  const fine = ['fringe', 'cup', 'umbel', 'anemone'].includes(form) || p.species === 'Garden Cosmos'
  if (form === 'trout') {
    for (const sign of [-1, 1])
      brush.blade(
        stem(0.03),
        up,
        radial(index * turn).multiplyScalar(sign),
        0.29,
        0.093,
        0.22,
        0.08,
        leaf,
        { fold: 0.32, shape: 0.65, phase: index },
      )
    return
  }
  const count = form === 'torch' ? 11 : fan ? 6 : broad ? 4 : form === 'marsh' ? 3 : basal ? 6 : form === 'raceme' ? (cheapLevel() ? 9 : 13)
    : form === 'spire' ? (cheapLevel() ? 10 : 8)
      : form === 'umbel' ? 10 : 8
  for (let k = 0; k < count; k++) {
    const t = form === 'marsh' ? k / Math.max(1, count - 1) : k / count
    const a = fan ? index * turn + k * PI + 0.2 * rng() : index * turn + k * turn
    const side = radial(a)
    const root = stem(basal ? 0.035 : 0.08 + t * 0.73)
    if (form === 'wool' && k < 4)
      brush.blade(
        stem(0.3 + 0.153 * k),
        up,
        side,
        0.072,
        0.021,
        0.13 - 0.019 * k,
        0.011,
        tint(leaf, 1.36),
      )
    const length = (0.14 + 0.093 * rng()) * (1 - 0.62 * t)
    const c = form === 'marsh' && cheapLevel()
      ? tint(new Color('#3d6b25'), 0.85 + 0.3 * rng()) // PT.16 21:40: dark glossy green marsh leaves
      : tint(leaf, (0.64 + 0.7 * rng()) * (0.88 + 0.36 * t))
    if (form === 'ice') {
      for (const angle of [a, a + PI])
        brush.blade(root, up, radial(angle), length, 0.032, 0.069, 0.032, c, { fold: 0.9, shape: 0.45 })
    } else if (form === 'primrose') {
      brush.blade(root, up, side, length, 0.071, 0.021, 0.013, c, { shape: 0.48, fold: 0.16 })
    } else if (form === 'tormentil' || form === 'tickseed') {
      const joint = shifted(root, side, length * 0.53).addScaledVector(up, 0.058)
      brush.tube(root, joint, 0.003, 0.002, leaf)
      for (const angle of [-0.84, 0, 0.84])
        brush.blade(
          joint,
          up,
          radial(a + angle),
          length * 0.62,
          form === 'tormentil' ? 0.034 : 0.014,
          0.032,
          0.012,
          c,
          { rows: 7, cols: 4, ripple: 0.27 },
        )
    } else if (form === 'gerbera' || form === 'woodPoppy') {
      const end = shifted(root, side, length * 1.32).addScaledVector(up, 0.13)
      brush.tube(root, end, 0.005, 0.002, leaf)
      for (const step of [0.33, 0.63, 0.92]) {
        const joint = root.clone().lerp(end, step)
        for (const sign of [-1, 1])
          brush.blade(
            joint,
            up,
            radial(a + sign * (1.27 - step * 0.68)),
            0.105,
            form === 'gerbera' ? 0.038 : 0.055,
            0.042,
            0.012,
            c,
            { rows: 6, cols: 4, ripple: 0.25 },
          )
      }
    } else if (fan || broad) {
      brush.blade(
        root,
        up,
        side,
        fan ? (form === 'torch' ? 0.13 + 0.34 * rng() : 0.054 + 0.21 * rng()) : 0.23,
        form === 'torch' ? 0.019 : fan ? 0.012 : 0.071,
        fan ? (form === 'iris' ? 0.44 : 0.19) + 0.43 * rng() : 0.31,
        form === 'torch' ? 0.17 : 0.075,
        c,
        { fold: 0.24, rows: 12 },
      )
    } else if (marsh) {
      // PT.16 CP-H: compact low mound of round/kidney leaves (0.11 x 0.11, shape 0.95, flare 0.1)
      // PT.16 21:40: distinct round/kidney leaves on petioles at varied heights,
      // tilted 15-35 deg up toward the outside -> domed mound of shingles
      const marshCheap = form === 'marsh' && cheapLevel()
      // PT.16 23:20: domed leaf mound - inner leaves (small k, near centre) high
      // 10-18 cm and steeper 25-40 deg; outer leaves 3-8 cm and flatter 6-14 deg
      const jointH = marshCheap
        ? (0.086 + 0.2 * t) + (0.143 + 0.085 * t) * rng()
        : form === 'fiveSpot' ? 0.035 : form === 'marsh' ? 0.03 + 0.07 * rng() : 0.04 + 0.12 * rng()
      const joint = shifted(root, side, form === 'marsh' ? length * 0.7 : length).addScaledVector(up, jointH)
      brush.tube(root, joint, 0.004, 0.002, leaf)
      const size = form === 'fiveSpot' ? 0.085 : 0.08 + 0.02 * rng()
      if (form === 'marsh') {
        const R = size * 1.55 // PT.16 00:30 M3: fewer (3/stem) but bigger heart leaves
        const tilt = marshCheap
          ? (0.10 + 0.34 * t) + (0.15 + 0.11 * t) * rng()
          : 0.15 + 0.35 * rng() // 10-30 deg up toward the outside
        const n = up.clone().addScaledVector(side, -tilt).normalize() // leaf plane normal: mostly UP
        const out = side.clone().addScaledVector(n, -side.dot(n)).normalize() // in-plane away from stem
        // PT.16 23:15: round cordate leafDisc (fan from notch apex to scalloped
        // rim, planar uv) - no wedge stars; narrow ~34 deg V notch at the petiole
        // PT.16 23:45 M2: deep heart notch 1.2 rad, pleated bowl, polar uv veins fan
        brush.leafDisc(joint, n, out, R, 1.35, c, cheapLevel() === 1 ? 16 : 5, 0.22, 1, a)
      } else {
        brush.blade(joint, up, side, size, 0.05, size * (0.27 + 0.43 * rng()), -0.018, c, {
          shape: 0.38,
          flare: -0.56,
          fold: 0.37,
          ripple: 0.07,
        })
      }
    } else if (form === 'spire') {
      if (cheapLevel()) {
        // PT.16 20:30: palmate leaves in a low mound - 9 leaflets, petioles 0.12-0.25 m, 10-35% height
        const rootS = stem(0.10 + 0.25 * (k / Math.max(1, count - 1)))
        const plen = 0.12 + 0.13 * rng()
        const tip = shifted(rootS, side, plen * 0.85).addScaledVector(up, plen * 0.45)
        brush.tube(rootS, tip, 0.002, 0.001, leaf, 4)
        const leafN = 9
        for (let j = 0; j < leafN; j++)
          brush.blade(tip, up, radial(a + (j * 2 * PI) / leafN), 0.09, 0.02, 0.02, 0.01, c, {
            shape: 0.62,
            rows: 2, // PT.16 LOD match: L1 keeps the oval leaflet (1 row = star quad)
            cols: cheapLevel() === 1 ? 2 : 1,
          })
      } else {
        const tip = shifted(root, side, 0.135).addScaledVector(up, 0.086)
        brush.tube(root, tip, 0.002, 0.001, c, 4)
        for (let j = 0; j < 8; j++)
          brush.blade(tip, up, radial(a + (j * 2 * PI) / 8), 0.081, 0.011, 0.035, 0.01, c, {
            cols: 2,
            rows: 4,
          })
      }
    } else {
      const width = fine ? 0.009 : form === 'raceme' ? 0.015 : basal ? 0.03 : 0.023
      brush.blade(root, up, side, length, width, basal ? 0.2 * rng() + 0.068 : length * 0.43, 0.032, c, {
        ripple: 0.1,
        ...(form === 'umbel' && cheapLevel() ? { rows: 2 } : {})
      })
      if (fine)
        for (let j = 1; j <= 6; j++) {
          const u = j / 8
          const point = shifted(root, side, length * u).addScaledVector(
            up,
            length * 0.43 * u + 0.128 * u * (1 - u),
          )
          brush.blade(
            point,
            up,
            radial(a + (j % 2 ? 1 : -1) * 0.71),
            length * 0.42,
            0.005,
            0.018,
            0.013,
            c,
            { cols: 2, rows: cheapLevel() === 1 ? 1 : cheapLevel() === 2 ? 2 : 4 },
          )
        }
    }
  }
}

export function growFlowers(p, batch, rng) {
  const s = cover[p.species],
    form = s.form
  const brush = surfaces(batch, p)
  const special = fieldHeads[form] ?? { bells: bluebells, torch: poker, trout: troutLily }[form]
  const clustered = !!special || ['bract', 'raceme', 'spire', 'umbel', 'lily'].includes(form)
  const count = p.density
    ? Math.max(
        1,
        Math.round(
          (s.stems ?? (clustered ? 4 : 7)) *
            p.density *
            (p.variant === 'sparse' ? 0.5 : p.variant === 'peak' ? 1.55 : 1),
        ),
      )
    : 0
  const fade = p.variant === 'faded' ? 0.55 : 0
  const leaf = new Color(p.leaf).lerp(new Color('#bc903f'), fade)
  const tips = new Color(p.tips).lerp(new Color('#dcb78a'), fade)
  const plant = { s, form, leaf, core: new Color(s.core), p, rng }
  const heads = form === 'daisy' && cheapLevel() ? 5 // PT.16 00:05: real 1224-tri daisy heads, budget <= 8000
    : form === 'umbel' && cheapLevel() ? 5 // PT.16 23:45 Y2: 5 heads to hold 77 florets/head + centres under 8k
      : count
  const buds = form === 'daisy' && cheapLevel() ? 4 : 0 // PT.16 21:25: 4 closed round buds on shorter stems
  let bloomFocus,
    score = -Infinity
  const phase = rng() * PI * 2
  for (let i = 0; i < heads + buds; i++) {
    const budStem = i >= heads
    const dir = radial(i * turn + phase + 0.23 * rng())
    // PT.16 23:15: marsh marigold stalks upright and clustered above the mound
    // (species spread 0.69 -> 0.13 at cheap: head x <= ~0.5 mound radius, tilt <= 25 deg)
    const spread = Math.sqrt((i + 0.2) / (heads + buds)) * (form === 'marsh' && cheapLevel() ? 0.32 : p.spread)
    const stature =
      s.stature ??
      (form === 'ice' || form === 'primrose' ? 0.55 : form === 'wool' ? 0.62 : clustered ? 0.6 : form === 'marsh' ? 0.35 : 0.86)
    // PT.16 23:20: marsh flower heights varied ~+-4 cm (some among the leaves, some above)
    const height = (budStem ? 0.55 : 1) * stature
      * (form === 'marsh' && cheapLevel() ? 1.65 + 0.55 * rng() : 0.82 + 0.32 * rng()) - 0.14 * spread
    const curve = (rng() - 0.5) * 0.093 * p.variation
    const bend = radial(i * turn + phase + PI / 2)
    const stem = (t) => {
      const point = dir.clone().multiplyScalar(spread * (0.25 + 0.54 * t) + 0.026 * sin(t * PI))
      point.addScaledVector(bend, curve * sin(PI * t))
      point.y = height * t - 0.014
      point.x += p.lean * height * t + (p.variant === 'windswept' ? 0.21 * t * t : 0)
      return point
    }
    // PT.16 21:10: raceme stem x0.5 thinner (real ~5 mm)
    const width = form === 'raceme' ? 0.0043 * 0.5 : form === 'bract' || form === 'torch' ? 0.01 : 0.0043
    // PT.15: 12 stem segments at full detail, 5 / 3 at cheap L0 / L1
    const segs = cheapLevel() === 1 ? 5 : cheapLevel() === 2 ? 3 : 12
    for (let j = 0; j < segs; j++) {
      const t0 = j / segs
      const stemCol = form === 'raceme'
        ? leaf.clone().lerp(new Color('#7a3346'), Math.min(1, Math.max(0, (t0 - 0.4) / 0.6)) * 0.9)
        : leaf
      brush.tube(
        stem(j / segs),
        stem((j + 1) / segs),
        width * (1 - j / (3 * segs)),
        width * (1 - (j + 1) / (3 * segs)),
        stemCol,
      )
    }
    foliage(brush, stem, plant, i)
    const head = stem(1)
    const r = s.size * (0.9 + rng() * 0.34) * (form === 'wool' ? 1.32 : 1) *
      (form === 'daisy' && cheapLevel() ? 0.9 : 1) // PT.16 21:25: heads 0.70 -> 0.9 so they read from the normal view
      * (form === 'marsh' && cheapLevel() ? 0.66 : 1) // PT.16 21:40: marigold flower ~3.5 cm across
    if (budStem) { // closed round white-green bud bead 5x2 ('bud' opt-out = round)
      brush.bead(head, up, r * 0.26, r * 0.34, leaf.clone().lerp(tips, 0.5), 5, 2, 'bud')
      continue
    }
    const colour = form === 'raceme'
      ? tint(new Color('#c2338a'), 0.92 + 0.16 * rng()) // PT.16 00:10 F: magenta c2338a
      : form === 'marsh' && cheapLevel() ? new Color().setRGB(1.14, 0.60, 0.0) // PT.16 00:50 M4: saturated golden yellow (was pale lemon)
        : tint(tips, 1 + (rng() - 0.5) * p.variation * 0.68)
    const closed = p.variant === 'buds' && i % 4 !== 0
    // Prefer a high unobstructed stem toward the default camera.
    const selected = !closed && head.y + head.z * 0.7 > score
    if (selected) {
      score = head.y + head.z * 0.7
      const offset = form === 'lily' || form === 'umbel' ? 0.09 : clustered ? 0.15 : 0
      const size = form === 'lily' || form === 'umbel' ? 0.155 : clustered ? 0.2 : r * 1.23
      const point = shifted(head, up, offset).multiplyScalar(p.height)
      const view = dir
        .clone()
        .addScaledVector(up, clustered ? 0.46 : form === 'iris' ? 0.88 : 1.73)
        .normalize()
      bloomFocus = [...point, size * p.height, ...view]
    }
    if (closed) {
      brush.bead(head, up, r * 0.27, r * 0.52, colour)
      brush.bead(shifted(head, up, -r * 0.27), up, r * 0.29, r * 0.32, leaf)
    } else if (clustered) {
      const flower = special
        ? special(brush, head, dir, r, colour, plant)
        : cluster(brush, head, r, colour, plant)
      if (flower && selected)
        bloomFocus = [
          ...flower.point.clone().multiplyScalar(p.height),
          (flower.radius ?? r * 1.22) * p.height,
          ...flower.view,
        ]
    } else
      blossom(
        brush,
        head,
        dir
          .clone()
          .multiplyScalar(form === 'marsh' && cheapLevel() ? 0.08 + 0.28 * rng() : 0.19 + rng() * 0.77)
          .add(up)
          .normalize(),
        r,
        colour,
        plant,
      )
  }
  const foliageMesh = batch.geometry()
  foliageMesh.computeVertexNormals()
  if (batch.headNorms) {
    const na = foliageMesh.getAttribute('normal')
    const hn = batch.headNorms
    for (let i = 0; i < hn.length; i += 4) na.setXYZ(hn[i], hn[i + 1], hn[i + 2], hn[i + 3])
    na.needsUpdate = true
  }
  foliageMesh.userData.bloomFocus = bloomFocus
  return { foliage: foliageMesh, leaves: count }
}
