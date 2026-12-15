import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: '@balance/receipt-reader',
    include: ['test/**/*.test.ts'],
    // The merge simulation and the property tests run for seconds.
    testTimeout: 30_000,
  },
});
