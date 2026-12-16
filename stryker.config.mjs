// Mutation testing of the money logic in packages/core (docs/developer-guide.md, section 10.4).
// Slow: the release workflow runs it in shards, one STRYKER_SHARD a job. Locally:
//   STRYKER_SHARD=split-balance pnpm mutation
// Error message texts are not mutated: no test reads them word for word, on purpose.

import process from 'node:process';

/** Shard name to the source folders of packages/core that it mutates. */
export const SHARDS = {
  'split-balance': ['split', 'balance', 'simplify', 'money', 'refund'],
  'fx-payment-budget': ['fx', 'payment', 'budget', 'preset', 'roster', 'summary'],
  'recurrence-suggest': ['recurrence', 'suggest'],
  projection: ['projection'],
};

const shard = process.env.STRYKER_SHARD ?? 'split-balance';
/** Test runners at once. Unset or empty: Stryker's default, one per CPU core less one. */
const concurrency = Number(process.env.STRYKER_CONCURRENCY) || undefined;
const folders = SHARDS[shard];
if (folders === undefined) {
  throw new Error(`STRYKER_SHARD ${shard} is not one of: ${Object.keys(SHARDS).join(', ')}`);
}

/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  packageManager: 'pnpm',
  plugins: ['@stryker-mutator/vitest-runner'],
  testRunner: 'vitest',
  vitest: { configFile: 'packages/core/vitest.config.ts', dir: 'packages/core' },
  mutate: [
    // A brace list needs two names or more: `{projection}` would match that text, not the folder.
    `packages/core/src/${folders.length > 1 ? `{${folders.join(',')}}` : folders[0]}/**/*.ts`,
    '!**/index.ts',
    '!**/types.ts',
  ],
  mutator: { excludedMutations: ['StringLiteral'] },
  ignoreStatic: true,
  coverageAnalysis: 'perTest',
  incremental: true,
  incrementalFile: `reports/stryker-incremental-${shard}.json`,
  reporters: ['clear-text', 'progress', 'html', 'json'],
  htmlReporter: { fileName: `reports/mutation/${shard}.html` },
  jsonReporter: { fileName: `reports/mutation/${shard}.json` },
  thresholds: { high: 90, low: 80, break: 75 },
  timeoutMS: 10000,
  ...(concurrency === undefined ? {} : { concurrency }),
  tempDirName: '.stryker-tmp',
};
