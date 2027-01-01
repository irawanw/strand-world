/* config.test.ts - URL parsing and validation fallbacks. */
import { WORLD_REACH_M } from '../config/terrain';
import { describe, expect, it } from 'vitest';
import { DEBUG_VIEWS, parseConfig } from './config';
import { cappedFovDeg, PERF_LOOK_OFF, PERF_LOOK_V1 } from '../config/perfLook';

describe('parseConfig', () => {
  it('applies defaults to an empty query', () => {
    expect(parseConfig('')).toEqual({
      cam: null,
      seed: 7,
      quality: 'high',
      pose: 'default',
      labFw: false, // ?lab=fw is the mesh-only forest walk preset
      debug: false,
      bench: false,
      gpu: 'webgl',
      res: PERF_LOOK_V1.resScale,
      timeHours: null,
      rain: null,
      windMps: null,
      windDirDeg: null,
      veg: 'all',
      tree3d: false,
      sea: true,
      seaAngular: null,
      detailM: null,
      debugView: 0,
      panDegS: null,
      gpuCheck: false,
      tncheck: false,
      notimer: false,
      prof: false,
      profSlowMs: 50,
      waterDebug: 0,
      waterGlint: null,
      waterRefraction: true,
      waterReflection: true,
      seaPassContent: null,
      cover: true,
      grass: true,
      scatter: true,
      turf: true,
      macroBake: true,
      near: true,
      flowerLab: false, // ?flowerLab=1 draws only the fixed lab formation
      forb: true, // FORBS_V1.enabled ships on since the head rebuild; ?dan=0 still turns it off
      flDensity: null, // ?flDensity / ?flHead / ?flDrift scale the composition
      flHead: null,
      flDrift: null,
      forbDebug: false,
      nearHead: { enabled: true, dbg: false, daisy: true, dandelion: true, yarrow: true,
      poppy: true },
      mossPhoto: true,
      mossBump: true,
      mossGround: true,
      tuft: true,
      gTuft: 0,
      gLod: 0,
      gShell: 0,
      gShade: 1,
      gHorizon: 0,
      gFar: 0,
      gNear: 1,
      gTone: 2,
      gUnder: 0,
      gNearD: 0,
      gCover: 0,
      gCrease: 0,
      gSpread: 0,
      gBack: 0,
      gVein: 0,
      gKink: 0,
      gHair: 0,
      blades: true,
      terrain: true,
      clouds: true,
      sky: true,
      off: 0,
      wg2ab: 0,
      flatPast: 0,
      trailBumpK: 1,
      stageMask: 0,
      gCheap: 0,
      gTierCut: 0,
      gTierCutSlots: 12288,
      gThin: 1,
      gDens: 1,
      gAA: PERF_LOOK_V1.antialias,
      gMaxW: PERF_LOOK_V1.bladeMaxWidthM,
      gMaxR: PERF_LOOK_V1.bladeMaxRatio,
      gMinPx: PERF_LOOK_V1.bladeMinPxScale,
      gRound: PERF_LOOK_V1.bladeRoundScale,
      gFold: PERF_LOOK_V1.bladeFoldScale,
      hfov: PERF_LOOK_V1.hFovMaxDeg,
      gDetailM: PERF_LOOK_V1.groundDetailM,
      g11: false, g11g0: false, g11g1: false, g11g2: false, g11g3: false, g11look: true, gsh: 0, gshN: 3, gshH: 0.25, gshShadow: 1, gocc: 1,
      split: false
    });
  });

  it('restores the pre-switch look from the OFF query', () => {
    // the golden's OFF query: every perfLook switch back to its old value.
    const off = parseConfig('?perf=old');
    expect(off.res).toBe(PERF_LOOK_OFF.resScale);
    expect(off.gAA).toBe(PERF_LOOK_OFF.antialias);
    expect(off.gMaxW).toBe(PERF_LOOK_OFF.bladeMaxWidthM);
    expect(off.gMaxR).toBe(PERF_LOOK_OFF.bladeMaxRatio);
    expect(off.gDetailM).toBe(PERF_LOOK_OFF.groundDetailM);
    // a per-key value still wins over the one-key switch
    expect(parseConfig('?perf=old&gDetailM=40').gDetailM).toBe(40);
  });

  it('reads all params', () => {
    expect(
      parseConfig('?seed=42&quality=low&pose=side&debug=1&bench=1&res=0.75&hfov=90&gRound=0.5&gFold=0.25&dbg=2&gpucheck=1&tncheck=1&prof=1&profslow=120&pan=3&dan=0&dandbg=1&nh=1&nhDbg=1&flat=40&stageMask=6&gCheap=1&aa=0&gTierCut=0.3&gTierCutSlots=6144&gMaxW=0.018&gMaxR=20&gMinPx=2&gDetailM=40&gsh=1&gshN=6&gshH=0.5&flDensity=2&flHead=1.5&flDrift=0.8'),
    ).toEqual({
      cam: null,
      seed: 42,
      quality: 'low',
      pose: 'side',
      labFw: false,
      debug: true,
      bench: true,
      gpu: 'webgl',
      res: 0.75,
      timeHours: null,
      rain: null,
      windMps: null,
      windDirDeg: null,
      veg: 'all',
      tree3d: false,
      sea: true,
      seaAngular: null,
      detailM: null,
      debugView: 2,
      panDegS: 3,
      gpuCheck: true, tncheck: true,
      notimer: false,
      prof: true,
      profSlowMs: 120,
      waterDebug: 0,
      waterGlint: null,
      waterRefraction: true,
      waterReflection: true,
      seaPassContent: null,
      cover: true,
      grass: true,
      scatter: true,
      turf: true,
      macroBake: true,
      near: true,
      flowerLab: false,
      forb: false,
      flDensity: 2, // the composition arms parse
      flHead: 1.5,
      flDrift: 0.8,
      forbDebug: true,
      nearHead: { enabled: true, dbg: true, daisy: true, dandelion: true, yarrow: true,
      poppy: true },
      mossPhoto: true,
      mossBump: true,
      mossGround: true,
      tuft: true,
      gTuft: 0,
      gLod: 0,
      gShell: 0,
      gShade: 1,
      gHorizon: 0,
      gFar: 0,
      gNear: 1,
      gTone: 2,
      gUnder: 0,
      terrain: true,
      gNearD: 0,
      gCover: 0,
      gCrease: 0,
      gSpread: 0,
      gBack: 0,
      gVein: 0,
      gKink: 0,
      gHair: 0,
      blades: true,
      clouds: true,
      sky: true,
      off: 0,
      wg2ab: 0,
      flatPast: 40,
      trailBumpK: 1,
      stageMask: 6,
      gCheap: 1,
      gTierCut: 0.3,
      gTierCutSlots: 6144,
      gThin: 1,
      gDens: 1,
      gAA: false,
      gMaxW: 0.018,
      gMaxR: 20,
      gMinPx: 2,
      gRound: 0.5,
      gFold: 0.25,
      hfov: 90,
      gDetailM: 40,
      g11: false, g11g0: false, g11g1: false, g11g2: false, g11g3: false, g11look: true, gsh: 1, gshN: 6, gshH: 0.5, gshShadow: 1, gocc: 1,
      split: false
    });
  });
});

describe('parseConfig blade arms', () => {
  it('clamps ?gTuft=K to 8..24 and treats junk as OFF', () => {
    // OFF must stay exactly 0: the flags-off build is the golden image.
    expect(parseConfig('').gTuft).toBe(0);
    expect(parseConfig('?gTuft=0').gTuft).toBe(0);
    expect(parseConfig('?gTuft=3').gTuft).toBe(0); // below the fan floor
    expect(parseConfig('?gTuft=abc').gTuft).toBe(0);
    expect(parseConfig('?gTuft=12').gTuft).toBe(12);
    expect(parseConfig('?gTuft=12.6').gTuft).toBe(13);
    expect(parseConfig('?gTuft=99').gTuft).toBe(24);
  });

  it('reads ?gCrease=1 and treats anything else as OFF', () => {
    // OFF must stay exactly 0: the flags-off build is the golden image.
    expect(parseConfig('').gCrease).toBe(0);
    expect(parseConfig('?gCrease=0').gCrease).toBe(0);
    expect(parseConfig('?gCrease=x').gCrease).toBe(0);
    expect(parseConfig('?gCrease=1').gCrease).toBe(1);
    expect(parseConfig('?gCrease=9').gCrease).toBe(1);
  });
  it('reads ?gLod=1 and treats anything else as OFF', () => {
    // OFF must stay 0: the flags-off build is the golden image.
    expect(parseConfig('').gLod).toBe(0);
    expect(parseConfig('?gLod=0').gLod).toBe(0);
    expect(parseConfig('?gLod=abc').gLod).toBe(0);
    expect(parseConfig('?gLod=1').gLod).toBe(1);
    expect(parseConfig('?gLod=2').gLod).toBe(1);
  });
  it('reads ?gShell=1 and treats anything else as OFF', () => {
    expect(parseConfig('').gShell).toBe(0);
    expect(parseConfig('?gShell=0').gShell).toBe(0);
    expect(parseConfig('?gShell=x').gShell).toBe(0);
    expect(parseConfig('?gShell=1').gShell).toBe(1);
  });
  it('ships gShade on; =0 or junk turns it off (A/B)', () => {
    expect(parseConfig('').gShade).toBe(1);
    expect(parseConfig('?gShade=0').gShade).toBe(0);
    expect(parseConfig('?gShade=x').gShade).toBe(0);
    expect(parseConfig('?gShade=1').gShade).toBe(1);
  });
  it('reads ?gHorizon=1 and treats anything else as OFF', () => {
    expect(parseConfig('').gHorizon).toBe(0);
    expect(parseConfig('?gHorizon=x').gHorizon).toBe(0);
    expect(parseConfig('?gHorizon=1').gHorizon).toBe(1);
  });
});
describe('parseConfig flower field', () => {
  it('flowerLab=1 turns the lab on and holds the forb field on with it', () => {
    /* The lab is an explicit request for the formation, so it outranks ?dan=0:
     * with the field switched off in the URL the lab still draws. */
    expect(parseConfig('?flowerLab=1').flowerLab).toBe(true);
    expect(parseConfig('?flowerLab=1').forb).toBe(true);
    expect(parseConfig('?flowerLab=1&dan=0').forb).toBe(true);
    expect(parseConfig('?flowerLab=0').flowerLab).toBe(false);
    expect(parseConfig('').flowerLab).toBe(false);
    /* the shipped field is on, and ?dan=0 is the A/B off switch */
    expect(parseConfig('').forb).toBe(true);
    expect(parseConfig('?dan=0').forb).toBe(false);
  });

  /* The composition arms (docs/G10_FLOWERS.md F1): a value scales the shipped
   * number, and junk, 0 or an absent key leaves it alone - which is why the
   * golden image never moves when the arms are not in the URL. */
  it('?flDensity / ?flHead / ?flDrift scale the composition, junk stays null', () => {
    const on = parseConfig('?flDensity=2&flHead=1.5&flDrift=0.8');
    expect(on.flDensity).toBe(2);
    expect(on.flHead).toBe(1.5);
    expect(on.flDrift).toBe(0.8);
    expect(parseConfig('?flDensity=99').flDensity).toBe(4);
    const junk = parseConfig('?flDensity=0&flHead=x&flDrift=-1');
    expect(junk.flDensity).toBeNull();
    expect(junk.flHead).toBeNull();
    expect(junk.flDrift).toBeNull();
    expect(parseConfig('').flDensity).toBeNull();
  });
});
describe('parseConfig palette and far arms', () => {
  it('ships gTone=2 (v3); =0/=1 select palettes, junk off', () => {
    // absent = the shipped v3 palette; =0 or junk is the A/B off.
    expect(parseConfig('').gTone).toBe(2);
    expect(parseConfig('?gTone=0').gTone).toBe(0);
    expect(parseConfig('?gTone=x').gTone).toBe(0);
    expect(parseConfig('?gTone=1').gTone).toBe(1);
    expect(parseConfig('?gTone=2').gTone).toBe(2);
    expect(parseConfig('?gTone=9').gTone).toBe(2);
  });
  it('reads ?gFar=1 and treats anything else as OFF', () => {
    // OFF must stay 0: the flags-off build is the golden image.
    expect(parseConfig('').gFar).toBe(0);
    expect(parseConfig('?gFar=0').gFar).toBe(0);
    expect(parseConfig('?gFar=x').gFar).toBe(0);
    expect(parseConfig('?gFar=1').gFar).toBe(1);
    expect(parseConfig('?gFar=2').gFar).toBe(1);
  });
  it('ships gNear=1; =0/=2 select modes, junk off', () => {
    // absent = the shipped near boost; =0 or junk is the A/B off.
    expect(parseConfig('').gNear).toBe(1);
    expect(parseConfig('?gNear=0').gNear).toBe(0);
    expect(parseConfig('?gNear=x').gNear).toBe(0);
    expect(parseConfig('?gNear=1').gNear).toBe(1);
    expect(parseConfig('?gNear=2').gNear).toBe(2);
    expect(parseConfig('?gNear=9').gNear).toBe(2);
  });
});

describe('parseConfig near understory arm', () => {
  it('reads ?gUnder=1 and treats anything else as OFF', () => {
    // OFF must stay 0: the flags-off build is the golden image.
    expect(parseConfig('').gUnder).toBe(0);
    expect(parseConfig('?gUnder=0').gUnder).toBe(0);
    expect(parseConfig('?gUnder=x').gUnder).toBe(0);
    expect(parseConfig('?gUnder=1').gUnder).toBe(1);
    expect(parseConfig('?gUnder=2').gUnder).toBe(1);
  });
  it('reads ?gNearD=1 and treats anything else as OFF', () => {
    expect(parseConfig('').gNearD).toBe(0);
    expect(parseConfig('?gNearD=x').gNearD).toBe(0);
    expect(parseConfig('?gNearD=1').gNearD).toBe(1);
    expect(parseConfig('?gNearD=2').gNearD).toBe(1);
  });
  it('reads ?gCover=1 and treats anything else as OFF', () => {
    // OFF must stay 0: the flags-off build is the golden image.
    expect(parseConfig('').gCover).toBe(0);
    expect(parseConfig('?gCover=0').gCover).toBe(0);
    expect(parseConfig('?gCover=x').gCover).toBe(0);
    expect(parseConfig('?gCover=1').gCover).toBe(1);
  });
});


describe('parseConfig debug views and A/B switches', () => {
  it('kills the moss photo/bump only on the exact 0 (g3v15 A/B)', () => {
    expect(parseConfig('?mosspot=0').mossPhoto).toBe(false);
    expect(parseConfig('?mosspot=0').mossBump).toBe(true);
    expect(parseConfig('?mossbump=0').mossBump).toBe(false);
    expect(parseConfig('?mossbump=0').mossPhoto).toBe(true);
    expect(parseConfig('?mossgl=0').mossGround).toBe(false);
    expect(parseConfig('?mossgl=0').mossPhoto).toBe(true);
    expect(parseConfig('?mosspot=1').mossPhoto).toBe(true);
  });

  it('picks the renderer backend from ?gpu= (WG migration)', () => {
    // Anything but the exact token keeps the default WebGL path: the parameter is the
    // only switch between the two backends, so a typo must not half-boot a migration.
    expect(parseConfig('').gpu).toBe('webgl');
    expect(parseConfig('?gpu=webgl').gpu).toBe('webgl');
    expect(parseConfig('?gpu=webgpu').gpu).toBe('webgpu');
    expect(parseConfig('?gpu=WebGPU').gpu).toBe('webgl');
  });

  it('reads the detail ring from ?detail= and clamps it (R1f)', () => {
    expect(parseConfig('?detail=120').detailM).toBe(120);
    expect(parseConfig('?detail=10').detailM).toBe(50);
    expect(parseConfig('?detail=5000').detailM).toBe(500);
    expect(parseConfig('?detail=abc').detailM).toBeNull();
  });

  it('reads the slow-frame threshold from ?profslow= and clamps it (PF FIX 2b)', () => {
    expect(parseConfig('?prof=1&profslow=250').profSlowMs).toBe(250);
    expect(parseConfig('?profslow=0').profSlowMs).toBe(1);
    expect(parseConfig('?profslow=99999').profSlowMs).toBe(5000);
    expect(parseConfig('?profslow=abc').profSlowMs).toBe(50);
    expect(parseConfig('?prof=0').prof).toBe(false);
    expect(parseConfig('').prof).toBe(false);
  });

  it('reads the sea debug view from ?wdbg= and clamps it (PX3)', () => {
    expect(parseConfig('?wdbg=3').waterDebug).toBe(3);
    // The ceiling is what water.frag implements: 8 the raw refraction sample, 9 the
    // column thickness, 10 its transmission, 11-14 the NaN-paint views - one more
    // than that must clamp, never index a branch the shader does not have.
    expect(parseConfig('?wdbg=9').waterDebug).toBe(9);
    expect(parseConfig('?wdbg=14').waterDebug).toBe(14);
    expect(parseConfig('?wdbg=15').waterDebug).toBe(14);
    expect(parseConfig('?wdbg=-2').waterDebug).toBe(0);
    expect(parseConfig('?wdbg=abc').waterDebug).toBe(0);
  });
  it('reads the glitter kill-switch from ?glint= and clamps it (D1)', () => {
    expect(parseConfig('?glint=0').waterGlint).toBe(0);
    expect(parseConfig('?glint=0.4').waterGlint).toBe(0.4);
    expect(parseConfig('?glint=3').waterGlint).toBe(1);
    expect(parseConfig('?glint=-1').waterGlint).toBe(0);
    expect(parseConfig('?glint=abc').waterGlint).toBeNull();
    expect(parseConfig('').waterGlint).toBeNull();
  });

  it('keeps each offscreen sea pass on unless its own switch says off (PX3)', () => {
    // Absent means ON: the passes are the default look, and the bench A/B turns them
    // off one at a time to price them.
    expect(parseConfig('?refr=0').waterRefraction).toBe(false);
    expect(parseConfig('?refr=0').waterReflection).toBe(true);
    expect(parseConfig('?refl=0').waterReflection).toBe(false);
    expect(parseConfig('?refl=0').waterRefraction).toBe(true);
  });

  it('reads the sea pass content, falling back to the tuning on a typo (PF1b)', () => {
    expect(parseConfig('?seapass=bare').seaPassContent).toBe('bare');
    expect(parseConfig('?seapass=full').seaPassContent).toBe('full');
    // null means "keep WATER_V1.passesContent", so a typo cannot ship a wrong A/B.
    expect(parseConfig('?seapass=everything').seaPassContent).toBe(null);
    expect(parseConfig('').seaPassContent).toBe(null);
    // the new param does not disturb the neighbouring sea switches
    expect(parseConfig('?seapass=bare&refl=0').waterReflection).toBe(false);
  });

  it('reads the ground debug view from ?dbg= and clamps it (G1a, G1c)', () => {
    expect(parseConfig('?dbg=1').debugView).toBe(1);
    expect(parseConfig('?dbg=3').debugView).toBe(3);
    expect(parseConfig('?dbg=4').debugView).toBe(4);
    // The ceiling is what terrain.frag implements (config.DEBUG_VIEWS), and one more
    // than that must clamp - never index a branch the shader does not have.
    expect(parseConfig('?dbg=5').debugView).toBe(5);
    expect(parseConfig('?dbg=7').debugView).toBe(7);
    expect(parseConfig(`?dbg=${DEBUG_VIEWS}`).debugView).toBe(DEBUG_VIEWS);
    expect(parseConfig(`?dbg=${DEBUG_VIEWS + 1}`).debugView).toBe(DEBUG_VIEWS);
    expect(parseConfig('?dbg=abc').debugView).toBe(0);
    expect(parseConfig('').debugView).toBe(0);
  });

  it('turns the ground cover off with ?cover=0 (G1)', () => {
    expect(parseConfig('').cover).toBe(true);
    expect(parseConfig('?cover=0').cover).toBe(false);
  });
  it('splits cover into independent grass and scatter cost arms (C6)', () => {
    expect(parseConfig('').grass).toBe(true);
    expect(parseConfig('').scatter).toBe(true);
    expect(parseConfig('?grass=0').grass).toBe(false);
    expect(parseConfig('?grass=0').scatter).toBe(true);
    expect(parseConfig('?scatter=0').scatter).toBe(false);
    expect(parseConfig('?scatter=0').grass).toBe(true);
    expect(parseConfig('?cover=0&grass=0').cover).toBe(false);
  });
  it('switches the g3v5 turf A/B with ?turf=0', () => {
    expect(parseConfig('').turf).toBe(true);
    expect(parseConfig('?turf=0').turf).toBe(false);
    expect(parseConfig('?turf=1').turf).toBe(true);
  });

  it('switches the B2 near-lattice A/B with ?near=0', () => {
    expect(parseConfig('').near).toBe(true);
    expect(parseConfig('?near=0').near).toBe(false);
    expect(parseConfig('?near=1').near).toBe(true);
  });

});

describe('parseConfig weather, sea and camera', () => {
  it('reads the hour of day from ?t= and clamps it (PW1)', () => {
    expect(parseConfig('?t=17.5').timeHours).toBe(17.5);
    expect(parseConfig('?t=99').timeHours).toBe(24);
    expect(parseConfig('?t=-3').timeHours).toBe(0);
    expect(parseConfig('?t=nonsense').timeHours).toBeNull();
  });

  it('reads the rain intensity from ?rain= and clamps it (PW5)', () => {
    expect(parseConfig('?rain=0.8').rain).toBe(0.8);
    expect(parseConfig('?rain=3').rain).toBe(1);
    expect(parseConfig('?rain=-1').rain).toBe(0);
    expect(parseConfig('?rain=nonsense').rain).toBeNull();
    expect(parseConfig('?rain=0').rain).toBe(0); // dry on purpose, not "absent"
  });

  it('pins the sea wind from ?wind= and ?winddir= (PO1)', () => {
    expect(parseConfig('?wind=14').windMps).toBe(14);
    expect(parseConfig('?wind=14&winddir=245').windDirDeg).toBe(245);
    expect(parseConfig('?wind=99').windMps).toBe(40);
    expect(parseConfig('?winddir=720').windDirDeg).toBe(360);
    expect(parseConfig('?wind=0').windMps).toBe(0); // a dead calm on purpose
    expect(parseConfig('?wind=nonsense').windMps).toBeNull();
    expect(parseConfig('').windDirDeg).toBeNull();
  });

  it('reads the frozen scatter patch from ?veg=test (PV-a)', () => {
    expect(parseConfig('?veg=test').veg).toBe('test');
    expect(parseConfig('?veg=all').veg).toBe('all');
    expect(parseConfig('').veg).toBe('all');
  });

  it('arms the card-free 3D-tree spike only on ?tree3d=1 (P2a)', () => {
    expect(parseConfig('?tree3d=1').tree3d).toBe(true);
    expect(parseConfig('?tree3d=0').tree3d).toBe(false);
    expect(parseConfig('').tree3d).toBe(false);
  });

  it('turns the sea off only with an explicit ?sea=0 (PO1)', () => {
    expect(parseConfig('?sea=0').sea).toBe(false);
    expect(parseConfig('?sea=1').sea).toBe(true);
    expect(parseConfig('?sea').sea).toBe(true); // a bare flag is on, like ?debug
    expect(parseConfig('').sea).toBe(true);
  });

  it('reads the sea grid density from ?angular= and keeps it even (PX2 A/B)', () => {
    expect(parseConfig('?angular=256').seaAngular).toBe(256);
    // the half-density grid and the band-limit pitch are angular/2, so an odd value
    // would build a grid whose two halves do not share the ring topology
    expect(parseConfig('?angular=385').seaAngular).toBe(386); // rounded to even, never a half ring
    expect(parseConfig('?angular=10').seaAngular).toBe(64); // clamped to a usable grid
    expect(parseConfig('?angular=abc').seaAngular).toBeNull();
    expect(parseConfig('').seaAngular).toBeNull();
  });

  it('treats bare and =0 flags correctly', () => {
    expect(parseConfig('?debug').debug).toBe(true);
    expect(parseConfig('?debug=0').debug).toBe(false);
    expect(parseConfig('?debug=false').debug).toBe(true); // any non-"0" value is on
  });

  it('falls back on invalid values instead of throwing', () => {
    const c = parseConfig('?seed=abc&quality=ultra&pose=&res=99');
    expect(c.seed).toBe(7);
    expect(c.quality).toBe('high');
    expect(c.pose).toBe('default');
    expect(c.res).toBe(0.99); // above 2 is a percentage
    expect(parseConfig('?res=85').res).toBe(0.85);
    expect(parseConfig('?res=75').res).toBe(0.75);
    expect(parseConfig('?res=0.85').res).toBe(0.85);
    expect(parseConfig('?res=2').res).toBe(2);
    expect(parseConfig('?res=300').res).toBe(2); // clamped
    expect(parseConfig('?res=10').res).toBe(0.5); // clamped
  });

  it('coerces seed into the uint32 rng domain', () => {
    expect(parseConfig('?seed=-3').seed).toBe((-3) >>> 0);
  });

  /* `?cam=x,z,y,yaw,pitch,tHours` - the HUD's Key C writes it,
   * so a malformed one must fall back to `?pose=`, never to a wrong camera.
   * The x below is hill_ocean's LANDED value: the pose table says 10250, but
   * applyPose's world clamp puts the camera at 7992 (measured camX in every
   * 2026-11-02_d1_*_2560p1080.json), and ?cam= clamps through the same rule. */
  it('reads the exact camera from ?cam= in pose order (D0)', () => {
    expect(parseConfig('?cam=7992,-4750,596.7,3.927,-0.26,8.4').cam).toEqual({
      x: 7992,
      z: -4750,
      y: 596.7,
      yaw: 3.927,
      pitch: -0.26,
      tHours: 8.4
    });
  });

  it('keeps cam null unless all six (or the HUD\'s seven) fields are numbers (D0)', () => {
    expect(parseConfig('').cam).toBeNull();
    expect(parseConfig('?cam=10250,-4750,596.7,3.927,-0.26').cam).toBeNull(); // 5 fields
    expect(parseConfig('?cam=10250,x,596.7,3.927,-0.26,8.4').cam).toBeNull(); // NaN
    expect(parseConfig('?cam=,,,,,').cam).toBeNull(); // empty fields
    expect(parseConfig('?cam=1,2,3,4,5,6,7,8').cam).toBeNull(); // 8 fields
  });

  it('round-trips the HUD copy: 7 fields and a double-scaled 201.60 hour (S0)', () => {
    // The user's Key-C line: 6 fields ending in 201.60 = 8.4 h * 24 from the
    // regressed coast_forest pose. A 7th HUD field must not shift the hour.
    const c = parseConfig('?cam=-1821.8,-4074.5,26.0,4.2855,-0.3250,8.40,201.60').cam!;
    expect(c).toEqual({ x: -1821.8, z: -4074.5, y: 26, yaw: 4.2855, pitch: -0.325, tHours: 8.4 });
    expect(parseConfig('?cam=-1821.8,-4074.5,26.0,4.2855,-0.3250,201.60').cam!.tHours).toBe(8.4);
    // an honest typo stays clamped to the day end, not silently unscaled
    expect(parseConfig('?cam=1,2,3,0,0,25').cam!.tHours).toBe(24);
  });

  it('clamps and wraps the cam fields instead of trusting them (D0)', () => {
    const c = parseConfig('?cam=999999,-999999,99999,7.5,-3.1416,25').cam!;
    expect(c.x).toBe(WORLD_REACH_M);
    expect(c.z).toBe(-WORLD_REACH_M);
    expect(c.y).toBe(8192); // ceiling of the world column
    expect(c.yaw).toBeCloseTo(7.5 - 2 * Math.PI, 4); // wrapped, not clamped
    expect(c.pitch).toBeCloseTo(-Math.PI / 2, 5); // the flip limit
    expect(c.tHours).toBe(24);
    // yaw wraps, never clamps: 3pi and pi are the same heading
    expect(parseConfig('?cam=0,0,0,9.4248,0,12').cam!.yaw).toBeCloseTo(3.1416, 3);
    expect(parseConfig('?cam=0,0,0,-0.5,0,12').cam!.yaw).toBeCloseTo(2 * Math.PI - 0.5, 4);
  });
});

describe('forest-walk lab preset (FW1)', () => {
  it('arms ?lab=fw and spawns at the pinned u1 eye', () => {
    const c = parseConfig('?lab=fw&gpu=webgpu');
    expect(c.labFw).toBe(true);
    expect(c.cam).toEqual({ x: -1815.3, z: -4043.3, y: 12.8, yaw: 2.9630, pitch: -0.6550, tHours: 8.40 });
  });
  it('never overrides an explicit ?cam or ?pose', () => {
    expect(parseConfig('?lab=fw&cam=1,2,3,0,0,12').cam).toEqual({ x: 1, z: 2, y: 3, yaw: 0, pitch: 0, tHours: 12 });
    const c = parseConfig('?lab=fw&pose=side');
    expect(c.labFw).toBe(true);
    expect(c.cam).toBeNull();
    expect(c.pose).toBe('side');
  });
});

describe('cappedFovDeg', () => {
  it('leaves 16:9 and narrower at the base view', () => {
    expect(cappedFovDeg(70, 16 / 9, 102.5)).toBe(70);
    expect(cappedFovDeg(70, 4 / 3, 102.5)).toBe(70);
  });
  it('narrows a wide window so its horizontal view is the cap', () => {
    const aspect = 1528 / 628;
    const v = cappedFovDeg(70, aspect, 102.5);
    expect(v).toBeLessThan(70);
    const hDeg = (2 * Math.atan(Math.tan((v * Math.PI) / 360) * aspect) * 180) / Math.PI;
    expect(hDeg).toBeCloseTo(102.5, 6);
  });
  it('is off at 0', () => {
    expect(cappedFovDeg(70, 3, 0)).toBe(70);
  });
});

describe('PT.11 meadow LOD chain arms', () => {
  it('all off by default, the master switches every level, gThin follows g0', () => {
    const off = parseConfig('');
    expect([off.g11, off.g11g0, off.g11g1, off.g11g2, off.g11g3]).toEqual([false, false, false, false, false]);
    expect(off.gThin).toBe(1);
    const master = parseConfig('?g11=1');
    expect([master.g11, master.g11g0, master.g11g1, master.g11g2, master.g11g3]).toEqual([true, true, true, true, true]);
    expect(master.gThin).toBe(0.5);
    const g1 = parseConfig('?g11g1=1');
    expect([g1.g11, g1.g11g0, g1.g11g1, g1.g11g2]).toEqual([false, false, true, false]);
    expect(g1.gThin).toBe(1); // g0 off: the shipped density stands
    expect(parseConfig('?g11=1&gThin=0.8').gThin).toBe(0.8); // explicit wins
    expect(off.g11look).toBe(true);
    expect(parseConfig('?g11look=0').g11look).toBe(false);
    const offL2 = parseConfig('?g11=1&g11g2=0');
    expect([offL2.g11, offL2.g11g2, offL2.g11g1]).toEqual([true, false, true]);
  });
});

describe('P2a trail bump knob (planner 11-09 18:26)', () => {
  it('is 1 when absent and stays OFF when the URL says 0', () => {
    /* The first version wrote `num('tb') > 0 ? num('tb') : 1`, which read `?tb=0`
     * as 1: the plate meant to PROVE the term was on was the term itself, and the
     * "before|after" pair compared identical pixels. A knob that can switch a term
     * off has to tell "absent" from "zero" - `num` cannot, it answers 0 for both. */
    expect(parseConfig('').trailBumpK).toBe(1);
    expect(parseConfig('?tb=0').trailBumpK).toBe(0);
    expect(parseConfig('?tb=2').trailBumpK).toBe(2);
  });
});
