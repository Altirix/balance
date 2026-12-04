import { defineConfig } from '@playwright/test';

/**
 * End-to-end suite. The harness (harness/global-setup.ts) builds the web app and starts the
 * real API on PGlite plus a static server on random ports. Tests make their own browser
 * contexts (support/devices.ts), so no `baseURL` is set here.
 */
export default defineConfig({
  testDir: 'specs',
  testMatch: '*.spec.ts',
  globalSetup: './harness/global-setup.ts',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  workers: process.env.CI ? 2 : 3,
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  outputDir: 'test-results',
  use: { trace: 'off' },
});
