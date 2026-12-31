/* Vite config for STRAND.
 * Purpose: dev server + production build of the src/ ES-module app.
 * Invariants: workers are bundled with `format: 'es'` so they run from
 * `dist/` without extra server config; shaders are `?raw` imports.
 * W0b: `*.glsl?tsl&variant=x` is generated IN MEMORY at build time (never committed)
 * by tools/glsl2tsl.mjs, so the GLSL stays the single source of truth and the repo
 * does not carry 50k lines of generated JS. Defines come from the material's one JSON.
 * How to change safely: keep the worker ES format; add plugins only with a comment
 * naming the reason. */
import { defineConfig } from 'vitest/config';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { generateTsl } from './tools/glsl2tsl.mjs';

/** One registry: a shader's variants always come from THAT material's defines JSON. */
const TSL_VARIANTS = JSON.parse(readFileSync(
  path.join(import.meta.dirname, 'tools/tslVariants.json'), 'utf8')) as Record<string, string>;

/** Build-time GLSL -> TSL: no generated file ever lands in src/ or git. */
const glslTslPlugin = {
  name: 'glsl-to-tsl',
  enforce: 'pre' as const,
  resolveId(id: string) { return id.includes('?tsl') ? id : null; },
  load(id: string) {
    const m = id.match(/^(.*\.glsl)\?tsl&variant=(\w+)$/);
    if (!m) return null;
    const shader = path.basename(m[1]!);
    const variant = m[2]!;
    const defsFile = TSL_VARIANTS[shader];
    if (!defsFile) throw new Error(`glsl-to-tsl: no defines registry for "${shader}"`);
    const all = JSON.parse(readFileSync(path.join(import.meta.dirname, defsFile), 'utf8')) as Record<string, Record<string, string>>;
    const defs = all[variant];
    if (!defs) throw new Error(`glsl-to-tsl: unknown variant "${variant}" for "${shader}"`);
    return generateTsl(shader, defs, variant);
  }
};

/** The /x10sea/ demo boots WebGPU with the forest on, without typed parameters.
 * Only this build sets STRAND_X10SEA=1; /play/, /preview/ and /x10/ keep the shared
 * index.html untouched (their plain links still boot the old way). Every default is
 * filled ONLY when the parameter is absent, so an explicit value always wins
 * (`?gpu=webgl`, `?field=0`, `?lab=`) - that is the escape. */
const X10SEA_DEFAULTS: Record<string, string> = {
  gpu: 'webgpu',
  lab: 'fw',
  oak: 'sotm',
  field: '1'
};
const x10seaDefaults = {
  name: 'x10sea-defaults',
  transformIndexHtml: {
    order: 'pre' as const,
    handler(html: string) {
      if (process.env.STRAND_X10SEA !== '1') return html;
      const pairs = Object.entries(X10SEA_DEFAULTS)
        .map(([k, v]) => `if(!u.searchParams.has('${k}'))u.searchParams.set('${k}','${v}');`)
        .join('');
      // The demo opens on the coast_forest start pose, but an explicit pose or
      // cam always wins (a reviewer's link keeps its own camera).
      const start = `if(!u.searchParams.has('pose')&&!u.searchParams.has('cam'))`
        + `u.searchParams.set('pose','coast_forest');`;
      const script = `<script>(function(){try{var u=new URL(location.href);`
        + `${pairs}${start}history.replaceState(history.state,'',u.pathname+u.search+u.hash);`
        + `}catch(e){}})();</script>`;
      return html.replace('<script type="module"', `${script}\n  <script type="module"`);
    }
  }
};

/** PT.15 CP1: TreeGen builds every primitive at hero resolution. The folder
 * src/veg/pt/treegenCheap carries copies of the package's plants/surfaces.js and
 * plants/flowers.js whose primitive counts follow ONE setCheap(level) knob (see
 * its README). Redirect the package's own imports of those two files to the
 * copies - in the page build AND in worker.plugins, because pt.worker.ts is
 * where TreeGen runs. Level 0 is the untouched original, so this is a superset. */
/** Real path of a directory (resolves symlinks); the path itself when it is missing. */
function realDir(p: string): string {
  try { return realpathSync(p); } catch { return p; }
}

const treegenCheapPlugin = {
  name: 'treegen-cheap',
  enforce: 'pre' as const,
  resolveId(source: string, importer?: string) {
    if (!importer) return null;
    // Vite hands real paths as importers; a symlinked node_modules (a git worktree
    // linked to the main checkout) never matched the link path, and the game silently
    // shipped TreeGen's hero flowers (12-28: lupine 26480 tris at every tier vs 6720/3408).
    const pkgPlants = realDir(path.join(import.meta.dirname, 'node_modules/threejs-tree-gen/src/plants'));
    const cheapDir = realDir(path.join(import.meta.dirname, 'src/veg/pt/treegenCheap'));
    const imp = importer.split('?')[0]!;
    if (!source.startsWith('.')) return null;
    const resolved = path.resolve(path.dirname(imp), source);
    const cheap: Record<string, string> = {
      [path.join(pkgPlants, 'surfaces.js')]: path.join(cheapDir, 'surfaces.js'),
      [path.join(pkgPlants, 'flowers.js')]: path.join(cheapDir, 'flowers.js'),
      [path.join(pkgPlants, 'fern-geometry.js')]: path.join(cheapDir, 'fern-geometry.js')
    };
    if (cheap[resolved]) return cheap[resolved];
    // our copies' other relative imports live next to the originals in the package
    if (imp.startsWith(cheapDir + path.sep) && !existsSync(resolved)) {
      return path.resolve(pkgPlants, source);
    }
    return null;
  }
};

export default defineConfig({
  plugins: [glslTslPlugin, treegenCheapPlugin, x10seaDefaults],
  build: {
    target: 'es2022',
    sourcemap: true,
    // PT.1: ptlab.html (the ProcThreeTree lab page, ?lab=pt) builds beside the
    // game entry so fastshot can shoot it from the same dist; the game bundle
    // itself gains nothing (the pt code is reachable only from that entry).
    rollupOptions: {
      input: {
        main: path.join(import.meta.dirname, 'index.html'),
        ptlab: path.join(import.meta.dirname, 'ptlab.html'),
        // PT.15: flowerlab.html - the 7 near flower/fern species side by side, L0/L1/L2 rows
        flowerlab: path.join(import.meta.dirname, 'flowerlab.html')
      }
    }
  },
  // PT.11: TreeGen's grassGeometry is not in the package's exports map (./src/index.js only);
  // this alias reaches the same pinned MIT file directly (types: src/veg/pt/threejs-tree-gen.d.ts).
  resolve: {
    alias: {
      'treegen-grass': path.join(import.meta.dirname, 'node_modules/threejs-tree-gen/src/grass.js')
    }
  },
  worker: {
    format: 'es',
    // PT.15 CP1: the pt worker is where TreeGen grows - the cheap surfaces /
    // flowers copies must be redirected in the worker bundle too.
    plugins: () => [treegenCheapPlugin]
  },
  server: {
    port: 5173
  },
  test: {
    include: ['src/**/*.test.ts', 'tools/**/*.test.mjs'],
    server: { deps: { inline: ['threejs-tree-gen'] } }
  }
});
