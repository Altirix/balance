import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: '@balance/worker',
    include: ['test/**/*.test.ts'],
  },
});
