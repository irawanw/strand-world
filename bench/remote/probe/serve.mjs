/* serve.mjs - a no-store static file server for the box-side probes, shared
 * by clump_atlas_probe.mjs and cp29a_probe.mjs (structure rules: one copy).
 * Inputs: a dist root. Outputs: { port, close() }. Binds 127.0.0.1 only. */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.wasm': 'application/wasm',
  '.bin': 'application/octet-stream', '.glsl': 'text/plain'
};

export function startServer(dist) {
  const ROOT = path.resolve(dist);
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(req.url.split('?')[0]);
    const file = path.join(ROOT, rel === '/' ? 'index.html' : rel);
    if (!file.startsWith(ROOT)) {
      res.writeHead(403);
      res.end();
      return;
    }
    fs.readFile(file, (e, buf) => {
      if (e) {
        res.writeHead(404);
        res.end('no ' + rel);
        return;
      }
      res.writeHead(200, {
        'content-type': MIME[path.extname(file)] ?? 'application/octet-stream',
        'cache-control': 'no-store'
      });
      res.end(buf);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () =>
      resolve({ port: server.address().port, close: () => server.close() }));
  });
}
