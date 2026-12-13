import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: '@balance/core',
    include: ['test/**/*.test.ts'],
    // A few property and limit tests run for seconds. Mutation testing (stryker.config.mjs) runs
    // them instrumented and several at once, which is slower again.
    testTimeout: 30_000,
  },
});
