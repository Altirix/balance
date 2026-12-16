// Mutation testing of the money logic in packages/core (docs/guide/developer-guide.md, section 10.4).
// Slow: the release workflow runs it in shards, one STRYKER_SHARD a job. Locally:
//   STRYKER_SHARD=split-balance pnpm mutation
// A pull request mutates only the lines it changes: STRYKER_MUTATE holds `file:from-to` ranges,
// one a line, from tools/ci/src/changed-mutants.ts. Its reports are named `changed`.
// Error message texts are not mutated: no test reads them word for word, on purpose.

import { readFileSync } from 'node:fs';
import process from 'node:process';
import { URL } from 'node:url';

/**
 * Shard name to the modules of packages/core that it mutates (stryker.shards.json): a folder of
 * `packages/core/src` or a single file there, named without `.ts`.
 */
const SHARDS = Object.fromEntries(
  Object.entries(
    JSON.parse(readFileSync(new URL('./stryker.shards.json', import.meta.url), 'utf8')),
  ).filter(([name]) => !name.startsWith('_')),
);

/** Changed line ranges of a pull request, or null for a whole shard. */
const changed = (process.env.STRYKER_MUTATE ?? '').split('\n').filter((l) => l.trim() !== '');
const shard = changed.length > 0 ? 'changed' : (process.env.STRYKER_SHARD ?? 'split-balance');
/** Test runners at once. Unset or empty: Stryker's default, one per CPU core less one. */
const concurrency = Number(process.env.STRYKER_CONCURRENCY) || undefined;
const modules = SHARDS[shard];
if (changed.length === 0 && modules === undefined) {
  throw new Error(`STRYKER_SHARD ${shard} is not one of: ${Object.keys(SHARDS).join(', ')}`);
}

/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  packageManager: 'pnpm',
  plugins: ['@stryker-mutator/vitest-runner'],
  testRunner: 'vitest',
  vitest: { configFile: 'packages/core/vitest.config.ts', dir: 'packages/core' },
  mutate:
    changed.length > 0
      ? changed
      : [
          ...modules.flatMap((name) => [
            `packages/core/src/${name}.ts`,
            `packages/core/src/${name}/**/*.ts`,
          ]),
          '!**/index.ts',
          '!**/types.ts',
        ],
  mutator: { excludedMutations: ['StringLiteral'] },
  ignoreStatic: true,
  coverageAnalysis: 'perTest',
  // A pull request run is small and starts clean each time.
  incremental: changed.length === 0,
  incrementalFile: `reports/stryker-incremental-${shard}.json`,
  reporters: ['clear-text', 'progress', 'html', 'json'],
  htmlReporter: { fileName: `reports/mutation/${shard}.html` },
  jsonReporter: { fileName: `reports/mutation/${shard}.json` },
  thresholds: { high: 90, low: 80, break: 75 },
  timeoutMS: 10000,
  ...(concurrency === undefined ? {} : { concurrency }),
  tempDirName: '.stryker-tmp',
};
