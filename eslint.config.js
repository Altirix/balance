import { builtinModules } from 'node:module';
import path from 'node:path';
import process from 'node:process';
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';
import sonarjs from 'eslint-plugin-sonarjs';
import vitest from '@vitest/eslint-plugin';
import reactHooks from 'eslint-plugin-react-hooks';
import {
  BANNED_REACT_IMPORTS,
  BANNED_WEB_GLOBALS,
  BANNED_WEB_SYNTAX,
  bannedPatterns,
} from './eslint/banned-patterns.js';

// Layering rules (claude/02-architecture.md section 2).
// The allowed workspace dependency graph is also checked by tools/ci/test/layering.test.ts.
//
//   schema  imports no workspace package
//   core    imports only @balance/schema, and has no I/O, no clock, no random
//   api     imports core and schema (never web or worker)
//   worker  imports the API only through @balance/api/store
//   web     never imports @balance/api or @balance/worker
//   nothing imports another package by a relative path
//
// Rules apply to `src` folders. Test code and the e2e harness are looser (see the end of the file).

const message = (text) => ({ message: text });

/** Import pattern for every workspace package except the allowed ones. `allowedRe` is the inside of a negative lookahead. */
function workspaceExcept(allowedRe, why) {
  return { regex: allowedRe ? `^@balance/(?!${allowedRe})` : '^@balance/', ...message(why) };
}

// Node built-ins, with and without the `node:` prefix.
const NODE_BUILTINS = [
  ...new Set(
    builtinModules.filter((name) => !name.startsWith('_')).flatMap((n) => [n, `node:${n}`]),
  ),
].map((name) => ({ name, ...message('packages/core has no I/O: no Node built-in modules.') }));

// A rule that finds a relative import that leaves the package folder, such as
// `../../../apps/worker/src/index.ts` or `../../core/src/index.ts`. Package root = the first two
// path segments (`apps/api`, `packages/core`, `tests/e2e`, ...).
const LAYERING_PLUGIN = {
  rules: {
    'no-cross-package-relative': {
      meta: {
        type: 'problem',
        schema: [
          {
            type: 'object',
            properties: { allow: { type: 'array', items: { type: 'string' } } },
            additionalProperties: false,
          },
        ],
        messages: {
          cross:
            'Relative import leaves its package ({{from}} to {{to}}). Import the package by name, for example @balance/core.',
        },
      },
      create(context) {
        const root = process.cwd();
        const file = path.relative(root, context.filename).split(path.sep).join('/');
        const packageOf = (rel) => rel.split('/').slice(0, 2).join('/');
        const allow = new Set(context.options[0]?.allow ?? []);
        const check = (node, source) => {
          if (typeof source !== 'string' || !source.startsWith('.')) return;
          const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), source));
          if (packageOf(target) === packageOf(file)) return;
          if (allow.has(`${file} -> ${target}`)) return;
          context.report({
            node,
            messageId: 'cross',
            data: { from: packageOf(file), to: packageOf(target) },
          });
        };
        return {
          ImportDeclaration: (node) => check(node, node.source.value),
          ExportAllDeclaration: (node) => check(node, node.source.value),
          ExportNamedDeclaration: (node) => node.source && check(node, node.source.value),
          ImportExpression: (node) =>
            node.source.type === 'Literal' && check(node, node.source.value),
        };
      },
    },
  },
};

// Worker trust (see the apps/web block below).
const WORKER_TRUST_GLOBALS = ['SharedWorker', 'MessageChannel', 'MessagePort'].map((name) => ({
  name,
  message: 'The workers trust only the page that made them: no shared worker or port.',
}));
const WORKER_TRUST_SYNTAX = {
  selector: "NewExpression[callee.name='Worker']",
  message: 'Make a worker only in a file listed in eslint.config.js (worker trust).',
};

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      'docs/**',
      '.stryker-tmp/**',
      'reports/**',
      '.lighthouseci/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  prettier,

  // No relative import across package roots, anywhere in the workspace.
  {
    files: ['{apps,packages,tools,tests}/**/*.{ts,tsx,js,jsx,mjs,cjs}'],
    plugins: { layering: LAYERING_PLUGIN },
    rules: {
      'layering/no-cross-package-relative': [
        'error',
        {
          allow: [
            // The e2e harness runs the worker tick in process. The worker has no HTTP entry, so
            // the harness reads its source by path. This is the one allowed path. Keep it short.
            'tests/e2e/harness/server.ts -> apps/worker/src/index.ts',
            'tests/e2e/harness/server.ts -> apps/worker/src/rates/index.ts',
            // The web tests use the item data of the Costco UK receipt of core. One copy of the
            // data, read as JSON (the node:fs reader of costco-uk.ts does not load under jsdom).
            'apps/web/test/costco-support.ts -> packages/core/test/receipt/fixtures/uk-warehouse.truth.json',
            // The web's tests of every history run the histories of core's own tests.
            'apps/web/test/any-history.ts -> packages/core/test/projection/program',
            'apps/web/test/any-history.ts -> packages/core/test/projection/saved-logs',
            'apps/web/test/any-history.ts -> packages/core/test/projection/scaled-log',
            'apps/web/test/any-history.ts -> packages/core/test/support/work',
            // The stitch tests read the synthetic OCR pages of the same receipt (7 photos).
            'apps/web/test/stitch-support.ts -> packages/receipt-reader/test/fixtures/uk-warehouse-pages',
            // The receipt reader tests share the test helpers and the Costco UK receipt of core.
            'packages/receipt-reader/test/compare.test.ts -> packages/core/test/support/fc-config',
            'packages/receipt-reader/test/text-properties.test.ts -> packages/core/test/support/fc-config',
            'packages/receipt-reader/test/text-scan-draft.test.ts -> packages/core/test/projection/builders',
            'packages/receipt-reader/test/text-scan-draft.test.ts -> packages/core/test/receipt/costco-uk',
            // The PDF eval script runs the app's PDF and strip reading in Node, through one entry.
            'tests/eval/src/pdf-receipt.ts -> apps/web/src/features/scan/pdf/eval-entry',
          ],
        },
      ],
    },
  },

  // packages/schema: no workspace package.
  {
    files: ['packages/schema/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [workspaceExcept(undefined, 'packages/schema imports no workspace package.')] },
      ],
    },
  },

  // packages/core and packages/receipt-reader: no I/O, no clock, no random. Core imports only
  // @balance/schema (so never the reader); the reader imports core and schema (next block).
  // Time and ids come in as arguments. Today the code of both already does this, so the rules
  // are errors. `new Date(value)` with an argument is pure and stays allowed.
  {
    files: ['packages/{core,receipt-reader}/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: NODE_BUILTINS,
          patterns: [workspaceExcept('schema(/|$)', 'packages/core imports only @balance/schema.')],
        },
      ],
      'no-restricted-globals': [
        'error',
        ...[
          'fetch',
          'XMLHttpRequest',
          'WebSocket',
          'EventSource',
          'process',
          'Buffer',
          'require',
          'crypto',
          'performance',
          'localStorage',
          'sessionStorage',
          'indexedDB',
          'navigator',
          'document',
          'window',
          'console',
          // Other ways to reach the same globals, and timers (security review T12).
          'globalThis',
          'self',
          'global',
          'setTimeout',
          'setInterval',
          'setImmediate',
          'clearTimeout',
          'clearInterval',
          'clearImmediate',
          'queueMicrotask',
        ].map((name) => ({
          name,
          message: 'packages/core is pure: no I/O, no clock, no random. Pass values in.',
        })),
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']",
          message: 'packages/core does not read the clock. Pass the time in as an argument.',
        },
        {
          selector: "NewExpression[callee.name='Date'][arguments.length=0]",
          message: 'packages/core does not read the clock. Pass the time in as an argument.',
        },
        {
          selector: "CallExpression[callee.object.name='Math'][callee.property.name='random']",
          message: 'packages/core has no random. Pass ids and random values in.',
        },
        {
          // `import('node:fs')` skips the static import rules above.
          selector: 'ImportExpression',
          message: 'packages/core has no dynamic import. Import statically from @balance/schema.',
        },
        {
          // `Date['now']()` and `Math['random']()` skip the member rules above.
          selector: 'MemberExpression[computed=true][object.name=/^(Date|Math)$/]',
          message: 'packages/core reads no clock and no random. Do not index Date or Math.',
        },
      ],
    },
  },

  // packages/receipt-reader: core and schema only.
  {
    files: ['packages/receipt-reader/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: NODE_BUILTINS,
          patterns: [
            workspaceExcept(
              '(core|schema)(/|$)',
              'packages/receipt-reader imports only @balance/core and @balance/schema.',
            ),
          ],
        },
      ],
    },
  },

  // apps/api: core and schema only (and its own files).
  {
    files: ['apps/api/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            workspaceExcept(
              '(core|schema)(/|$)',
              'apps/api imports only @balance/core and @balance/schema. Never web or worker.',
            ),
          ],
        },
      ],
    },
  },

  // apps/worker: the API only through @balance/api/store.
  {
    files: ['apps/worker/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            workspaceExcept(
              '(core|schema)(/|$)|api/store$',
              'The worker imports the API only through @balance/api/store. Never web.',
            ),
          ],
        },
      ],
    },
  },

  // apps/web: never the API or the worker. Banned React hooks (eslint/banned-patterns.js).
  // The notification part of the service worker runs in the browser's worker scope, unbundled.
  {
    files: ['apps/web/public/push-sw.js'],
    languageOptions: { globals: { self: 'readonly', URLSearchParams: 'readonly' } },
  },

  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: BANNED_REACT_IMPORTS,
          patterns: [
            workspaceExcept(
              '(core|receipt-reader|schema)(/|$)',
              'apps/web never imports @balance/api or @balance/worker.',
            ),
          ],
        },
      ],
    },
  },

  // apps/web workers trust only the page that made them (claude/reviews/codeql-17-dec.md). That
  // holds only while no other context can post to them: no shared workers, no message ports or
  // channels, and a dedicated worker made in a known file only. The banned web patterns
  // (eslint/banned-patterns.js) share these two rules: no network outside src/api, no DOM query.
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-globals': ['error', ...WORKER_TRUST_GLOBALS, ...BANNED_WEB_GLOBALS],
      'no-restricted-syntax': ['error', WORKER_TRUST_SYNTAX, ...BANNED_WEB_SYNTAX],
    },
  },
  {
    files: ['apps/web/src/api/**/*.{ts,tsx}'],
    rules: { 'no-restricted-globals': ['error', ...WORKER_TRUST_GLOBALS] },
  },
  {
    files: [
      'apps/web/src/features/import/runner.ts',
      'apps/web/src/features/scan/ocr/paddle-engine.ts',
      'apps/web/src/features/scan/pdf/lib.ts',
    ],
    rules: { 'no-restricted-syntax': ['error', ...BANNED_WEB_SYNTAX] },
  },

  // Code quality signals (docs/guide/developer-guide.md, section 10). Hits that existed when a rule came
  // in are listed in eslint-suppressions.json: new code must pass. Fixing an old hit shrinks the
  // list (`pnpm lint:prune`). Never add to the list by hand.
  {
    files: ['{apps,packages,tools}/*/src/**/*.{ts,tsx}'],
    plugins: { sonarjs },
    rules: {
      // 20, not Sonar's 15: below 20, splits mostly fragmented readable code (developer guide 10.2).
      'sonarjs/cognitive-complexity': ['error', 20],
      'max-lines-per-function': ['error', { max: 120, skipBlankLines: true, skipComments: true }],
      'max-depth': ['error', 4],
      eqeqeq: ['error', 'always', { null: 'ignore' }],
    },
  },

  // Promise and union mistakes the type checker alone does not catch. Type-aware, so `src` only.
  {
    files: ['{apps,packages,tools}/*/src/**/*.{ts,tsx}'],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/await-thenable': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': [
        'error',
        { considerDefaultExhaustiveForUnions: true },
      ],
    },
  },

  // React hooks: called only from components and hooks, with complete effect dependencies.
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
    },
  },

  // Banned patterns: React state hooks, nested components, index keys, leaked 0s, prop drilling,
  // default exports, `any` and `as`, unhandled promises. Each is an error; see the file.
  ...bannedPatterns,

  // Tests that cannot fail: no assertion, an assertion behind a branch, a focused or skipped test.
  {
    files: ['{apps,packages,tools,tests}/*/test/**/*.{ts,tsx}'],
    plugins: { vitest },
    rules: {
      'vitest/expect-expect': [
        'error',
        {
          assertFunctionNames: [
            'expect',
            'expect*',
            'assert*',
            'fc.assert',
            '*.expect*',
            'importAndCheck',
            '*.ended',
          ],
        },
      ],
      'vitest/valid-expect': ['error', { maxArgs: 2 }],
      'vitest/no-conditional-expect': 'error',
      'vitest/no-identical-title': 'error',
      'vitest/no-focused-tests': 'error',
      'vitest/no-disabled-tests': 'error',
      'vitest/valid-title': ['error', { allowArguments: true }],
    },
  },
);
