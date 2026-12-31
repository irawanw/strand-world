/* ESLint flat config for STRAND (eslint 10).
 * TS sources under src/ get the strict recommended set; tools/*.mjs are
 * Node scripts with Node globals. prettier config last disables stylistic
 * rules so prettier owns formatting. */
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';

export default tseslint.config(
  {
    // vendor/ is pinned third-party source we READ and PORT from, never build;
    // src/third_party/ is vendored source we RUN (ultra-water, MIT), and it keeps
    // its own style plus its `@ts-nocheck`, so neither is linted.
    ignores: [
      // every build output folder (dist, dist-sipage, dist-r2 ...)
      'dist*/**',
      'node_modules/**',
      'shots/**',
      'assets/**',
      'vendor/**',
      'src/third_party/**',
      // gitignored throwaway probes (AGENTS.md "no litter"): they import built
      // dist and drive puppeteer, and are deleted or rewritten every task.
      'tools/wip/**',
      'scratch/**',
      // the reference clones (git-excluded, read-only): each carries its own
      // eslint config whose plugins are not installed here, and linting them is
      // not this repo's business.
      '.ref/**'
    ]
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }
      ]
    }
  },
  {
    // docs/CODE_RULES.md section 8: one naming scheme everywhere. camelCase for
    // values, functions and parameters; PascalCase for types, classes and enums;
    // UPPER_CASE (or PascalCase) only for module constants. Object/uniform keys are
    // free (uniforms are `uName`, config keys mirror their units).
    files: ['src/**/*.ts'],
    rules: {
      '@typescript-eslint/naming-convention': [
        'error',
        { selector: 'default', format: ['camelCase'], leadingUnderscore: 'allow' },
        { selector: 'variable', format: ['camelCase', 'UPPER_CASE', 'PascalCase'], leadingUnderscore: 'allow' },
        { selector: 'function', format: ['camelCase', 'PascalCase'] },
        { selector: 'typeLike', format: ['PascalCase'] },
        { selector: 'enumMember', format: ['PascalCase', 'UPPER_CASE'] },
        { selector: ['objectLiteralProperty', 'typeProperty', 'classProperty', 'objectLiteralMethod'], format: null },
        { selector: 'import', format: null }
      ]
    }
  },
  {
    files: ['tools/**/*.mjs', 'bench/**/*.mjs'],
    languageOptions: {
      globals: {
        process: 'readonly',
        console: 'readonly',
        fetch: 'readonly',
        Buffer: 'readonly',
        URL: 'readonly',
        performance: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly'
      }
    }
  },
  {
    // Profiling/measurement harnesses whose page.evaluate / evaluateOnNewDocument callbacks
    // run inside CHROME, so window, requestAnimationFrame, WebGL2RenderingContext and
    // document are real there even though the file itself is Node: the planner's
    // pl_profile_remote.mjs, the groundTables std140 layout probe, and the P2g
    // flicker probe (its runArm arm loop runs entirely in the page).
    files: ['tools/pl_profile*.mjs', 'tools/gpu_std140_probe.mjs', 'bench/remote/p2g_flicker.mjs', 'bench/remote/treelab_live.mjs', 'bench/remote/scaleProbe.mjs', 'bench/remote/oakcost.mjs', 'bench/remote/poccost.mjs', 'bench/remote/packbake.mjs', 'bench/remote/packshot.mjs', 'bench/remote/packbakeshot.mjs'],
    languageOptions: {
      globals: {
        window: 'readonly',
        document: 'readonly',
        requestAnimationFrame: 'readonly',
        WebGL2RenderingContext: 'readonly'
      }
    }
  },
  {
    // The WebGPU adapter probe (WG0) runs its whole body inside the page, so the
    // WebGPU/web globals are real there; the file head is Node (ssh-driven).
    files: ['bench/remote/wg_probe.mjs'],
    languageOptions: {
      globals: {
        window: 'readonly',
        document: 'readonly',
        navigator: 'readonly',
        GPUBufferUsage: 'readonly',
        GPUMapMode: 'readonly'
      }
    }
  },
  prettier
);
