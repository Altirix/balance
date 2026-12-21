// Module graph rules (docs/guide/developer-guide.md, section 10.3). Run: pnpm depcruise
//
// ESLint checks import specifiers as written (eslint.config.js). This checks the resolved graph:
// what each file really loads, after re-exports and package entry points.
//
// TypeScript 7.0 has no API that dependency-cruiser can use, so it parses with swc.

/** Files of one workspace package, by its folder. */
const pkg = (folder) => `^${folder}/src/`;

export default {
  forbidden: [
    {
      name: 'no-runtime-cycle',
      comment:
        'Two modules that load each other at run time: the load order decides which one sees ' +
        'the other half-built. Type-only imports do not count, they vanish at build.',
      severity: 'error',
      from: {},
      to: { circular: true, viaOnly: { dependencyTypesNot: ['type-only'] } },
    },
    {
      name: 'schema-imports-no-workspace-package',
      severity: 'error',
      from: { path: pkg('packages/schema') },
      to: { path: '^(apps|packages|tools)/', pathNot: pkg('packages/schema') },
    },
    {
      name: 'core-imports-only-schema',
      severity: 'error',
      from: { path: pkg('packages/core') },
      to: {
        path: '^(apps|packages|tools)/',
        pathNot: `${pkg('packages/core')}|${pkg('packages/schema')}`,
      },
    },
    {
      name: 'core-never-imports-receipt-reader',
      comment:
        'The ledger never reads pixels or OCR text: the receipt reader builds on core, not the ' +
        'other way round. (core-imports-only-schema covers it too; this names the boundary.)',
      severity: 'error',
      from: { path: pkg('packages/core') },
      to: { path: pkg('packages/receipt-reader') },
    },
    {
      name: 'receipt-reader-imports-only-core-and-schema',
      severity: 'error',
      from: { path: pkg('packages/receipt-reader') },
      to: {
        path: '^(apps|packages|tools)/',
        pathNot: `${pkg('packages/receipt-reader')}|${pkg('packages/core')}|${pkg('packages/schema')}`,
      },
    },
    {
      name: 'api-imports-only-core-and-schema',
      severity: 'error',
      from: { path: pkg('apps/api') },
      to: { path: '^(apps|tools)/', pathNot: pkg('apps/api') },
    },
    {
      name: 'worker-uses-the-api-store-only',
      severity: 'error',
      from: { path: pkg('apps/worker') },
      to: { path: pkg('apps/api'), pathNot: '^apps/api/src/store\\.ts$' },
    },
    {
      name: 'web-imports-no-server-code',
      severity: 'error',
      from: { path: pkg('apps/web') },
      to: { path: '^(apps/api|apps/worker|tools)/' },
    },
    // Rule 4 of 0.6 (CONTRIBUTING.md): screens only display things. Screens and shared components
    // read and write through a hook or function of the owning features/<domain>/, never the data
    // layer itself. Type-only imports are allowed: they vanish at build. Hits from before the rule
    // are listed in tools/ci/depcruise-known-violations.json (--ignore-known): that list may only
    // shrink (pnpm rules:check). Never add to it by hand.
    {
      name: 'screens-no-data-layer',
      comment:
        'A screen or shared component loads the data layer (api/, db/, sync/, dexie, or a group/ ' +
        'data module) at run time. Move the access into a hook or function in the owning ' +
        'features/<domain>/ and import that instead. `import type` stays allowed.',
      severity: 'error',
      from: { path: '^apps/web/src/(screens|components)/' },
      to: {
        path:
          '^apps/web/src/(api|db|sync)/' +
          '|^apps/web/src/group/(local|queue|security|join|deleted|token|link|share|envelope|name-check)\\.tsx?$' +
          '|(^|/)node_modules/dexie/',
        dependencyTypesNot: ['type-only'],
      },
    },
    {
      name: 'components-no-features',
      comment:
        'Shared components take plain values and callbacks: a component that loads a feature ' +
        'module at run time pins its paths. Pass the value or a callback in from the screen, or ' +
        'move a shared display helper into components/. `import type` stays allowed.',
      severity: 'error',
      from: { path: '^apps/web/src/components/' },
      to: { path: '^apps/web/src/features/', dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'features-never-import-screens',
      comment:
        'Features sit under screens: a screen imports a feature, never the other way round. Move ' +
        'what both need into the feature (or components/).',
      severity: 'error',
      from: { path: '^apps/web/src/features/' },
      to: { path: '^apps/web/src/screens/' },
    },
    {
      name: 'app-source-no-dev-dependency',
      comment:
        'App source that loads a devDependency ships it, usually in the start chunk (dexie did ' +
        'in PR 197: +27 kB brotli). Move it to dependencies on purpose, or keep it in tests.',
      severity: 'error',
      from: { path: '^(apps|packages)/[^/]+/src/' },
      to: { dependencyTypes: ['npm-dev'], dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'zod-mini-only',
      comment:
        "Classic 'zod' is not tree-shaken: one import put all of it in the start chunk " +
        "(+10.7 kB brotli). Import from 'zod/mini' like the rest of the code.",
      severity: 'error',
      from: { path: '^(apps|packages)/[^/]+/src/' },
      to: { path: '/node_modules/zod/(index|v4/classic/)' },
    },
    {
      name: 'workspace-import-resolves',
      comment:
        'A @balance/ import that does not resolve: the package is not a dependency of the ' +
        'importer, or the path is not one of its exports.',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true, path: '^@balance/' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(^|/)(test|dist|coverage)/' },
    parser: 'swc',
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.base.json' },
    combinedDependencies: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.json'],
    },
    reporterOptions: { text: { highlightFocused: true } },
  },
};
