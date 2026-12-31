/* ground/groundState.glsl - the structs the ground stages pass along.
 *
 * groundShade (lib/ground.glsl) runs the stages in order; each stage reads the
 * structs written before it. One writer per field:
 *   GroundIn     the caller (terrain.frag.glsl)
 *   GroundRules  groundRules          which layers the splat rules pick, and why
 *   GroundFades  groundFades          every distance-driven blend weight
 *   GroundBlend  groundBlendLayers    the textured + stored-mean accumulators
 *   GroundOut    groundResolve, then the detail/grass/moss stages edit albedo/nrm/sr
 *   GroundDebug  any stage (read only by terrain debug views) */

struct GroundIn {
  vec3 world;       // world position, metres
  vec3 meshNormal;  // cut-blended mesh normal (unit)
  vec3 landformN;   // LOW-cut normal: the 160 m band-limited slope the rules use
  float viewZ;      // view depth, metres
  vec2 tex;         // node texel uv (curvature lookup)
  bool noFineGrain;   // debug A/B: skip the fwidth-driven macro fine grain
  bool noMacroBlock;  // debug A/B: skip the whole macro albedo block
  bool wantMacroStep; // debug view 44 only: evaluate groundMacro a second time
};

struct GroundRules {
  float layerIds[SPLAT_TOP]; // best first (float ids: the table packs floats)
  float weights[SPLAT_TOP];  // normalised to 1
  int n;                     // how many slots are real
  float slopeDeg;     // TRUE mesh slope, degrees (triplanar switch, lighting)
  float landSlopeDeg; // landform slope, degrees (unwarped)
  float moisture;     // field .r
  float forestRaw;    // field .g
  float forest;       // canopy after the slope cut
  float curv;         // baked curvature, -1..1, + = convex
  float ruleSlope;    // the warped, frayed inputs the bands thresholded on
  float ruleCurv;
  float ruleMoist;
  float fifth;        // best candidate that missed the top-K (debug view 22)
};

struct GroundFades {
  float fade34;    // weight of slots 2-3 (layer budget)
  float fade2;     // weight of slot 1 (never below GROUND_TWO_FLOOR)
  float farMix;    // meso tile -> far tile, and the far-only terms
  float texFade;   // textured -> stored mean
  bool useTex;     // any fetch at all (false past avgToM)
  float hexMix;    // hex anti-repeat -> per-cell form
  float triHexMix; // hex on projected faces (near only)
  float triMix;    // ground plane -> triplanar
  vec3 planeW;     // triplanar plane weights (x, y=ground, z)
};

struct GroundBlend {
  vec3 alb;    // sum of textured albedo x w2
  vec3 det;    // sum of detail normal x w2
  vec2 sr;     // sum of (roughness, AO) x w2
  vec2 srW;
  float hs;    // sum of w2
  vec3 avg;    // stored-mean albedo x rule weight
  vec3 avgSR;  // (roughness, AO, weight) sums for the stored mean
  float variantSlot; // scan slot of the slot with the largest w2
};

struct GroundOut {
  vec3 albedo;     // linear
  vec3 nrm;        // world shading normal
  int layerOut;    // winning layer id
  float slopeDeg;  // true surface slope, degrees
  vec2 sr;         // (roughness, AO)
  float sandWeight;   // sand layer's share of the splat (beach gate)
  float secondWeight; // runner-up's share (debug view 2)
  int secondLayer;    // runner-up id (debug view 4)
  vec3 ruleFields;    // (rule slope deg, rule curvature, rule moisture) (debug view 3)
  float variantSlot;  // scan the dominant slot drew (debug view 5)
  float grassCover;   // the grass cover the floor stage measured (lab softening)
};

struct GroundDebug {
  vec3 avg;      // stored-mean colour (view 18)
  vec3 tex;      // textured blend (view 19)
  float fade;    // texFade (view 20)
  vec3 sel;      // (scan slot, layer, tint luma) (view 21)
  float landSlope; // views 23-24
  float curv;
  float fifth;     // view 22
  vec4 weights;    // views 27-30
  vec4 layers;
  float hs;
  float n;
  float useTex;
  float forest;    // view 32
  float gd;        // views 33-35
  vec3 grassCol;
  float dens;
  float moss;      // view 50
  vec4 m;          // views 41-43
  vec2 xz;
  float macroStep; // view 44
};
