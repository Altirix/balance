import { existsSync } from 'node:fs';
import { chromium, type LaunchOptions } from 'playwright';
import { toolConfig } from './config.js';

/**
 * Launch options that find a Chromium to run. Playwright expects the build that matches its own
 * version. Where that build is missing and cannot be downloaded (a cloud box that ships another
 * Playwright's browser), this points it at an installed Chromium instead, so tests run with no
 * manual step. Order: BALANCE_CHROMIUM, Playwright's own build, the first fallback found in
 * tools/ci/chromium.config.json. Every browser launch in the repo goes through this.
 */

interface ChromiumConfig {
  fallbackExecutables: string[];
}

export function chromiumExecutable(
  env: NodeJS.ProcessEnv = process.env,
  exists: (path: string) => boolean = existsSync,
  config = toolConfig<ChromiumConfig>('chromium.config.json'),
): string | undefined {
  const pinned = env.BALANCE_CHROMIUM;
  if (pinned !== undefined && pinned !== '') {
    if (!exists(pinned)) throw new Error(`BALANCE_CHROMIUM does not exist: ${pinned}`);
    return pinned;
  }
  if (exists(chromium.executablePath())) return undefined;
  return config.fallbackExecutables.find((path) => exists(path));
}

/** `launchOptions` for Playwright: empty when Playwright's own Chromium is installed. */
export function chromiumLaunchOptions(): LaunchOptions {
  const executablePath = chromiumExecutable();
  return executablePath === undefined ? {} : { executablePath };
}
