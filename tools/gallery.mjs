/* gallery.mjs — static shot gallery (AGENTS.md "Reporting").
 * Purpose: one HTML page per phase so the user reviews shots without digging
 * through shots/latest; lists latest poses with their report.json stats and
 * prev-run thumbnails for side-by-side comparison.
 * Inputs: shots/latest/, shots/prev/ (optional), shots/latest/report.json.
 * Output: shots/gallery/index.html (self-contained except the PNG refs).
 * How to change safely: keep it dependency-free; it must run on a box with
 * nothing but node. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const latest = path.join(ROOT, 'shots/latest');
const prev = path.join(ROOT, 'shots/prev');
const gallery = path.join(ROOT, 'shots/gallery');

const report = fs.existsSync(path.join(latest, 'report.json'))
  ? JSON.parse(fs.readFileSync(path.join(latest, 'report.json'), 'utf8'))
  : { poses: [] };

const rows = report.poses.map((p) => {
  const prevExists = fs.existsSync(path.join(prev, p.file));
  const s = p.stats ?? {};
  const err = (p.consoleErrors ?? []).length
    ? `<span class="bad">${p.consoleErrors.length} console errors</span>`
    : '<span class="ok">clean</span>';
  return `<section>
  <h2>${p.name}</h2>
  <p>${err} · calls=${p.info?.calls ?? '?'} tris=${p.info?.triangles ?? '?'} ·
     black=${s.blackPct ?? '?'}% white=${s.whitePct ?? '?'}% sky=${s.skyPct ?? '?'}%
     mean=${s.meanLum ?? '?'} · diff vs prev=${p.diffPct ?? 'n/a'}%</p>
  <div class="pair">
    <figure><img src="../latest/${p.file}" alt="${p.name} latest"><figcaption>latest</figcaption></figure>
    ${prevExists ? `<figure><img src="../prev/${p.file}" alt="${p.name} prev"><figcaption>prev</figcaption></figure>` : ''}
  </div>
</section>`;
}).join('\n');

fs.mkdirSync(gallery, { recursive: true });
fs.writeFileSync(
  path.join(gallery, 'index.html'),
  `<!DOCTYPE html><html><head><meta charset="utf-8"><title>STRAND gallery</title>
<style>
 body{font:13px/1.5 system-ui;background:#111418;color:#d7dee6;margin:24px}
 h1{font-size:18px} h2{font-size:15px;margin-bottom:4px}
 img{max-width:48%;border:1px solid #333c46;border-radius:4px}
 .pair{display:flex;gap:12px} figure{margin:0} figcaption{color:#7d8ea0;font-size:11px}
 .ok{color:#7fc98a} .bad{color:#e26565}
</style></head><body>
<h1>STRAND shots — seed ${report.seed ?? '?'} (${report.generatedAt ?? 'no run yet'})</h1>
${rows || '<p>No shots yet. Run <code>npm run shots</code>.</p>'}
</body></html>`
);
console.log('gallery written:', path.join(gallery, 'index.html'));
