/* serve.mjs — minimal static file server for dist/ (no deps).
 * Purpose: serve the built app to headless Chrome on a fixed local port.
 * API: `startServer({ root, port }) -> { url, port, close() }`.
 * Invariants: resolves paths inside root only (no traversal); port 0 picks a
 * free port. Used by shots.mjs; runnable standalone for manual inspection.
 * How to change safely: keep the traversal guard; add MIME types, not routes. */
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.wasm': 'application/wasm',
  '.glsl': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8'
};

export function startServer({ root, port = 0 }) {
  const absRoot = path.resolve(root);
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      let rel = decodeURIComponent(url.pathname);
      if (rel.endsWith('/')) rel += 'index.html';
      const file = path.normalize(path.join(absRoot, rel));
      if (!file.startsWith(absRoot + path.sep) && file !== absRoot) {
        res.writeHead(403).end('forbidden');
        return;
      }
      const data = await fs.readFile(file);
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' });
      res.end(data);
    } catch {
      res.writeHead(404).end('not found');
    }
  });
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const { port: actual } = server.address();
      resolve({
        url: `http://127.0.0.1:${actual}/`,
        port: actual,
        close: () => new Promise((r) => server.close(r))
      });
    });
  });
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  const s = await startServer({ root: 'dist', port: 8123 });
  console.log('serving dist at', s.url);
}
