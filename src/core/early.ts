/* early.ts - downloads begun before the system that wants them exists.
 * Purpose: while the first ground is made in its worker (2 s) the page has nothing to do; what every start needs
 *   anyway comes in and is unpacked then.
 * Inputs: startEarly(name, load) from main.ts. Outputs: takeEarly(name, load): that result, or a fresh load.
 * Invariants: a result is handed out once, its taker owns (and disposes) it. A failed early load fails for its
 *   taker as a fresh one would, never as an unhandled rejection.
 * How to change safely: only loads that do not need the renderer or the ground. */
const begun = new Map<string, Promise<unknown>>();

export function startEarly(name: string, load: () => Promise<unknown>): void {
  const p = load();
  p.catch(() => undefined);
  begun.set(name, p);
}

export function takeEarly<T>(name: string, load: () => Promise<T>): Promise<T> {
  const p = begun.get(name) as Promise<T> | undefined;
  begun.delete(name);
  return p ?? load();
}
