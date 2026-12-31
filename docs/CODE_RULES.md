# STRAND code rules

These rules apply to every module, old and new: terrain, grass, water, sky, weather, particles,
scene objects, audio, tools. `npm run check` enforces the measurable ones
(`tools/structure_check.mjs`), so a change that breaks them does not pass.

**The target:** any bug is located and fixed in under 15 minutes.

**The test of the structure:** given a symptom on screen, a reader finds the one function that
causes it in minutes, using `docs/CODEMAP.md` and a debug view. If that takes hours, the
structure is wrong, and fixing the structure comes before fixing the bug.

## 1. Size limits (enforced)

| unit | limit |
|---|---|
| source file (`.ts`, `.mjs`, `.glsl`, `.wgsl`) | 400 lines |
| test file | 700 lines |
| function, method, GLSL or WGSL function (`main()` included) | 100 lines |
| test function | 200 lines |
| duplicate code (6+ identical code lines anywhere else) | 0 |
| one code line (comments stripped) | 160 characters |
| suppressions (`eslint-disable`, `@ts-ignore`, `@ts-nocheck`, `@ts-expect-error`, `any` casts) | 0 |
| new TypeScript or ESLint errors | 0 |

`tools/structure_baseline.json` lists the files that still break a limit. Entries may only
shrink, and new code may not add entries. When a file grows past a limit, split it by concept.
Never "make room" by deleting comments. File and function lengths count **code lines only**:
a line that holds nothing but a comment is not counted (blank lines and code lines are), so write
as many comments as the why and the maths need.

## 2. One concept per file, one job per function

- The file name says the concept: `bladeShape.glsl`, `rainParticles.ts`, `mossLayer.glsl`.
- A function does one named step. Its name is a verb or a noun phrase for its result:
  `bladeWidth()`, `applyCarpetBend()`, `groundUnderGrassTint()`.
- When a function has sections divided by banner comments, each section becomes its own function.
- Shaders: `main()` only calls named steps in order, with each step in a `lib/` chunk. Reading
  `main()` should read like the pipeline:

  ```glsl
  void main() {
    Blade b = bladePlace(...);   // where it stands, which tuft
    bladeShape(b);               // height, width, taper
    bladeBend(b);                // lean, droop, wind
    gl_Position = bladeProject(b);
    vColour = bladeColour(b);
  }
  ```

## 3. Systems are classes behind one interface

- Every runtime feature (terrain, grass, water, sky, clouds, weather, particles, scatter
  objects, audio) is a class that implements `System` (`init(ctx)`, `update(dt, ctx)`,
  `dispose()`). It is registered in `src/app/systems.ts`.
- No 500-line factory closures. State lives in fields, and each behaviour is a method of at most
  100 lines.
- Shared behaviour is shared through a base class or a helper module, never by copy-paste.
  Examples: a streamed cell grid, an instanced-mesh pool, a range fade.
- A new effect that is similar to an existing one (a new particle type, a new weather layer, a
  new plant species) is added by a new config entry, or by a subclass that overrides one method.
  It is never a copy of the file.
- Systems talk through `ctx` and the typed event bus, never through globals.

## 4. One source of truth for every value

- Every tunable lives in exactly one typed config block in `src/config/`, with a unit and a
  one-line meaning. A shader never hard-codes a number that a config also holds.
- Every shader uniform is declared in one place (the uniform registry of its material). A
  uniform that a shader reads but its material does not set fails a test
  (`src/render/materials/shaderUniforms.test.ts`): an unset uniform is 0, and 0 has shipped a
  black terrain before.
- When the CPU needs the same maths as a shader (the CPU twin of a blade, a height lookup), one
  test compares the two on fixed samples. Twins that are not tested drift.

## 4a. Every look and cost number is one line to change

Changing a number must take minutes. It must not need a code hunt or a read of the system.

- Every number that changes what is on screen or what a frame costs (width, height, density,
  distance, fade, colour, ratio, count) is a named field in `src/config/`. It is never a literal in a
  shader or function. Shaders get it through a uniform or a generated define. Pure maths constants
  such as pi are exempt.
- Each field has a comment that says what you see when it goes up, its unit, its safe range, and
  which systems read it. Example: `bladeMaxRatio: 0.066, // widest blade as width / length. Higher =
  wider, stubbier blades. Range 0.03-0.12. All grass kinds.`
- A look feature that can be switched has one on/off value, and its off value restores the old
  picture at 0.000 %.
- Look numbers have a query override, so two values can be compared in a browser without a rebuild.
- `docs/TUNING.md` is the index: what you see on screen -> file and field. Add a row with each new
  field.
- **A number change is a small task.** Find the field in `docs/TUNING.md`, change that line, shoot only
  that task's cameras, report. Do not read the system first. If a number cannot be changed this way,
  move it to config in the same commit, then change it.
- New code has no buried numbers. Move an old buried number when you touch it; do not sweep the
  codebase for them.

## 4b. No duplicate code (enforced: `dupBlocks`)

- Any run of 6 identical code lines (comments, blank lines and braces ignored) that also
  appears elsewhere counts as a duplicate block. Move it into one function, chunk or base class.
- Shaders share through `src/shaders/lib/` chunks. The lighting and fog blocks copied into
  tree, bush, rock, forb and grass fragment shaders are the largest offenders.
- Kinds of one thing (vegetation kinds, grass kinds, sea passes) share one class and differ
  through a spec or config object. Example: `render/scatter/vegStreamSystem.ts` drives rocks,
  bushes, trees and palms, and each kind is a ~70-line `VegKindSpec`.

## 5. Comments say what and why, never who and when

- File header: purpose, inputs and outputs, invariants, and how to change it safely.
- Function header: what it returns, the units, and which config keys drive it.
- Comment the reason and the maths (name the technique or paper). Do not narrate the code.
- No history in code: no "planner 11-03", "G5c", "g3v13", dates or step ids. History lives in
  git, `TRACKER.md` and `docs/`. A comment that only explains a past bug is either rewritten as
  the invariant it protects, or deleted.

## 6. Every visual stage can be seen alone

- Each shading or shape stage has a named debug view, so one screenshot isolates one function:
  `?dbg=<name>`. The list of views is in `src/debug/debugViews.ts`, and `docs/CODEMAP.md` names
  the view for each symptom.

## 8. One naming scheme (enforced by ESLint `naming-convention`)

- camelCase for values, functions, methods and parameters. PascalCase for classes, types,
  interfaces and enums. UPPER_CASE only for module-level constants (`GRASS_V1`, `GRID_N`).
- Shader uniforms are `uName`, attributes `aName` (per-instance attributes `iName`), varyings
  `vName`. CPU twins of shader functions keep the shader's function name.
- A name carries its unit when it has one: `heightM`, `fadeMs`, `yawRad`, `slopeDeg`.
- The same concept has the same name everywhere. For example, the grass "carpet" is never
  also called "turf" or "base".

## 7. Changing behaviour

- **Refactors change no pixels.** `node tools/golden.mjs --label X --against baseline` renders the
  gate cameras in one browser session and diffs them. A refactor step passes only at 0.1%
  changed pixels or less.
- **Visual changes** are made in one function, and are shown with the golden diff and the
  crops beside the reference.
- Every new module adds its row to `docs/CODEMAP.md` (symptom, then function, config key and
  debug view) in the same commit.

## 9. Enforcement (how a rule cannot be skipped)

- `npm run check:rules` runs every deterministic check: GLSL compile, `structure_check`
  (the table in 1), `arch_check`, `catalog_ratchet` and `lint_ratchet` (tsc + ESLint errors per
  file). `npm run check` adds the unit tests.
- Old debt is frozen in shrink-only baselines (`tools/*_baseline.json`). A new file, a new rule hit
  or a grown count fails. After a cleanup, `--update` lowers the numbers; it can never raise one.
- `.githooks/pre-commit` runs `check:rules` on every commit (`git config core.hooksPath .githooks`).
- The planner accepts a step only after `~/bin/strand-guard <worktree>` passes. The guard lives
  outside the repo and runs the checks with the tool versions of the planner-approved commit, so
  editing a checker, a baseline, `eslint.config.mjs`, `tsconfig.json`, `package.json` or this file
  inside a step changes nothing. It also fails the step when:
  - a protected file differs from the approved commit (baselines may only shrink),
  - code moves into a skipped folder (`wip/`, `third_party/`) or non-test code imports a `.test` file,
  - the branch does not contain the approved commit.
- Not a cheat, still rejected in review: splitting one function into `partA()/partB()` with no
  named step, passing 30 loose arguments instead of a typed context, or moving code into a
  string. The planner reads every diff.

