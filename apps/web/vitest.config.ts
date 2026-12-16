import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: '@balance/web',
    environment: 'jsdom',
    setupFiles: ['./test/setup.ts'],
    include: ['test/**/*.test.{ts,tsx}'],
    // Screen tests chain several waits (see `asyncUtilTimeout` in test/setup.ts). On a busy machine
    // the default 5 seconds for a whole test is too short; a passing test still ends at once.
    testTimeout: 20_000,
  },
});
