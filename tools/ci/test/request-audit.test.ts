import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { beforeAll, describe, expect, it } from 'vitest';
import { chromiumLaunchOptions } from '../src/chromium.js';
import { runtimeAudit } from '../src/request-audit.js';
import { startStaticServer } from '../src/static-server.js';
import type { StaticServer } from '../src/static-server.js';

const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures');

async function audit(name: string, allowedOrigins: string[] = []) {
  const server: StaticServer = await startStaticServer(resolve(fixtures, name));
  try {
    return await runtimeAudit({ baseUrl: server.url, paths: ['/'], allowedOrigins, settleMs: 100 });
  } finally {
    await server.close();
  }
}

describe('runtime audit', () => {
  // The first Chromium start reads the browser from a cold disk: under a loaded CI runner that
  // alone can pass the 15 s a test gets. Start it once before the tests, with its own time.
  beforeAll(async () => {
    const browser = await chromium.launch(chromiumLaunchOptions());
    await browser.close();
  }, 60_000);

  it('passes a page with only same-origin assets', async () => {
    expect(await audit('clean')).toEqual([]);
  }, 15_000);

  it('fails on a third-party script tag and names the URL', async () => {
    const v = await audit('script');
    expect(v).toEqual([
      { page: '/', url: 'https://example.com/tracker.js', resourceType: 'script' },
    ]);
  }, 15_000);

  it('fails on a fetch to another origin', async () => {
    const v = await audit('fetch');
    expect(v.map((x) => x.url)).toEqual(['https://example.com/collect']);
    expect(v[0]?.resourceType).toBe('fetch');
  }, 15_000);

  it('fails on a third-party font in CSS', async () => {
    const v = await audit('font');
    expect(v.map((x) => x.url)).toEqual(['https://example.com/font.woff2']);
  }, 15_000);

  it('allows an origin that is on the allowlist', async () => {
    expect(await audit('script', ['https://example.com'])).toEqual([]);
  }, 15_000);
});
