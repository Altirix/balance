import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: '@balance/core',
    include: ['test/**/*.test.ts'],
  },
});
