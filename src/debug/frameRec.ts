/* frameRec.ts - the P2g per-frame flash recorder (planner brief docs/arch/P2G_BRIEF.md,
 * UPDATE 23:05: "the table must be PER FRAME, not a median").
 *
 * Purpose: the user's report is that far trees flash ALL AT ONCE, in the same frame
 * as nearby trees, while flying - so the cause is one SHARED per-frame event, not
 * per-leaf aliasing. This records, for every rendered frame:
 *  (a) which shared events ran since the last render - a scatter `dirty` rebuild
 *      pass (cellStream.update), a bucket `ensure` grow (cellPlanner), the sea's
 *      refraction/mirror passes (seaPassRunner), each shadow cascade draw
 *      (shadowSystem dueOnParity set) - and
 *  (b) two screen crops (far forest + near trees) as luma, so the driver lines the
 *      flash frames (BOTH crops jump in one frame) up against the event columns.
 *
 * Inputs: one-line `mark(bit)` hooks from the four render files; `afterFrame` from
 * App.renderFrame after the main draw; `start()` from `__STRAND.frameRecStart`.
 * Outputs: `get()` - rows in render order {f,s,cam,ev,crops[]} + optional strip PNG.
 *
 * Invariants: OFF until start() - every hook is one boolean test, so a live page
 * pays nothing (the golden gate stays 0.000 %). WebGL only: `readPixels` on the
 * default framebuffer right after the main draw, in the same task - the same
 * trick canvasCapture uses. Rows carry simSteps AND the camera position, so the
 * driver can attribute every frame even when the rAF loop steps between arms.
 *
 * The three suspect switches (UPDATE: "each one switch, one run"):
 * `freezeRebuild` (cellStream.markDirty never sets dirty - the camera still moves),
 * `noreflect` (the sea mirror pass is skipped), `noshadow` (boot: app/systems.ts
 * does not construct the shadow system; at runtime the API uses benchHide).
 * `?t3dbg=noshadow,noreflect,freezerebuild` arms them at boot for a whole run.
 *
 * How to change safely: this is P2g instrumentation - when P2g closes, delete this
 * file and its five one-line call sites, nothing else. */
import { pageSearch } from '../core/pageSearch';
import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import { rgbaToPngDataUrl } from '../render/canvasCapture';

/** Event bits recorded per rendered frame (OR of everything since the last render). */
export const EV = {
  REBUILD: 1, // the tree stream's dirty pass ran (plan + pack + applyReach)
  GROW: 2, // a tree bucket's ensure() made a NEW geometry
  SEA_REFR: 4, // the sea refraction pass drew this frame
  SEA_REFL: 8, // the sea mirror pass drew this frame (the reach cut runs around it)
  C0: 16, // shadow cascade 0 drew (c0 every frame; c1 even, c2 odd when staggered)
  REBUILD_OTHER: 128, // any other scatter kind rebuilt
  GROW_OTHER: 256, // any other scatter kind grew
} as const;

/** A luma move larger than this between consecutive frames = "changed px" (brief). */
const LUMA_TH = 24;

/** TEMP RP3 (planner 07:45): a HOT pixel is one brighter than its own 9x9
 * neighbourhood by this much - the RP2 dot metric (`tools/rp2_hotpx.mjs`), per
 * recorded frame, so a FLIGHT arm counts dots per frame instead of on one still. */
const HOT_TH = 55;

interface CropState {
  x: number;
  y: number;
  w: number;
  h: number;
  raw: Uint8Array;
  luma: Float32Array;
  prev: Float32Array | null;
  /** TEMP RP3: running sum of the 9x9 box mean (integral image), reused per frame. */
  box: Float32Array;
}

interface Row {
  f: number; // appFrames (the rendered-frame counter)
  s: number; // simSteps when the frame was rendered
  cam: number[]; // camera x,y,z rounded - so the driver can attribute the frame
  rot: number[]; // camera yaw,pitch rad - lets the driver march the centre ray
  ev: number;
  crops: { ch: number; ml: number; hot: number }[]; // changed px vs the previous frame (-1 = first), mean luma, TEMP RP3 hot (dot) px
}

interface CropSpec {
  x: number;
  y: number;
  w: number;
  h: number;
}

const search = typeof window === 'undefined' ? '' : pageSearch();
const dbg = new URLSearchParams(search).get('t3dbg') ?? '';

interface HeldRun {
  rows: Row[];
  raw: Uint8Array[];
  w: number;
  h: number;
}

const state = {
  on: false,
  keepRaw: false,
  max: 0,
  gl: null as WebGL2RenderingContext | null,
  bufH: 0,
  crops: [] as CropState[],
  rows: [] as Row[],
  raw: [] as Uint8Array[], // far-crop (crop 0) RGBA per frame, for the strip/sheet/cross-diff
  prev: null as HeldRun | null, // hold(): the trees-ON run, for the tree-only cross-diff
  ev: 0,
  freezeRebuild: dbg.includes('freezerebuild'),
  noRefl: dbg.includes('noreflect'),
};

/** TEMP RP3: count pixels brighter than their own 9x9 mean by HOT_TH - the RP2
 * dot metric. Integral image, so O(px); the border uses the clipped window. */
function hotOf(c: CropState): number {
  const { w, h, luma, box } = c;
  const stride = w + 1;
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += luma[y * w + x]!;
      box[(y + 1) * stride + x + 1] = box[y * stride + x + 1]! + row;
    }
  }
  let hot = 0;
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - 4), y1 = Math.min(h, y + 5);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - 4), x1 = Math.min(w, x + 5);
      const area = (y1 - y0) * (x1 - x0);
      const s =
        box[y1 * stride + x1]! - box[y0 * stride + x1]! - box[y1 * stride + x0]! + box[y0 * stride + x0]!;
      if (luma[y * w + x]! - s / area > HOT_TH) hot++;
    }
  }
  return hot;
}

/** Luma + changed-pixel count vs the previous frame, in place (no per-frame alloc). */
function lumaOf(c: CropState): { ch: number; ml: number; hot: number } {
  const n = c.w * c.h;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const l = 0.2126 * c.raw[i * 4]! + 0.7152 * c.raw[i * 4 + 1]! + 0.0722 * c.raw[i * 4 + 2]!;
    c.luma[i] = l;
    sum += l;
  }
  let ch = -1;
  if (c.prev) {
    ch = 0;
    for (let i = 0; i < n; i++) if (Math.abs(c.luma[i]! - c.prev[i]!) > LUMA_TH) ch++;
  }
  return { ch, ml: +(sum / n).toFixed(2), hot: hotOf(c) };
}

export const frameRec = {
  /** The render-file hooks: free when the recorder is off. */
  mark(bit: number): void {
    if (state.on) state.ev |= bit;
  },
  isOn(): boolean {
    return state.on;
  },
  freezeRebuild(): boolean {
    return state.freezeRebuild;
  },
  seaReflOff(): boolean {
    return state.noRefl;
  },
  /** Boot flag read by app/systems.ts: build no shadow system at all. */
  bootNoShadow(): boolean {
    return dbg.includes('noshadow');
  },
  switch(name: 'freezeRebuild' | 'noreflect', on: boolean): void {
    if (name === 'freezeRebuild') state.freezeRebuild = on;
    else state.noRefl = on;
  },

  /** Arm the recorder. `crops` are screen rects, top-left origin (driver space).
   * False = no WebGL context (the probe must not silently measure nothing). */
  start(
    renderer: THREE.WebGLRenderer | WebGPURenderer,
    opts: { crops: CropSpec[]; maxFrames: number; keepRaw: boolean }
  ): boolean {
    if (!('getContext' in renderer) || typeof renderer.getContext !== 'function') return false;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    state.gl = renderer.getContext() as WebGL2RenderingContext;
    state.bufH = size.y;
    state.keepRaw = opts.keepRaw;
    state.max = opts.maxFrames;
    state.crops = opts.crops.map((c) => ({
      x: c.x,
      y: c.y,
      w: c.w,
      h: c.h,
      raw: new Uint8Array(c.w * c.h * 4),
      luma: new Float32Array(c.w * c.h),
      prev: null,
      box: new Float32Array((c.w + 1) * (c.h + 1)),
    }));
    state.rows = [];
    state.raw = [];
    state.ev = 0;
    state.on = true;
    return true;
  },

  stop(): void {
    state.on = false;
  },

  /** App.renderFrame calls this once per rendered frame, after the main draw. */
  afterFrame(camPos: THREE.Vector3, camRot: THREE.Euler, simSteps: number, appFrames: number): void {
    if (!state.on) return;
    if (state.rows.length >= state.max) {
      state.on = false;
      return;
    }
    const gl = state.gl;
    if (!gl) return;
    const crops: { ch: number; ml: number; hot: number }[] = [];
    for (const c of state.crops) {
      // GL origin is bottom-left; the driver names crops top-left.
      gl.readPixels(c.x, state.bufH - (c.y + c.h), c.w, c.h, gl.RGBA, gl.UNSIGNED_BYTE, c.raw);
      crops.push(lumaOf(c));
      // Real-input runs keep EVERY far-crop frame (capped by maxFrames) so the
      // driver can build a 12-frame contact sheet and the tree-only cross-diff.
      if (state.keepRaw && c === state.crops[0] && state.raw.length < Math.min(state.max, 240)) state.raw.push(c.raw.slice());
      const t = c.prev;
      c.prev = c.luma;
      c.luma = t ?? new Float32Array(c.w * c.h);
    }
    state.rows.push({
      f: appFrames,
      s: simSteps,
      cam: [+camPos.x.toFixed(2), +camPos.y.toFixed(2), +camPos.z.toFixed(2)],
      rot: [+camRot.y.toFixed(3), +camRot.x.toFixed(3)],
      ev: state.ev,
      crops,
    });
    state.ev = 0;
  },

  /** Drain: the rows in render order; with keepRaw AND strip=true also the
   * far-crop strip PNG (every recorded frame side by side) as a data URL.
   * Real-input callers pass strip=false and use sheet() instead. */
  async get(strip = true): Promise<{ rows: Row[]; stripPng: string | null }> {
    const rows = state.rows;
    let stripPng: string | null = null;
    if (strip && state.keepRaw && state.raw.length > 0 && state.crops[0]) {
      const c = state.crops[0];
      const n = Math.min(state.raw.length, 8);
      const rgba = new Uint8ClampedArray(c.w * n * c.h * 4);
      for (let y = 0; y < c.h; y++) {
        for (let i = 0; i < n; i++) {
          const src = state.raw[i]!.subarray(y * c.w * 4, (y + 1) * c.w * 4);
          rgba.set(src, (y * c.w * n + i * c.w) * 4);
        }
      }
      stripPng = await rgbaToPngDataUrl({ rgba, width: c.w * n, height: c.h });
    }
    return { rows, stripPng };
  },

  /** Freeze the finished (trees-ON) run as the reference for crossDiff(). */
  hold(): boolean {
    const c = state.crops[0];
    if (!c || state.raw.length === 0) return false;
    state.prev = { rows: state.rows, raw: state.raw, w: c.w, h: c.h };
    return true;
  },

  /** The tree-only diff (planner 04:40): the two passes fly the same straight
   * path, so match each CURRENT frame (trees hidden) to the held frame whose
   * camera XZ is nearest (<= tolM). A pixel differing by > th luma at that
   * matched camera is a tree pixel the trees-ON frame had.
   * treePx -1 = no held frame near that camera (run edges). */
  crossDiff(th = 24, tolM = 0.6): { f: number; s: number; z: number; d: number; treePx: number }[] {
    const p = state.prev;
    const out: { f: number; s: number; z: number; d: number; treePx: number }[] = [];
    if (!p) return out;
    const n = p.w * p.h;
    for (let i = 0; i < state.raw.length; i++) {
      const r = state.rows[i];
      const a = state.raw[i];
      if (!r || !a) break;
      let best = -1;
      let bd = Infinity;
      for (let j = 0; j < p.rows.length; j++) {
        const pc = p.rows[j]!.cam;
        const dx = pc[0]! - r.cam[0]!;
        const dz = pc[2]! - r.cam[2]!;
        const d2 = dx * dx + dz * dz;
        if (d2 < bd) {
          bd = d2;
          best = j;
        }
      }
      const d = Math.sqrt(bd);
      if (best < 0 || d > tolM) {
        out.push({ f: r.f, s: r.s, z: r.cam[2]!, d: -1, treePx: -1 });
        continue;
      }
      const b = p.raw[best]!;
      let tp = 0;
      for (let k = 0; k < n; k++) {
        const la = 0.2126 * a[k * 4]! + 0.7152 * a[k * 4 + 1]! + 0.0722 * a[k * 4 + 2]!;
        const lb = 0.2126 * b[k * 4]! + 0.7152 * b[k * 4 + 1]! + 0.0722 * b[k * 4 + 2]!;
        if (Math.abs(la - lb) > th) tp++;
      }
      out.push({ f: r.f, s: r.s, z: r.cam[2]!, d: +d.toFixed(2), treePx: tp });
    }
    return out;
  },

  /** Contact sheet for the eye test (planner 04:40): frames [from, from+count)
   * of the far crop, each scaled x `scale` (nearest, no smoothing), grid `cols`
   * wide, as a JPEG data URL. Cell k = raw[from+k] = rows[from+k].f. */
  /** Contact sheet of `count` consecutive crop frames at `scale` (nearest, no
   * smoothing), `cols` wide, as a JPEG data URL. Cell k = raw[from+k]. When
   * `cap` is given, cell k is captioned with `cap[k]` (frame #, camera z,
   * centre-ray ground distance) along its bottom edge - the strips the planner
   * and user judge by eye must carry their own depth readout. */
  sheet(
    from: number, count: number, scale: number, cols: number,
    cap?: (row: Row) => string
  ): string | null {
    const c = state.crops[0];
    if (!c || state.raw.length === 0 || typeof document === 'undefined') return null;
    const cv = document.createElement('canvas');
    const cw = c.w * scale;
    const chh = c.h * scale;
    cv.width = cw * cols;
    cv.height = chh * Math.ceil(count / cols);
    const g = cv.getContext('2d');
    const tmp = document.createElement('canvas');
    tmp.width = c.w;
    tmp.height = c.h;
    const tg = tmp.getContext('2d');
    if (!g || !tg) return null;
    g.imageSmoothingEnabled = false;
    for (let k = 0; k < count; k++) {
      const src = state.raw[from + k];
      if (!src) break;
      const px = (k % cols) * cw;
      const py = Math.floor(k / cols) * chh;
      tg.putImageData(new ImageData(new Uint8ClampedArray(src), c.w, c.h), 0, 0);
      g.drawImage(tmp, px, py, cw, chh);
      const r = state.rows[from + k];
      if (!cap || !r) continue;
      const text = cap(r);
      g.font = `${Math.round(11 * scale)}px monospace`;
      const tw = g.measureText(text).width + 8;
      g.fillStyle = 'rgba(0,0,0,0.72)';
      g.fillRect(px + 2, py + chh - 15 * scale, tw, 14 * scale);
      g.fillStyle = '#ffd400';
      g.fillText(text, px + 6, py + chh - 4 * scale);
    }
    return cv.toDataURL('image/jpeg', 0.9);
  },
};
