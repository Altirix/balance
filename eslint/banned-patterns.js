// Banned patterns (developer guide 10.2, "Banned patterns"). Each one is an error. A real exception
// takes an inline disable with a reason after `--`, on the line itself:
//
//   // eslint-disable-next-line @eslint-react/no-array-index-key -- static list, never reordered
//
// A disable without a reason, a disable of every rule, and a disable that no longer hides
// anything are errors too. Hits that existed when a rule came in are listed in
// eslint-suppressions.json; fixing one shrinks the list (`pnpm lint:prune`).

import comments from '@eslint-community/eslint-plugin-eslint-comments';
import eslintReact from '@eslint-react/eslint-plugin';
import { reactRiskPlugin } from './react-risk-plugin.js';

const STATE_HOOK_WHY =
  'Keep state in a store (src/state/create-store.ts) or derive the value while rendering. Effects only sync with the outside world, inside a shared hook.';

/** React hooks that are banned outside an exception (no-restricted-imports `paths`). */
export const BANNED_REACT_IMPORTS = [
  {
    name: 'react',
    importNames: ['useEffect', 'useLayoutEffect', 'useState', 'useMemo', 'useCallback'],
    message: STATE_HOOK_WHY,
  },
  { name: 'axios', message: 'Talk to the server only through src/api.' },
];

/** Syntax banned in the web app (no-restricted-syntax entries). */
export const BANNED_WEB_SYNTAX = [
  {
    // React.useState(...) skips the import rule.
    selector:
      'MemberExpression[property.name=/^(useEffect|useLayoutEffect|useState|useMemo|useCallback)$/]',
    message: STATE_HOOK_WHY,
  },
  {
    selector:
      'CallExpression[callee.property.name=/^(querySelector|querySelectorAll|getElementById|getElementsByClassName|getElementsByTagName|getElementsByTagNameNS|getElementsByName|elementFromPoint|elementsFromPoint)$/]',
    message: 'No direct DOM queries. Hold the element in a ref, or keep the value in state.',
  },
];

/** Globals banned in the web app outside src/api (no-restricted-globals entries). */
export const BANNED_WEB_GLOBALS = ['fetch', 'XMLHttpRequest'].map((name) => ({
  name,
  message: 'Talk to the server only through src/api, never from a component or screen.',
}));

const NETWORK_PROPERTIES = ['window', 'globalThis', 'self'].flatMap((object) =>
  ['fetch', 'XMLHttpRequest'].map((property) => ({
    object,
    property,
    message: 'Talk to the server only through src/api, never from a component or screen.',
  })),
);

const TYPED_SRC = '{apps,packages,tools}/*/src/**/*.{ts,tsx}';
const WEB_SRC = 'apps/web/src/**/*.{ts,tsx}';

// Config files and test harness entries that their tool loads by default export.
const DEFAULT_EXPORT_FILES = ['**/*.config.{ts,js,mjs,cjs}', '.dependency-cruiser.mjs'];

export const bannedPatterns = [
  // The escape hatch: a disable names its rules and gives a reason.
  {
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
      reportUnusedInlineConfigs: 'error',
    },
    plugins: { '@eslint-community/eslint-comments': comments },
    rules: {
      '@eslint-community/eslint-comments/require-description': 'error',
      '@eslint-community/eslint-comments/no-unlimited-disable': 'error',
      '@eslint-community/eslint-comments/no-aggregating-enable': 'error',
      '@eslint-community/eslint-comments/no-duplicate-disable': 'error',
      '@eslint-community/eslint-comments/no-unused-enable': 'error',
    },
  },

  // No default export: one name per thing, everywhere.
  {
    files: ['**/*.{ts,tsx,js,jsx,mjs,cjs}'],
    ignores: DEFAULT_EXPORT_FILES,
    rules: {
      'no-restricted-exports': [
        'error',
        {
          restrictDefaultExports: {
            direct: true,
            named: true,
            defaultFrom: true,
            namedFrom: true,
            namespaceFrom: true,
          },
        },
      ],
    },
  },

  // No `any`, and no `as` (only `as const`): check unknown data with a schema (zod) instead.
  {
    files: [TYPED_SRC],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
      '@typescript-eslint/no-unsafe-argument': 'error',
      '@typescript-eslint/no-unsafe-assignment': 'error',
      '@typescript-eslint/no-unsafe-call': 'error',
      '@typescript-eslint/no-unsafe-member-access': 'error',
      '@typescript-eslint/no-unsafe-return': 'error',
      // Every promise is awaited, returned or given a .catch. `void promise` does not count.
      '@typescript-eslint/no-floating-promises': ['error', { ignoreVoid: false }],
    },
  },

  // React patterns in the web app.
  {
    files: [WEB_SRC],
    plugins: { '@eslint-react': eslintReact, 'react-risk': reactRiskPlugin },
    rules: {
      '@eslint-react/no-nested-component-definitions': 'error',
      '@eslint-react/no-nested-lazy-component-declarations': 'error',
      '@eslint-react/no-array-index-key': 'error',
      // `{count && <Row />}` paints "0" when count is 0.
      '@eslint-react/no-leaked-conditional-rendering': 'error',
      'no-restricted-properties': ['error', ...NETWORK_PROPERTIES],
      'react-risk/no-boolean-state-flags': 'error',
      'react-risk/no-prop-drilling': 'error',
    },
  },
];
