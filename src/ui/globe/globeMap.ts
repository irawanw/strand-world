/* globeMap.ts - the start globe: a small ball in the corner, and the big one to pick a place on Earth.
 * Purpose: let the player choose where to start, by hand on the globe, by name, or by coordinates.
 * Inputs: where the player is now (asked when the globe opens); keys M and Esc; the picture earth.webp.
 * Outputs: a journey there (app/travel.ts).
 * Invariants: nothing is drawn while the globe is closed, and its big picture is let go. While it is open no
 *   key press reaches the game; key releases do, so a held key never sticks.
 * How to change safely: projection and text reading live in globeMath.ts (tested); places in config/globePlaces.ts. */
import './globeMap.css';
import earthUrl from './earth.webp';
import { GLOBE_PLACES } from '../../config/globePlaces';
import type { Destination } from '../../app/travel';
import type { GeoPoint } from '../../world/earth/place';
import {
  GLOBE_MAX_LAT, isSea, paintGlobe, project, readCoordinates, unproject, wrapLon, writeCoordinates,
  type GlobeView, type Picture
} from './globeMath';

const BIG_PX = 560, MINI_PX = 168, ZOOM_MAX = 8, CLICK_PX = 5;
const HINT = 'Drag to turn, scroll to zoom, click to choose.';

async function loadPicture(width: number): Promise<Picture> {
  const blob = await (await fetch(earthUrl)).blob();
  const img = await createImageBitmap(blob, { resizeWidth: width, resizeHeight: width / 2, resizeQuality: 'high' });
  const ctx = new OffscreenCanvas(width, width / 2).getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  img.close();
  return ctx.getImageData(0, 0, width, width / 2);
}

function dot(ctx: CanvasRenderingContext2D, v: GlobeView, p: GeoPoint, r: number, fill: string): void {
  const at = project(v, p), mid = ctx.canvas.width / 2;
  if (!at) return;
  ctx.beginPath();
  ctx.arc(mid + at.x, mid + at.y, r, 0, 2 * Math.PI);
  ctx.fillStyle = fill;
  ctx.strokeStyle = 'rgba(0,0,0,0.65)';
  ctx.lineWidth = 2;
  ctx.fill();
  ctx.stroke();
}

function drawBall(canvas: HTMLCanvasElement, v: GlobeView, pic: Picture, smooth: boolean): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d')!, px = ctx.createImageData(canvas.width, canvas.height);
  paintGlobe(px.data, canvas.width, v, pic, smooth);
  ctx.putImageData(px, 0, 0);
  return ctx;
}

type GoTo = (to: Destination) => Promise<void>;

const PANEL = '<canvas></canvas><div id="globeSide"><h2>Where to?</h2><div id="globePlaces"></div>'
  + '<input aria-label="Coordinates" placeholder="or type: latitude, longitude" spellcheck="false">'
  + '<div id="globeNote"></div><button id="globeGo" disabled>Go there</button><button id="globeClose">Back (Esc)</button></div>';

class BigGlobe {
  private readonly root = document.createElement('div');
  private readonly canvas: HTMLCanvasElement;
  private readonly input: HTMLInputElement;
  private readonly note: HTMLElement;
  private readonly go: HTMLButtonElement;
  private pic: Picture | null = null;
  private view: GlobeView = { lon: 0, lat: 0, radius: BIG_PX / 2 - 2 };
  private here: GeoPoint = { lon: 0, lat: 0 };
  private pick: Destination | null = null;
  private drag: { x: number; y: number; far: number } | null = null;
  private drawAsked = false;

  constructor(private readonly goTo: GoTo) {
    this.root.id = 'globePanel';
    this.root.hidden = true;
    this.root.innerHTML = PANEL;
    document.body.appendChild(this.root);
    this.canvas = this.root.querySelector('canvas')!;
    this.canvas.width = this.canvas.height = BIG_PX;
    this.input = this.root.querySelector('input')!;
    this.note = this.root.querySelector('#globeNote')!;
    this.go = this.root.querySelector('#globeGo')!;
    const list = this.root.querySelector('#globePlaces')!;
    for (const p of GLOBE_PLACES) {
      const b = document.createElement('button');
      b.textContent = p.name;
      b.addEventListener('click', () => { this.face(p); this.choose(p); });
      list.appendChild(b);
    }
    this.go.addEventListener('click', () => this.leave());
    this.root.querySelector('#globeClose')!.addEventListener('click', () => this.close());
    this.input.addEventListener('input', () => this.typed());
    this.listenPointer();
  }

  get open(): boolean { return !this.root.hidden; }

  show(here: GeoPoint): void {
    this.here = here;
    this.view = { lon: here.lon, lat: here.lat, radius: BIG_PX / 2 - 2 };
    this.pick = null;
    this.input.value = '';
    this.go.disabled = true;
    this.note.textContent = HINT;
    this.root.hidden = false;
    loadPicture(4096).then((p) => { if (this.open) { this.pic = p; this.redraw(); } },
      () => { this.note.textContent = 'The globe picture did not load. You can still pick a name or type coordinates.'; });
  }

  close(): void { this.root.hidden = true; this.pic = null; this.drag = null; }

  /** Every key press while open; true = the browser should not act on it. */
  key(e: KeyboardEvent): boolean {
    const typing = e.target === this.input;
    if (e.code === 'Escape' || (e.code === 'KeyM' && !typing)) { this.close(); return true; }
    if (e.code === 'Enter' && typing) { this.leave(); return true; }
    return false;
  }

  private leave(): void { 
    const to = this.pick;
    if (to && !this.go.disabled) { this.close(); void this.goTo(to); }
  }
  private face(p: GeoPoint): void { this.view = { ...this.view, lon: p.lon, lat: p.lat }; }

  private choose(p: Destination, fromText = false): void {
    const sea = !p.home && !fromText && this.pic !== null && isSea(this.pic, p), far = Math.abs(p.lat) > GLOBE_MAX_LAT;
    this.pick = p;
    this.go.disabled = sea || far;
    this.note.textContent = sea ? 'That is open sea. Choose a spot on land.' : far ? 'Too close to the pole.'
      : 'You start on gentle ground near this spot.';
    if (!fromText) this.input.value = writeCoordinates(p);
    this.redraw();
  }

  private typed(): void {
    const p = readCoordinates(this.input.value);
    if (p) { this.face(p); this.choose(p, true); return; }
    this.pick = null;
    this.go.disabled = true;
    this.note.textContent = this.input.value.trim() ? 'Two numbers, like 27.9881, 86.9250' : HINT;
    this.redraw();
  }

  private listenPointer(): void {
    const c = this.canvas, scale = (): number => BIG_PX / c.clientWidth;
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation()); // the game looks around on a drag
    c.addEventListener('pointerdown', (e) => { c.setPointerCapture(e.pointerId); this.drag = { x: e.clientX, y: e.clientY, far: 0 }; });
    c.addEventListener('pointermove', (e) => {
      const d = this.drag;
      if (!d) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y, turn = (180 / Math.PI) * scale() / this.view.radius;
      this.drag = { x: e.clientX, y: e.clientY, far: d.far + Math.abs(dx) + Math.abs(dy) };
      if (this.drag.far < CLICK_PX) return;
      const lat = Math.max(-89, Math.min(89, this.view.lat + dy * turn));
      this.view = { ...this.view, lon: wrapLon(this.view.lon - dx * turn / Math.max(0.25, Math.cos(lat * Math.PI / 180))), lat };
      this.redraw();
    });
    c.addEventListener('pointerup', (e) => {
      const click = this.drag !== null && this.drag.far < CLICK_PX, box = c.getBoundingClientRect();
      this.drag = null;
      const p = click ? unproject(this.view, (e.clientX - box.left) * scale() - BIG_PX / 2, (e.clientY - box.top) * scale() - BIG_PX / 2) : null;
      if (p) this.choose(p); else this.redraw();
    });
    c.addEventListener('pointercancel', () => { this.drag = null; });
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const least = BIG_PX / 2 - 2;
      this.view = { ...this.view, radius: Math.min(least * ZOOM_MAX, Math.max(least, this.view.radius * Math.exp(-e.deltaY * 0.0015))) };
      this.redraw();
    }, { passive: false });
  }

  private redraw(): void {
    if (this.drawAsked) return;
    this.drawAsked = true;
    requestAnimationFrame(() => {
      this.drawAsked = false;
      if (!this.pic || !this.open) return;
      const ctx = drawBall(this.canvas, this.view, this.pic, this.drag === null);
      for (const p of GLOBE_PLACES) dot(ctx, this.view, p, 3, 'rgba(255,255,255,0.9)');
      dot(ctx, this.view, this.here, 6, '#5fc3ff');
      if (this.pick) dot(ctx, this.view, this.pick, 7, '#f2b632');
    });
  }
}

/** Put the small globe in the corner. `where` = the player's place on Earth now; `goTo` takes them elsewhere. */
export function installGlobe(where: () => GeoPoint, goTo: GoTo): void {
  let big: BigGlobe | null = null;
  const button = document.createElement('button'), canvas = document.createElement('canvas');
  button.id = 'globeMini';
  button.title = 'Choose a place on Earth (M)';
  button.setAttribute('aria-label', button.title);
  canvas.width = canvas.height = MINI_PX;
  button.appendChild(canvas);
  document.body.appendChild(button);
  const open = (): void => { big ??= new BigGlobe((to) => goTo(to).then(mini)); big.show(where()); button.blur(); };
  button.addEventListener('pointerdown', (e) => e.stopPropagation());
  button.addEventListener('click', open);
  window.addEventListener('keydown', (e) => {
    if (big?.open) {
      if (big.key(e)) e.preventDefault();
      e.stopImmediatePropagation();
    } else if (e.code === 'KeyM' && !e.repeat && !e.ctrlKey && !e.metaKey && !(e.target instanceof HTMLInputElement)) open();
  }, { capture: true });
  const mini = (): Promise<void> => loadPicture(1024).then((pic) => {
    const here = where(), v = { lon: here.lon, lat: here.lat, radius: MINI_PX / 2 - 2 };
    dot(drawBall(canvas, v, pic, true), v, here, 9, '#f2b632');
  }, () => { button.textContent = 'Map'; });
  void mini();
}
