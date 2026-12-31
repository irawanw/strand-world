/* glsl.d.ts - Vite `?raw` imports for shader sources (typed as strings). */
declare module '*.glsl?raw' {
  const src: string;
  export default src;
}
