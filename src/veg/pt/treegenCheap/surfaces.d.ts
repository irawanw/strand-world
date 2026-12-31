/* surfaces.d.ts - types for the JS TreeGen surface override (treegenCheap).
 * The implementation is a copied MIT JS file (surfaces.js); this declares only
 * what STRAND code calls (the pt worker's setCheap, the unit test's surfaces). */
export function setCheap(level: number): void;
export function cheapLevel(): number;
export interface CheapBrush {
  tube(from: unknown, to: unknown, radius: number, tip: number, colour: unknown, sides?: number): void;
  bead(center: unknown, axis: unknown, width: number, height: number, colour: unknown,
    sides?: number, rows?: number, fruit?: string): void;
  blade(base: unknown, axis: unknown, dir: unknown, length: number, width: number,
    rise: number, arch: number, colour: unknown, options?: Record<string, unknown>): void;
}
export function surfaces(batch: unknown, p: { height: number; species?: string }): CheapBrush;
