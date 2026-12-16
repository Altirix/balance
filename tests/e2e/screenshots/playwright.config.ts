import { defineConfig } from '@playwright/test';
import { chromiumLaunchOptions } from '@balance/tools-ci/chromium';

/**
 * Screenshots for the README. Not part of the test suite: `playwright.config.ts` in the parent
 * folder only reads `specs/`, and this config only reads this folder. It reuses the same
 * harness: global setup builds the web app and starts the API (PGlite) and the static server.
 * Run it with `pnpm screenshots` from the repository root.
 */
export default defineConfig({
  testDir: '.',
  testMatch: '*.shot.ts',
  globalSetup: '../harness/global-setup.ts',
  timeout: 240_000,
  expect: { timeout: 15_000 },
  workers: 1,
  retries: 0,
  reporter: [['list']],
  outputDir: '../test-results/screenshots',
  use: { trace: 'off', launchOptions: chromiumLaunchOptions() },
});
