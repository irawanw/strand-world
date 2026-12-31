/* grass/bladeDryness.glsl - stage 5: how dry this blade is, and the floor
 * colour under it.
 *
 * Every input is a WORLD function (position, hash): no distance term, so a
 * blade's colour cannot change as the player walks toward it.
 * Writes: bl.dryRaw   world dryness 0..1 (the drift field + per-slot noise)
 *         bl.dryT     dryRaw capped at uDryFieldMax (tints green blades)
 *         bl.straggler 0..1 random dead-blade draw (uDryMix of the slots)
 *         bl.straw    0/1 - this blade is straw-coloured. Straw is a per-blade
 *                     SHARE (meadowStrawShare(dryRaw) of the blades, picked by
 *                     the blade's own hash k.y), never a whole field turning gold.
 *         bl.soil     the floor colour under the blade (linear)
 * The ground shader paints its floor with the SAME meadowBase/meadowStrawShare
 * (lib/meadow.glsl), so the coverage-weighted blade mean equals the floor.
 * Inside a moss cushion (stubW) there is no straw: the stub is a green shoot. */

void bladeDryness(inout Blade bl) {
#ifdef MOSS
  // moss reads the macro dry/wet field: the dome is one colour, no stragglers
  bl.dryT = min(uDryFieldMax, smoothstep(uDryRamp.x, uDryRamp.y,
      bl.macro.y + (bl.h.w - 0.5) * 0.25));
  bl.straggler = 0.0;
  bl.straw = bl.dryT;
  bl.soil = bl.atlasB.rgb;
#else
  float dryField = grassClump(bl.xz / uFieldScaleM + 41.0);
  bl.dryRaw = smoothstep(uDryRamp.x, uDryRamp.y, dryField - 0.62 + (bl.h.w - 0.5) * 0.25);
  bl.dryT = min(uDryFieldMax, bl.dryRaw);
  bl.straggler = smoothstep(-0.03, 0.03, bl.k.y - (1.0 - uDryMix));
  bl.dryT *= 1.0 - bl.stubW;
  bl.straggler *= 1.0 - bl.stubW;
  bl.straw = step(bl.k.y, meadowStrawShare(bl.dryRaw)) * (1.0 - bl.stubW);
  #ifdef NEAR
  bl.soil = meadowBase(bl.xz, bl.dryRaw);
  #else
  // atlas B is the raw scan albedo; uSoilTint pulls it to the meadow floor colour
  bl.soil = mix(bl.atlasB.rgb, meadowBase(bl.xz, bl.dryRaw), uSoilTint);
  #endif
#endif
}
