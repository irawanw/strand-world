/* sotmOakSwitch.ts - the URL switches of the SOTM oak (moved out of sotmOakSystem for its file
 * cap; behaviour unchanged). sotmOakSystem re-exports both. */
import { pageSearch } from '../../core/pageSearch';
import { GROWN_TREE_QUERY_KEY } from '../../catalog/trees';

/** LAB V2: `?oaklab=1` is the
 *  game world, unchanged (terrain, sky, sun, time of day, wind, sway, post), with the walker
 *  parked, an orbit camera on the oak and the lab's settings panel driving the SAME uniforms. */
export function oakLabOn(): boolean {
  return typeof location !== 'undefined' && new URLSearchParams(pageSearch()).get('oaklab') === '1';
}

export function sotmOakOn(): boolean {
  if (typeof location === 'undefined') return false;
  if (oakLabOn()) return true;
  const v = new URLSearchParams(pageSearch()).get(GROWN_TREE_QUERY_KEY);
  if (v === 'sotm') return true;
  if (v === '0') return false;
  return import.meta.env.BASE_URL === '/preview/';
}

/** The one-tree lab (`?lab=fw&fwN=1`): only the stand tree under review is drawn - the hero oak
 *  next to it hid the tree being compared (impostor vs simple mesh shots). */
export function labOneTree(): boolean {
  if (typeof location === 'undefined') return false;
  const q = new URLSearchParams(pageSearch());
  return q.get('lab') === 'fw' && q.get('fwN') === '1';
}
