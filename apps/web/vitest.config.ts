import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: '@balance/web',
    environment: 'jsdom',
    setupFiles: ['./test/setup.ts'],
    include: ['test/**/*.test.{ts,tsx}'],
  },
});
