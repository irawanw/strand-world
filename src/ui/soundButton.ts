/* soundButton.ts - the speaker in the corner: sound on and off (also key N), remembered for the next visit.
 * Inputs: an object with `muted`. Outputs: one button beside the small globe.
 * How to change safely: its look is soundButton.css; it must not take the keyboard from the walker (blur). */
import './soundButton.css';

const KEY = 'strand.muted';
const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true">'
  + '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path class="on" d="M15 9a4.2 4.2 0 0 1 0 6M17.5 6.5a7.8 7.8 0 0 1 0 11"/>'
  + '<path class="off" d="M15.5 9.5l5 5M20.5 9.5l-5 5"/></svg>';

const remembered = (): boolean => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };

export function installSoundButton(sound: { muted: boolean }): void {
  const b = document.createElement('button');
  b.id = 'soundButton';
  b.innerHTML = ICON;
  const set = (off: boolean): void => {
    sound.muted = off;
    b.classList.toggle('muted', off);
    b.title = off ? 'Sound on (N)' : 'Sound off (N)';
    b.setAttribute('aria-label', b.title);
    try { localStorage.setItem(KEY, off ? '1' : '0'); } catch { /* a private window forgets */ }
  };
  set(remembered());
  b.addEventListener('pointerdown', (e) => e.stopPropagation());
  b.addEventListener('click', () => { set(!sound.muted); b.blur(); });
  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyN' && !e.repeat && !e.ctrlKey && !e.metaKey && !(e.target instanceof HTMLInputElement)) set(!sound.muted);
  });
  document.body.appendChild(b);
}
