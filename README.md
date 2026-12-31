# STRAND

A walking world in the browser: a Scottish loch and coast, native woods placed by the real woodland survey, meadows, hills with gullies,
volumetric clouds and a moving sea. Built with three.js, TypeScript and WebGPU.

**[Play it](https://irawanw.github.io/strand/)** (desktop Chrome or Edge with WebGPU and a real graphics
card; about 130 MB, and the first load can take a minute).

## Run it yourself

Needs Node.js 22 or newer.

```sh
npm ci
STRAND_X10SEA=1 npx vite            # development server
STRAND_X10SEA=1 npx vite build      # production build in dist/
npx vitest run                      # tests
npm run check:rules                 # code rules
```

`STRAND_X10SEA=1` starts the full forest and sea world by default. On Windows PowerShell, set it first with
`$env:STRAND_X10SEA=1`.

## Where things are

| Folder | What |
|---|---|
| `src/world` | terrain height, habitats, where plants and rocks go |
| `src/render` | terrain, grass, trees, water, clouds, post effects |
| `src/shaders` | GLSL and WGSL shaders (GLSL is translated to three.js TSL at build time) |
| `src/config` | all tuning numbers |
| `src/lab`, `src/rtlab` | isolated test scenes and ray tracing experiments |
| `tools` | asset downloads, bakes, checks, measuring scripts |
| `docs` | design notes; start with `docs/CODEMAP.md` and `docs/ARCHITECTURE.md` |

Some notes and measuring scripts mention files or machines from the original workspace that are not here.

## Licence

STRAND's own code is [MIT](LICENSE). It stands on a lot of other open work:

- [Third-party code](THIRD_PARTY_NOTICES.md)
- [Textures, models and height data](assets/LICENSES.md)
- `src/world/height/erosion.ts` is under [MPL-2.0](LICENSES/MPL-2.0.txt)
