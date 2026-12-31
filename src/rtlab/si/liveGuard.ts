// liveGuard.ts - S4: the optional live fps guard. Off by default. Shrinks the mesh distance only
// while a real mesh is drawn and the median frame is slow; grows it back only after a full mesh
// has been fast for a while. Keeps the timestamped history rows in result.meshScaleLog.

export interface GuardConfig {
  intervalMs: number; window: number; highMs: number; lowMs: number;
  minScale: number; stepDown: number; stepUp: number; growCooldownMs: number;
}

export interface GuardState {
  guardAt: number; lastShrinkMs: number; meshScale: number;
}

export function updateGuard(cfg: GuardConfig, st: GuardState, enabled: boolean,
  samples: number[], rasterSlotOn: boolean, fadeA: number, fps: number,
  result: Record<string, unknown>): void {
  if (!enabled || performance.now() < st.guardAt) return;
  st.guardAt = performance.now() + cfg.intervalMs;
  if (samples.length < cfg.window) return;
  const v = samples.slice(-cfg.window).sort((a, b) => a - b);
  const med = v[Math.floor(v.length / 2)]!;
  const meshDrawn = rasterSlotOn && fadeA > 0;
  const fullMesh = rasterSlotOn && fadeA >= 0.99;
  const now = performance.now();
  if (med > cfg.highMs && meshDrawn) {
    st.meshScale = Math.max(cfg.minScale, st.meshScale * cfg.stepDown);
    st.lastShrinkMs = now;
  } else if (med < cfg.lowMs && fullMesh && now - st.lastShrinkMs >= cfg.growCooldownMs) {
    st.meshScale = Math.min(1, st.meshScale * cfg.stepUp);
  }
  const row = { t: Number((now / 1000).toFixed(1)), medianMs: Number(med.toFixed(2)),
    scale: Number(st.meshScale.toFixed(3)), a: Number(fadeA.toFixed(2)), mesh: meshDrawn ? 1 : 0,
    fps: Number(fps.toFixed(1)) };
  (result.meshScaleLog as unknown[]).push(row);
  console.error('[C22] guard', JSON.stringify(row));
}
