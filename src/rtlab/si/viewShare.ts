// viewShare.ts - copy an exact, replayable live view. The first line is the full URL with only
// cam/fly replaced (all other query params, including sun/forest/quality, stay as they are);
// the second line is a one-line human-readable summary for bug reports.

const normYaw = (y: number): number => ((y % 360) + 360) % 360;

export function viewShareText(camF: number[], fly: boolean): string {
  const url = new URL(location.href);
  const yaw = normYaw(camF[3]!), pitch = camF[4]!;
  const cam = [camF[0]!, camF[1]!, camF[2]!].map((v) => v.toFixed(2)).join(',') +
    `,${yaw.toFixed(1)},${pitch.toFixed(1)}`;
  url.searchParams.set('cam', cam);
  if (fly) url.searchParams.set('fly', '1'); else url.searchParams.delete('fly');
  const page = url.pathname.split('/').pop() || 'si.html';
  const si = (window as unknown as { __SI?: Record<string, unknown> }).__SI;
  const build = (si?.build as string | undefined) || page;
  const sun = url.searchParams.get('sun') ?? '-';
  return `${url.toString()}\ncam=${cam} fly=${fly ? 1 : 0} sun=${sun} page=${page} build=${build}`;
}

/** Toast lives outside the HUD: the live loop rewrites HUD text every frame. */
function toastEl(): HTMLElement {
  let el = document.getElementById('si-view-toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'si-view-toast';
    el.style.cssText = 'position:fixed;left:50%;top:12px;transform:translateX(-50%);color:#fff;' +
      'font:14px monospace;background:#000d;padding:8px 14px;z-index:10;pointer-events:none';
    document.body.appendChild(el);
  }
  return el;
}

/** Copy the view, log it, publish it on __SI.lastView, and show feedback in the toast. */
export function shareView(camF: number[], fly: boolean): void {
  const text = viewShareText(camF, fly);
  console.log('[VIEW]', text);
  const si = (window as unknown as { __SI?: Record<string, unknown> }).__SI;
  if (si) si.lastView = text;
  const el = toastEl();
  el.textContent = '';
  el.style.pointerEvents = 'none';
  const clear = (msg: string, ms: number): void => {
    el.textContent = msg;
    window.setTimeout(() => { if (el.textContent === msg) el.textContent = ''; }, ms);
  };
  const fallback = (): void => {
    el.textContent = '';
    el.style.pointerEvents = 'auto';
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'width:680px;height:110px;background:#111;color:#fff';
    el.appendChild(ta);
    ta.focus(); ta.select();
    window.setTimeout(() => { el.textContent = ''; el.style.pointerEvents = 'none'; }, 10000);
  };
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(() => clear('Z: view copied', 3000), fallback);
  else fallback();
}
