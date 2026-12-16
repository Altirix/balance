import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: '@balance/api',
    include: ['test/**/*.test.ts'],
  },
});
