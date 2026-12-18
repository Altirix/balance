import { defineConfig } from 'vitest/config';
import { TimedSequencer } from './tools/ci/src/unit-shards.ts';

export default defineConfig({
  test: {
    projects: [
      'packages/*/vitest.config.ts',
      'apps/*/vitest.config.ts',
      'tools/*/vitest.config.ts',
      'tests/eval/vitest.config.ts',
    ],
    // `flaky-reporter` lists tests that passed only on a retry (CI runs with `--retry 2`).
    reporters: ['default', './tools/ci/src/flaky-reporter.ts'],
    // CI runs the files in parts of about the same length (`--shard`), by the times in
    // tools/ci/unit-timings.json (`pnpm test:timings`).
    sequence: { sequencer: TimedSequencer },
    // `pnpm test:coverage`. The thresholds are a floor just under the coverage of December 2026:
    // a change may not lower it. Raise them when coverage goes up (docs/guide/developer-guide.md, 10.1).
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.{ts,tsx}', 'apps/*/src/**/*.{ts,tsx}'],
      reporter: ['text-summary', 'json-summary', 'json', 'lcov'],
      reportOnFailure: true,
      thresholds: { statements: 90, branches: 83, functions: 91, lines: 92 },
    },
  },
});
