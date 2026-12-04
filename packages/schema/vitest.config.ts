import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: '@balance/schema',
    include: ['test/**/*.test.ts'],
  },
});
