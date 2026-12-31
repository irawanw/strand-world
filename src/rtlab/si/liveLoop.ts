import { shareView } from './viewShare';
// liveLoop.ts - R3/S4: live-mode camera input (WASD + Q/E fly + drag-look) and view setup
// (canvas, HUD, blit pipeline). Input owns its key state; the frame loop only calls apply(dt).
// Q/E auto-enables free flight on first press; until then the camera walks at eye height.
// Z copies the exact current view URL (see viewShare.ts).

export class CameraInput {
  private readonly keys = new Set<string>();
  private drag = false;
  private moved = false;
  private flyMode: boolean;

  /** True once Q/E or ?fly=1 enabled free flight. */
  get isFly(): boolean { return this.flyMode; }

  constructor(cv: HTMLCanvasElement, private readonly camF: number[],
              private readonly eye: number, startFly: boolean) {
    this.flyMode = startFly;
    addEventListener('keydown', (e) => {
      if (e.code === 'KeyZ' && !e.repeat) { e.preventDefault(); shareView(this.camF, this.flyMode); }
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    cv.addEventListener('pointerdown', () => { this.drag = true; });
    addEventListener('pointerup', () => { this.drag = false; });
    addEventListener('pointermove', (e) => {
      if (!this.drag) return;
      this.camF[3]! += e.movementX * 0.15;
      this.camF[4] = Math.max(-85, Math.min(85, this.camF[4]! - e.movementY * 0.15));
      this.moved = true;
    });
  }

  /** Apply one frame of input; returns true if the camera moved this frame. */
  apply(dt: number): boolean {
    const sp = (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? 12 : 3) * dt;
    const yaw = this.camF[3]! * Math.PI / 180, fx = Math.sin(yaw), fz = -Math.cos(yaw);
    const mv = (k: string, dx: number, dy: number, dz: number): void => {
      if (!this.keys.has(k)) return;
      this.camF[0]! += dx * sp; this.camF[1]! += dy * sp; this.camF[2]! += dz * sp;
      this.moved = true;
    };
    mv('KeyW', fx, 0, fz); mv('KeyS', -fx, 0, -fz);
    mv('KeyD', -fz, 0, fx); mv('KeyA', fz, 0, -fx);
    if (this.keys.has('KeyQ') || this.keys.has('KeyE')) this.flyMode = true;
    mv('KeyE', 0, 1, 0); mv('KeyQ', 0, -1, 0);
    this.camF[1] = this.flyMode ? Math.max(0.3, this.camF[1]!) : this.eye;
    const moved = this.moved;
    this.moved = false;
    return moved;
  }
}

/** Canvas, HUD, blit pipeline and input for the live view. */
export function setupLiveView(d: GPUDevice, canvas: HTMLCanvasElement, ctx: GPUCanvasContext,
  format: GPUTextureFormat, finalTex: GPUTexture, camF: number[], eye: number, startFly: boolean) {
  const hud = document.createElement('div');
  hud.id = 'si-hud';
  hud.style.cssText = 'position:fixed;left:8px;top:8px;color:#fff;font:13px monospace;background:#0008;padding:4px 8px;z-index:2';
  document.body.appendChild(hud);
  ctx.configure({ device: d, format, alphaMode: 'opaque' });
  const mod = d.createShaderModule({ code: `
@group(0) @binding(0) var src: texture_2d<f32>;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)); return vec4f(p * 2.0 - 1.0, 0.0, 1.0); }
@fragment fn fs(@builtin(position) q: vec4f) -> @location(0) vec4f { return textureLoad(src, vec2i(q.xy), 0); }` });
  const pipe = d.createRenderPipeline({ layout: 'auto', vertex: { module: mod, entryPoint: 'vs' },
    fragment: { module: mod, entryPoint: 'fs', targets: [{ format }] }, primitive: { topology: 'triangle-list' } });
  const bg = d.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [
    { binding: 0, resource: finalTex.createView() }] });
  return { hud, pipe, bg, input: new CameraInput(canvas, camF, eye, startFly) };
}
