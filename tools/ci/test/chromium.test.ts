import { describe, expect, it } from 'vitest';
import { chromium } from 'playwright';
import { chromiumExecutable } from '../src/chromium.js';

const config = { fallbackExecutables: ['/missing/chrome', '/box/chromium'] };
const own = chromium.executablePath();

describe('chromiumExecutable', () => {
  it('uses Playwright’s own build when it is installed', () => {
    expect(
      chromiumExecutable({}, (p) => p === own || p === '/box/chromium', config),
    ).toBeUndefined();
  });

  it('falls back to the first installed Chromium of the config', () => {
    expect(chromiumExecutable({}, (p) => p === '/box/chromium', config)).toBe('/box/chromium');
  });

  it('gives nothing when no Chromium is found, so Playwright reports its own error', () => {
    expect(chromiumExecutable({}, () => false, config)).toBeUndefined();
  });

  it('takes BALANCE_CHROMIUM first, and fails when it is wrong', () => {
    const env = { BALANCE_CHROMIUM: '/my/chrome' };
    expect(chromiumExecutable(env, (p) => p === '/my/chrome' || p === own, config)).toBe(
      '/my/chrome',
    );
    expect(() => chromiumExecutable(env, () => false, config)).toThrow(/BALANCE_CHROMIUM/);
  });
});
