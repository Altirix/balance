import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: '@balance/tools-docs',
    include: ['test/**/*.test.ts'],
  },
});
