/* grassKinds.ts - the grass kinds (grass, moss, turf) and their tier draws.
 *
 * A KIND is one material plus one TierDraw per LOD tier. Tier k draws the first
 * blades_k slots of each patch's blade sequence (a low-discrepancy order), so a
 * tier change THINS the field in place instead of re-rolling it - that is why
 * the tiers are separate geometries, not one geometry with a per-patch count.
 * Adding a kind: a config block in GRASS_V1, a material in grassMaterial.ts, and
 * one `makeKind` call in GrassSystem. Nothing else.
 * Quality: the preset's blade multiplier cuts every tier EXCEPT the near one
 * (cutting tier 0 showed bare ground between spikes on the low preset). */
import type * as THREE from 'three';
import type { GrassKindTuning, GrassTier } from '../../config/grass';
import { makeBladeGeo, makeTuftGeo } from './grassGeometry';
import { FAN, ROWS_CURVE, ROWS_LEAF, ROWS_TURF, curveTiers, fansForTier, layoutParams, rowsForTier, rowsTipHeavy, tierDistances } from './grassLayout';
import { REAL_V1 } from '../../config/realism';
import { realGroupArmed } from '../shared/realDefines';
import { TierDraw } from './grassTierDraw';

/** How a kind's blades are shaped. */
export type KindForm = 'blade' | 'tuft' | 'turf';

export interface KindDraw {
  cfg: GrassKindTuning;
  mat: THREE.ShaderMaterial;
  form: KindForm;
  tiers: TierDraw[];
  /** the tier ladders the buckets draw a PREFIX of (makeBladeGeo output: the slot-major
   * vertex + index stream, no instance attributes). Kept for the one other consumer of
   * the near ladder — the clump card atlas bakes its cells from tier 0
   * (render/grass/clumpCardAtlas.ts, CP2.8). */
  tierGeo: THREE.BufferGeometry[];
  /** tier boundaries, metres (grassLayout.tierDistances, not cfg.tiers[].distM:
   * the continuous share curve decides where a tier has enough slots) */
  tierD: number[];
  /** the share curve's inputs (layoutParams(cfg)): the CPU twin for
   * grassLayout.slotPrefix, so the bucketer never re-derives r0/sMin */
  layout: ReturnType<typeof layoutParams>;
}

/** Slots per patch on tier i (multiple of 16, at least 16). */
function tierBlades(tier: GrassTier, i: number, qScale: number): number {
  const scale = i === 0 ? 1 : qScale;
  return Math.max(16, Math.round((tier.blades * scale) / 16) * 16);
}

function tierGeometry(
  form: KindForm,
  blades: number,
  i: number,
  nCurve: number,
  tuftK = 0,
  curveRows: readonly number[] = ROWS_CURVE
): THREE.BufferGeometry {
  if (form === 'tuft') return makeTuftGeo(blades);
  // tuft fans: the turf carpet is one fan ladder - K everywhere or 3.
  if (form === 'turf') return makeBladeGeo(blades, tuftK > 0 ? tuftK : FAN, ROWS_TURF);
  return makeBladeGeo(
    blades,
    fansForTier(i, nCurve, tuftK),
    rowsForTier(i, nCurve, curveRows),
    i === 0 ? ROWS_LEAF : undefined
  );
}

export function makeKind(
  cfg: GrassKindTuning,
  mat: THREE.ShaderMaterial,
  form: KindForm,
  qScale: number,
  group: THREE.Group,
  tuftK = 0
): KindDraw {
  const nCurve = form === 'blade' ? curveTiers(cfg) : 1;
  const prefix = form === 'tuft' ? 'tuft' : form === 'turf' ? 'turf' : 'grass';
  /* CP2.2b R2: the real arm re-spaces the CURVED near ladder on the tip-heavy
   * formula (same row count, so no buffer, no vertex count and no index stream
   * moves). Unarmed this is ROWS_CURVE, the shipped constant - live geometry is
   * built by the same code as before, not by an identity value. */
  const curveRows =
    form === 'blade' && realGroupArmed('SHAPE')
      ? rowsTipHeavy(ROWS_CURVE.length, REAL_V1.grass.shape.rowTipExp)
      : ROWS_CURVE;
  const tierGeo: THREE.BufferGeometry[] = [];
  const tiers = cfg.tiers.map((t, i) => {
    const blades = tierBlades(t, i, qScale);
    const ladder = tierGeometry(form, blades, i, nCurve, tuftK, curveRows);
    tierGeo.push(ladder);
    const draw = new TierDraw(ladder, blades, mat, `${prefix}_${t.distM}m_${blades}`);
    for (const m of draw.meshes) group.add(m);
    return draw;
  });
  return { cfg, mat, form, tiers, tierGeo, tierD: tierDistances(cfg), layout: layoutParams(cfg) };
}

/** `?gThin=<f>` (PT.10a, bench only): scale a kind's tier slot counts and
 * bladesNear by f - the INSTANCE COUNT only, never the blade width. distM stays
 * and both numbers scale together, so tierDistances and sMin (last.blades /
 * bladesNear) are unchanged; only how many blades the ladder holds shrinks.
 * The caller must hand the SAME result to the material (uBladesNear is the rank
 * gate), exactly as for `?gNearD`. f >= 1 returns the input untouched. */
export function thinKind(cfg: GrassKindTuning, f: number): GrassKindTuning {
  if (!(f > 0) || f >= 1) return cfg;
  const r16 = (n: number): number => Math.max(16, Math.round((n * f) / 16) * 16);
  return {
    ...cfg,
    bladesNear: r16(cfg.bladesNear),
    tiers: cfg.tiers.map((t) => ({ ...t, blades: r16(t.blades) }))
  };
}

/** `?gTierCut=0.3` (bench only, docs/G8_PERF.md): price ONE tier's triangles per
 * frame by not submitting that fraction of its patches. The tier is named by its
 * ladder slot count (`?gTierCutSlots`, default the 12 288 blade tier - the
 * biggest single draw at every cam). `cut = 0` is the shipped path. */
export function applyTierCut(kinds: readonly KindDraw[], cut: number, slots: number): void {
  if (cut <= 0) return;
  for (const k of kinds) for (const t of k.tiers) if (t.blades === slots) t.benchCut = cut;
}
