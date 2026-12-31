# src/lab/pt — ProcThreeTree lab page (`ptlab.html`)

Lab-only page (`?lab=pt`, not in live): PT.1 geometry gate, PT.2 materials gate.
One TreeGen English Oak at STRAND's medium height (12 m) in a worker, shown at
full detail (L0) and the planTreeLODs 'full' L1/L2 decimations beside our real
in-game medium oak (sotmOakSystem path), under the PT.2 TSL materials (normal/
ORM, vertex tint, leaf translucency + underside, wind sway/flutter).
`?single&ptSeed=334&ptHeight=10` shoots the editor pair frame.

Shot with: `node tools/fastshot.mjs pt1 --build --page ptlab.html
--query 'lab=pt&seed=7' --cams 'pt=coast_forest' --grep pt --loaderMs 70000`
(the page publishes `window.__STRAND` once frames exist; `[pt]` console lines
carry tri counts + worker build times). Data: `src/veg/pt/`.
