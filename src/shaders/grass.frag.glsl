/* grass.frag.glsl - shade a blade (or moss tuft) so it belongs to the
 * ground it grew out of: the albedo IS that ground's own colour, and the key,
 * ambient, wetness, cloud shade and aerial perspective are the same terms
 * shaders/terrain.frag.glsl and shaders/scatter.frag.glsl compute at the same
 * world point.
 * Spaces: world for lighting and fog, view depth for fog; vUp is blade-local
 *   (0 at the root, 1 at the tip, 1.25 at the point).
 * Inputs (varyings, from grass.vert.glsl):
 *   vWorld/vNormal world position and shading normal (blended toward the patch's
 *              ground normal in the vertex; flipped to the camera side here since
 *              the ribbon is DoubleSide - see the note at the shading block)
 *   vColour    the blade's own linear albedo: the plant palette (config/grass.ts
 *              lush/straw, mixed by the GROUND's macro dry field) x the macro
 *              brightness swing x a per-blade jitter, pulled toward the ground's
 *              own albedo under the blade. Computed in the vertex shader, because
 *              the palette is per blade, not per pixel.
 *   vViewZ     view depth for the fog
 *   vKeep      1 = solid, <1 = screen-door dissolve near the draw edge
 * Uniforms:
 *   uRootShade/uTipShade float albedo multipliers at the root and the tip
 *   uMidribGain/uBladeEdge float across-width fold: centre gain, edge shade
 *   uRootAo    float ambient occlusion at the root (the contact shadow)
 *   uTranslucency float back-lit glow strength at the tip
 *   (the straw/green choice and the ground pull happen in the vertex shader: the
 *    palette is per blade, and reading the macro field per pixel would make one
 *    blade two colours)
 * plus the shared key/sky/fog/cloud/rain bundle the lib chunks declare.
 * Outputs: linear HDR, fogged, then tone-mapped and encoded by the renderer's
 *   chunks, exactly like the terrain and the rocks.
 * Invariants:
 *   - the blade has NO albedo texture. Its colour is the ground's own mean
 *     albedo fetched per patch, so a field cannot be a different green from the
 *     soil under it, which is the failure mode of every stock grass shader.
 *   - the root is both darker in albedo and more occluded: the dark alone reads
 *     as dirt, the AO alone reads as a shadow map, and together they read as
 *     ground coming through the field (the PV-b gate is "the ground texture is
 *     mostly hidden within 20 m", i.e. the ground must still be *implied*).
 *   - the dissolve is a screen-door discard on a 4x4 ordered dither, decided
 *     before any lighting: blades are opaque, unsorted, depth-writing, so an
 *     alpha blend would need sorting and would brighten the fog behind them.
 *   - no specular on moss (uTranslucency/uWet are the only sheen): a shiny
 *     tuft reads as plastic.
 * How to change safely: the key and the aerial perspective are the shared
 *   chunks `vegKeyLight`/`vegAtmosphere` (lib/vegLight.glsl, lib/atmosFog.glsl)
 *   - materials disagreeing about the sun is the "vegetation from another
 *   game" artifact, so a lighting change lands in the chunk, not here.
 * Pipeline: dissolve -> bladeFragDebug -> bladeFragAlbedo -> bladeFragLight ->
 *   vegAtmosphere; the stages are grass/bladeFrag*.glsl, symptom map in
 *   docs/CODEMAP.md. */
#include "lib/vegFrag.glsl"

uniform float uRootShade;
uniform float uTipShade;
uniform float uMidribGain; // albedo gain on the blade's centre line
uniform float uFoldScale; // how much of the across-blade shading applies (config/perfLook.ts)
uniform float uBladeEdge; // albedo shade at |vAcross| = 1 (the fold)
/* The crease: (halfWidth, dark, minPx) - the dark core on the blade axis and
 * the blade screen width below which it is dropped (config/grass/bladeDetail.ts,
 * mask in grass/bladeCrease.glsl). (0,0,0) = the arm off. */
uniform vec3 uCrease;
/* The backlight lobe: (exponent, gain, tipShare) - how tight the sun-facing
 * lobe is, how much albedo an edge-on blade transmits, and how much of that is
 * tip-weighted (config/grass/bladeDetail.ts). gain 0 = the arm off. */
uniform vec3 uBack;
/* The veins: (ridges across the full width, normal tilt) - the fine lengthwise
 * furrows that tilt the shading normal across the blade, dropped when their
 * pitch aliases. tilt 0 = the arm off. */
uniform vec2 uVein;
/* The hairline rule: (px, fade) - the screen width at or below which a blade
 * counts as a hairline, and how far it trades its screen-door dots for solid
 * coverage at reduced tone (config/grass/bladeDetail.ts). fade 0 = the arm off. */
uniform vec2 uHair;
uniform float uRootAo;
/* RL1.7 CP1.7: the ambient up-bias `k` in `normalize(n + (0,k,0))` (grass/bladeFragLight).
 * It was the literal 1.5 until the sward's interior needed to move it without touching the
 * tips; live reads GRASS_V1.bladeAmbientUp, which IS 1.5, so the live field is unchanged. */
uniform float uAmbUp;
uniform float uTranslucency;
/* low specular sheen, Blinn at roughness ~0.6 - a
 * blade is a waxy tube, not a mirror. 0 for moss (a shiny tuft is plastic). */
uniform float uSpecular;
#ifdef G_SHADE
uniform float uDensDark; // sward shade: in-sward AO floor at full cover density
#endif
/* The soft tip: the last band of `up` dissolves on the
 * same 4x4 dither as the far edge, so a blade tip (and a moss crown) ends in noise
 * instead of a straight cut - the macro shot's "wall of pale blades with hard
 * silhouette edges". Blades are opaque and depth-writing, so this is the only soft
 * edge available without sorting; (from, to) in `up`, from config/grass.ts. */
uniform vec2 uTipFade;
/* isolation views (shared bag; terrain.frag declares the same). */
uniform int uDebugView;

varying float vUp;
varying vec3 vColour;
#ifdef G_SHADE
varying float vSun;  // canopy shade at the blade's root (sward shade)
varying float vDens; // patch grass density feeding the in-sward AO
#endif
/* the blade population draw, for view ?dbg=52. */
varying float vStraw;
/* signed across-width coordinate and the blade's rounding direction
 * (0 for moss). `n = normalize(vNormal + vRound * vAcross)` tilts the face
 * normal toward +-the blade's own width at the edges, so each flat card has a
 * LIT and a DARK side - the hard-ribbon complaint. */
varying float vAcross;
/** RL2.13e: the blade's own coin, from grass.vert.glsl (the keep rule below). */
varying float vCoin;
varying vec3 vRound;
/* Stages (one per file, like grass.vert.glsl): the moss grain, the crease mask,
 * the isolation views, the albedo, and the lighting. Order matters:
 * bladeFragAlbedo calls bladeMossGrain and bladeCreaseMask, bladeFragDebug
 * reports that same mask, and every stage reads the varyings declared above. */
#include "grass/bladeFragMoss.glsl"
#include "grass/bladeCrease.glsl"
#include "grass/bladeFootprint.glsl" // RL2.13: the projected blade width, read by the albedo and the lobes
#include "grass/bladeFragDebug.glsl"
#include "grass/bladeFragAlbedo.glsl"
#include "grass/bladeVein.glsl"
#include "grass/bladeBacklight.glsl"
#include "grass/bladeSheen.glsl" // CP2.5: the tip sheen (declared before bladeFragLight calls it)
#include "grass/bladeSpecGroup.glsl" // the transmission + sheen group, one define (RL2.13)
#include "grass/bladeFragLight.glsl"

void main() {
#ifdef KILL_ALLFRAG
  // cost-probe arm (debug/kills.ts `?gk=ALLFRAG`): solid colour before the
  // dissolve - the blade fragment's floor. Absent define: identical program.
  gl_FragColor = vec4(0.1, 0.3, 0.1, 1.0); return;
#endif
  // The dissolve first: a pixel that is not drawn must not pay for lighting. One
  // dither carries both fades - the far edge (vKeep) and the soft tip (uTipFade) -
  // because a second discard test would just be the same threshold twice.
  float keep = vKeep * (1.0 - smoothstep(uTipFade.x, uTipFade.y, vUp));
  /* A hairline blade (arm `?gHair=1`): once the card is a pixel or less wide its
   * own coverage is already fractional, so the screen-door dissolve stops being
   * an anti-alias and becomes a row of dots. Such a blade draws solid and trades
   * the dots for tone instead - a continuous line, dimmed by the share of the
   * pixel it misses. fwidth(vAcross) is the across-blade change per pixel, so
   * 2/fwidth is the blade's screen width. */
  float hair = 0.0;
  float hairGate = 0.0; // the WIDTH ramp alone, not scaled by the fade's gain
  if (uHair.y > 0.0) {
    float px = bladeScreenPx(); // RL2.13: the one projected-width owner (bladeFootprint)
    float thin = 1.0 - smoothstep(0.0, max(uHair.x, 1e-3), px);
    hair = uHair.y * thin;
    hairGate = thin;
  }
  /* RL2.13e: on a hairline blade the keep is a PER-BLADE decision, not a per-pixel 4x4
   * screen door - dissolve() on a stem narrower than a pixel is a row of pale dots, the
   * same disease as the RL2.11 dotted square, and a stem that thin either is there or is
   * not. The gate is the WIDTH ramp, not `hair`: the fade's gain dims the tone, and a
   * dot row is not dimmer for being pale - it is still a dot row. Both are 0 on live and on
   * every blade wide enough for the door to antialias, so the mix folds away there. */
  dissolve(mix(keep, step(vCoin, keep), hairGate));

  vec4 dbg;
  if (bladeFragDebug(dbg)) { gl_FragColor = dbg; return; }

  float up = clamp(vUp, 0.0, 1.0);
  vec3 lit = bladeFragLight(bladeFragAlbedo(up), up);
  lit *= 1.0 - hair; // the coverage the solid line trades the dots for, before fog
  // Aerial perspective: the one shared expression (lib/atmosFog.glsl).
  lit = vegAtmosphere(lit, vWorld, vViewZ);
  gl_FragColor = vec4(lit, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
