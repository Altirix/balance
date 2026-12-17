import { defineConfig } from '@playwright/test';
import { chromiumLaunchOptions } from '@balance/tools-ci/chromium';
import type { HarnessOptions } from './support/fixtures.ts';

/**
 * End-to-end suite. The harness (harness/global-setup.ts) builds the web app and starts the
 * real API on PGlite plus a static server on random ports. Tests make their own browser
 * contexts (support/devices.ts), so no `baseURL` is set here.
 */

/**
 * Specs that set or read the fake scan runtime of the harness. That fake is one state a harness
 * process, so each worker of this project starts its own harness (`ownHarness`,
 * support/fixtures.ts) and the specs run in parallel with no effect on each other.
 */
const SCAN_SPECS = /\/(27|28|29|32|33|34|35|36|37|38)-[^/]+\.spec\.ts$/;

/** Spec 49, the app against the design boards: its parts run in a CI job of their own. */
const DESIGN_SPEC = /\/49-design-match\.spec\.ts$/;

export default defineConfig<object, HarnessOptions>({
  testDir: 'specs',
  testMatch: '*.spec.ts',
  projects: [
    { name: 'main', testIgnore: [SCAN_SPECS, DESIGN_SPEC] },
    { name: 'design', testMatch: DESIGN_SPEC },
    { name: 'scan', testMatch: SCAN_SPECS, use: { ownHarness: true } },
  ],
  globalSetup: './harness/global-setup.ts',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  // 3 in CI too: a public repository's GitHub runner has 4 cores.
  workers: 3,
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  outputDir: 'test-results',
  use: {
    trace: 'off',
    // Text at fractional widths, as the design boards are drawn (pnpm design:boards): with font
    // hinting each glyph rounds to whole pixels and the app's text runs wider than its board's.
    launchOptions: { ...chromiumLaunchOptions(), args: ['--font-render-hinting=none'] },
  },
});
