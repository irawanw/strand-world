/* grass/bladeState.glsl - the per-blade state every grass stage reads and writes.
 *
 * The vertex shader is a pipeline of stages (see grass.vert.glsl main()). Each
 * stage takes `inout Blade bl` and fills the fields listed as its outputs here,
 * so a field has exactly one writer and "where does X come from" has one answer.
 *
 * Field          written by            meaning
 * h, g, k        bladePlace            hash streams (salts 1, 2, 3):
 *                                        h = jitter.xy, height draw, width draw
 *                                        g = yaw, sway phase, droop draw, carpet height draw
 *                                        k = curl, straw draw, density draw, spare (hue/cross/moss cull)
 * fh             bladeFormFlags        per-FAN-blade hash: yaw jitter, height jitter, splay, hue
 * xz             bladePlace            world XZ of the blade's root, metres
 * d              bladePlace            distance root -> camera XZ, metres
 * cell           bladePlace            the clump cell (floor(xz / uClumpCellM))
 * isTussock      bladePlace            1 = clumped tussock blade, 0 = base carpet blade
 * share, rank    bladePlace            distance share and this slot's rank in it
 * nearFanGrow    bladePlace            NEAR lattice: fan 1/2 grow-in weight (1 elsewhere)
 * stubW          bladeMossField        0..1 how far this blade is a short moss stub
 * mossMask       bladeMossField        0..1 the fine moss paint mask at the root
 * groundY, gN    bladeGround           ground height (m) and unit normal at the root
 * atlasA, atlasB bladeGround           patch atlas samples (A: cut heights + grass
 *                                        density, B: ground albedo + moss density)
 * isLeaf, isSeed bladeFormFlags        this fan blade is a leaf / a seed stem
 * fanSel         bladeFormFlags        one-hot fan 0/1/2 selector
 * shortKind      bladeFades            1 for the short-range kinds (edge shrink, no dither)
 * linT           bladeFades            0 = curved tier-0 shape, 1 = straight far quad
 * height         bladeBaseHeight ..    blade height, metres (several stages scale it)
 * stemH          bladeStem ..          fan 0's stem height: a leaf is rooted on it
 * macro          bladeStem/Dryness     groundMacro(xz): the ground's colour field
 * dryRaw, dryT   bladeDryness          world dryness, and its capped value
 * straggler      bladeDryness          0..1 random dead-blade draw
 * straw          bladeDryness          0/1 this blade is straw-coloured
 * soil           bladeDryness          the floor colour under the blade (linear)
 * leafRootFrac,
 * leafRoot, lean bladeLeafFrame        leaf root (fraction / metres up the stem), lean (rad)
 * width          bladeWidth            half-width at the root, metres
 */

struct Blade {
  vec4 h;
  vec4 g;
  vec4 k;
  vec4 fh;
  vec2 xz;
  float d;
  vec2 cell;
  float isTussock;
  float share;
  float rank;
  float nearFanGrow;
  float stubW;
  float mossMask;
  float groundY;
  vec3 gN;
  vec4 atlasA;
  vec4 atlasB;
  float isLeaf;
  float isSeed;
  vec3 fanSel;
  float shortKind;
  float linT;
  float height;
  float stemH;
  vec4 macro;
  float dryRaw;
  float dryT;
  float straggler;
  float straw;
  vec3 soil;
  float leafRootFrac;
  float leafRoot;
  float lean;
  float width;
  float dens; // the patch density this slot's draw passed (sward-shade in-sward AO)
  float arch;     // CP2.1 R2: tip drop as a fraction of the blade's OWN length
  float lodgeYaw; // CP2.1 R2: a lodged blade's own yaw - never the wind's
  float lodgeRad; // CP2.1 R2: lean of a lodged blade from vertical, radians
  float lenFrac;  // CP2.1 R2: the height draw, kept so the arch bias costs no second pow
  /** CP2.2d: cos(bl.lean), cached where lean is born (bladeLeafFrame). The rise
   * rate needs it in TWO stages per vertex (bladeRiseY and bladeNormal), so the
   * per-vertex `cos` was paid twice for every blade in the field. */
  float cosLean;
};

/** The per-blade wind/facing frame (bladeFrame), shared by every vertex. */
struct BladeFrame {
  vec2 face0;    // the blade's fixed world facing: every DISPLACEMENT uses this
  vec2 face;     // the WIDTH axis: face0 turned 90 deg, yawed toward the viewer
  vec3 right;    // width axis (face as a 3D vector)
  vec3 side;     // in-plane perpendicular (moss dome depth)
  vec3 bendDir;  // wind bend direction (wind + a quarter of the face)
  float sway;    // wind lean + flutter, radians-ish gain on the height
  float curl;    // static curl, fraction of the height
  /** CP2.2d: the direction the CP2.1 arch pushes the tip toward, computed ONCE
   * here because both consumers get `fr`: bladeVertex (the position) and
   * bladeNormal (the light). It was a normalize + a cos + a sin at each of them,
   * i.e. twice per vertex on ~1 M blade vertices (RL2.2b2: the c1 millisecond).
   * Only written and read under REAL_GRASS_SHAPE. */
  vec2 archDir;
};

/** A zeroed blade: every field has a defined value before its stage runs. */
Blade bladeZero() {
  return Blade(vec4(0.0), vec4(0.0), vec4(0.0), vec4(0.0), vec2(0.0), 0.0, vec2(0.0),
               0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, vec3(0.0, 1.0, 0.0), vec4(0.0),
               vec4(0.0), 0.0, 0.0, vec3(0.0), 0.0, 0.0, 0.0, 0.0, vec4(0.0), 0.0,
               0.0, 0.0, 0.0, vec3(0.0), 0.0, 0.0, 0.0, 0.0, 0.0,
               0.0, 0.0, 0.0, 0.0, 0.0);
}
