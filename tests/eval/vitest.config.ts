import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: '@balance/eval',
    include: ['test/**/*.test.ts'],
  },
});
