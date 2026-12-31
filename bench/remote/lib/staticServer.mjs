/* staticServer.mjs — minimal static file server for the 3060-side harnesses.
 * Purpose: serve a built `dist/` tree to headless Chrome over http://127.0.0.1
 * (a secure context, required by WebGPU and by the app's asset fetches).
 * Inputs: `{ root, port = 0, strip = '' }`; `root` is the directory that holds
 * index.html, and `strip` is the deployed base prefix (`/x10pre/`) a build made
 * with `vite --base` carries in every URL - it is stripped before resolving, the
 * same mapping fastshot.mjs does (PT.13 CP1, so walk_fps can serve any dist dir).
 * Outputs: a promise for `{ url, port, close() }`, where port 0 asks the OS for
 * a free port.
 * Invariants: every resolved path stays inside `root` (no traversal); `/` maps
 * to index.html; a missing file is a 404 with no body. One MIME table, a
 * superset of what the build emits, so a new asset type never needs a per-script
 * copy.
 * How to change safely: add MIME entries, not routes; keep the traversal guard
 * before any filesystem call. */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.ktx2': 'image/ktx2',
  '.bin': 'application/octet-stream',
  '.glsl': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8'
};

/**
 * Resolve a request path under `root`, or return null when it escapes.
 * `rel` is decoded and query-stripped by the caller.
 */
function resolveInside(root, rel) {
  const file = path.normalize(path.join(root, rel));
  if (file !== root && !file.startsWith(root + path.sep)) return null;
  return file;
}

/** Listen on 127.0.0.1 and resolve `{ url, port, close }` once the port is known. */
function listen(server, port) {
  return new Promise((resolve) => {
    const ready = () => {
      const actual = server.address().port;
      resolve({
        url: `http://127.0.0.1:${actual}/`,
        port: actual,
        close: () => new Promise((done) => server.close(done))
      });
    };
    server.listen(port, '127.0.0.1', ready);
  });
}

/** Start the server and resolve once the OS-assigned port is known. */
export function startStaticServer({ root, port = 0, strip = '' }) {
  const absRoot = path.resolve(root);
  const server = http.createServer((req, res) => {
    let rel;
    try {
      rel = decodeURIComponent((req.url ?? '/').split('?')[0]);
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (strip && rel.startsWith(strip)) rel = '/' + rel.slice(strip.length);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = resolveInside(absRoot, rel);
    if (!file) {
      res.writeHead(403).end();
      return;
    }
    fs.readFile(file, (err, buf) => {
      if (err) {
        res.writeHead(404).end();
        return;
      }
      const type = MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
      res.writeHead(200, { 'content-type': type }).end(buf);
    });
  });
  return listen(server, port);
}

/** Serve one fixed HTML document on 127.0.0.1: the `navigator.gpu` probes need
 * a real secure context, not a file:// page. Same handle shape as
 * startStaticServer. */
export function startHtmlServer(body, { port = 0 } = {}) {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(body);
  });
  return listen(server, port);
}
