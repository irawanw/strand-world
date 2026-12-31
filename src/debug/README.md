# src/debug

Debug tooling: lil-gui panel (hidden unless `?debug=1` or F1), stats-gl overlay,
`?bench=1` instrumentation hooks. `dev.ts` exposes `window.__STRAND` internals
behind a flag; production builds keep it inert.

`kills.ts` prices ONE fragment term inside a megashader: `?tk=` (terrain,
`TERRAIN_KILLS`), `?gk=` (grass, `GRASS_KILLS`) and `?rk=` (realism mode,
`REAL_KILLS`, docs/realism/README.md 5) each write a `KILL_*` define into the
material; `render/shared/realDefines.ts` is the realism side of that.

`attributeUploadWatch.ts` is bench-only (`?bench=1`, installed by App): it wraps
three's `Attributes.update` / `Geometries.updateAttributes` to count every GPU
attribute re-upload by geometry/object name, attribute name, bytes and reason
(`dynamic` usage vs a `version` bump), and exposes `__STRAND.attributeUploads()`. It
is observation only; `meanWatch.ts` names the writer of a shared-uniform change.
