/* Ambient type for the build-time GLSL->TSL virtual modules (vite.config.ts plugin).
 * The generated module is never on disk, so TS cannot resolve it from a file. */
declare module '*.glsl?tsl&variant=grass';
declare module '*.glsl?tsl&variant=moss';
declare module '*.glsl?tsl&variant=near';
declare module '*.glsl?tsl&variant=turf';
declare module '*.glsl?tsl&variant=default';
declare module '*.glsl?tsl&variant=array'; // shore maps packed in one array
declare module '*.glsl?tsl&variant=base';
declare module '*.glsl?tsl&variant=pair';
declare module '*.glsl?tsl&variant=rock0';
declare module '*.glsl?tsl&variant=rock1';
declare module '*.glsl?tsl&variant=rock2';
declare module '*.glsl?tsl&variant=rock3';
declare module '*.glsl?tsl&variant=rock4';
declare module '*.glsl?tsl&variant=rock5';
declare module '*.glsl?tsl&variant=rock0live';
declare module '*.glsl?tsl&variant=rock1live';
declare module '*.glsl?tsl&variant=rock2live';
declare module '*.glsl?tsl&variant=rock3live';
declare module '*.glsl?tsl&variant=rock4live';
declare module '*.glsl?tsl&variant=rock5live';
declare module '*.glsl?tsl&variant=rock0depth';
declare module '*.glsl?tsl&variant=rock0livedepth';
declare module '*.glsl?tsl&variant=rock1depth';
declare module '*.glsl?tsl&variant=rock1livedepth';
declare module '*.glsl?tsl&variant=rock2depth';
declare module '*.glsl?tsl&variant=rock2livedepth';
declare module '*.glsl?tsl&variant=rock3depth';
declare module '*.glsl?tsl&variant=rock3livedepth';
declare module '*.glsl?tsl&variant=rock4depth';
declare module '*.glsl?tsl&variant=rock4livedepth';
declare module '*.glsl?tsl&variant=rock5depth';
declare module '*.glsl?tsl&variant=rock5livedepth';
declare module '*.glsl?tsl&variant=tree0'; // FW2: hero/SOTM oak bark + near leaves
declare module '*.glsl?tsl&variant=tree1'; // FW2: instanced volume leaves
declare module '*.glsl?tsl&variant=tree0_opaque'; // HQ2: settled hero crown, no discard
declare module '*.glsl?tsl&variant=tree1_opaque'; // HQ2: settled volume crown, no discard
declare module '*.glsl?tsl&variant=tree0_stand_dissolve'; // R6d: stand-only uniform nodes
declare module '*.glsl?tsl&variant=tree1_stand_dissolve';
declare module '*.glsl?tsl&variant=tree0_stand_far_dissolve';
declare module '*.glsl?tsl&variant=tree1_stand_far_dissolve';
declare module '*.glsl?tsl&variant=tree0_stand_opaque';
declare module '*.glsl?tsl&variant=tree1_stand_opaque';
declare module '*.glsl?tsl&variant=light0' { // R6 hand-written impostor: lighting helpers only
  export const vegKeyLight: (...args: unknown[]) => unknown;
  export const vegAtmosphere: (...args: unknown[]) => unknown;
  export const hemiLambertAO: (...args: unknown[]) => unknown;
  export const impShadeTree: (...args: unknown[]) => unknown;
  export const impShadeSpread: (...args: unknown[]) => unknown;
  export const uKeyDir: { value: unknown };
  export const uSkyColor: { value: unknown };
  export const uGroundColor: { value: unknown };
  export const uKeyColor: { value: unknown };
  export const uSunDir: { value: unknown };
  export const uTime: { value: unknown };
  export const uWindDir: { value: unknown };
  export const uWindSpeed: { value: unknown };
  export const uFogDensity: { value: unknown };
  export const uFogBank: { value: unknown };
  export const uFogHeight: { value: unknown };
}
