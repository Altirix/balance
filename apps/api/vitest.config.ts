import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: '@balance/api',
    include: ['test/**/*.test.ts'],
    // Most tests open a fresh PGlite database and run every migration. On a busy machine that
    // takes longer than the default limits of 5 s for a test and 10 s for a hook.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
