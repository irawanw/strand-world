// treeFade.ts - R3: the per-tree mesh state (MSU/MS2a). One tree's mesh fades in/out on its own
// radius-scaled 0.4-0.6 s clock; enter at meshIn (2 m), keep while meshKeep (3 m). The spatial
// ramp a_d and the time weight a_t multiply into the weight the raster and trace both read.
// Invariants: plates snap to 0/1 unless ?fadeWalk=1; live uses the wall-clock dt (clamped 100 ms).

export interface TreeFadeOptions {
  meshIn: number; meshKeep: number; durMs: number[]; fadeBand: number;
  live: boolean; fadeWalk: boolean;
}

export class TreeFade {
  readonly treeA: Float32Array;
  readonly treeAT: Float32Array;
  readonly treeAD: Float32Array;
  private readonly treeIn: boolean[];
  private lastNowMs = -1000 / 60;

  constructor(private readonly n: number, private readonly o: TreeFadeOptions) {
    this.treeIn = new Array<boolean>(n).fill(false);
    this.treeAT = new Float32Array(n);
    this.treeAD = new Float32Array(n);
    this.treeA = new Float32Array(n);
  }

  /** Advance every tree; returns the strongest mesh weight and its tree index. */
  update(nowMs: number, dist: (ti: number) => number, treeMD: Float32Array): { best: number; bestA: number } {
    const dtMs = Math.max(0, Math.min(100, nowMs - this.lastNowMs));
    this.lastNowMs = nowMs;
    let best = -1, bestA = 0;
    for (let ti = 0; ti < this.n; ti++) {
      const d = dist(ti);
      const want = this.treeIn[ti]! ? d <= this.o.meshKeep : d <= this.o.meshIn;
      this.treeIn[ti] = want;
      const rate = dtMs / this.o.durMs[ti]!;
      this.treeAT[ti] = want ? Math.min(1, this.treeAT[ti]! + rate) : Math.max(0, this.treeAT[ti]! - rate);
      if (!this.o.live && !this.o.fadeWalk) this.treeAT[ti] = want ? 1 : 0;
      this.treeAD[ti] = Math.max(0, Math.min(1, (treeMD[ti]! + this.o.fadeBand - d) / this.o.fadeBand));
      this.treeA[ti] = this.treeAD[ti]! * this.treeAT[ti]!;
      if (this.treeA[ti]! > bestA) { bestA = this.treeA[ti]!; best = ti; }
    }
    return { best, bestA };
  }
}
