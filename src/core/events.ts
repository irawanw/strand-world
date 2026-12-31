/* events.ts - typed event bus. Single central event map: every event name and
 * payload lives in `Events` below; systems never invent ad-hoc names.
 * Invariants: handlers must not throw (a throwing handler kills emit for the
 * rest of the list - keep handlers dumb); unsubscribe is idempotent.
 * How to change safely: add events to `Events` with a payload type; never
 * widen to `any`. */

export interface Events {
  /** Emitted once per rendered frame by core/loop. */
  frame: { dt: number; time: number };
  /** Boot progress reporter: `stage` is a short label ("macro map"), `done` of
   * `total` units. Emitted by whoever is waiting (App's macro bake today);
   * app/loading.ts renders it. Not per-frame — never emit this from update(). */
  progress: { stage: string; done: number; total: number };
}

type Handler<T> = (payload: T) => void;

export class Bus {
  private map = new Map<keyof Events, Set<Handler<never>>>();

  /** Subscribe; returns an unsubscribe function. */
  on<K extends keyof Events>(name: K, fn: Handler<Events[K]>): () => void {
    let set = this.map.get(name);
    if (!set) {
      set = new Set();
      this.map.set(name, set);
    }
    set.add(fn as Handler<never>);
    return () => {
      set.delete(fn as Handler<never>);
    };
  }

  emit<K extends keyof Events>(name: K, payload: Events[K]): void {
    const set = this.map.get(name);
    if (!set) return;
    for (const fn of set) (fn as Handler<Events[K]>)(payload);
  }
}
