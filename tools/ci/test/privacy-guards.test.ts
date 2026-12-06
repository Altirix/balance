import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PACKAGE_ROOT, REPO_ROOT, loadConfig } from '../src/config.js';
import {
  deniedDependencies,
  deniedLockfilePackages,
  lockfilePackageNames,
  scanBuiltOutput,
  disallowedCspSources,
  fieldWords,
  fileMatches,
  matchesDeniedName,
  paymentHostsIn,
  scanManifests,
  scanOrigins,
  scanRepositoryOrigins,
  workspaceManifests,
  type AllowedPrefix,
  type PrivacyConfig,
} from '../src/privacy-guards.js';
import { staticScan } from '../src/static-scan.js';

async function privacyConfig(): Promise<PrivacyConfig> {
  const raw = await readFile(resolve(PACKAGE_ROOT, 'privacy-guards.config.json'), 'utf8');
  return JSON.parse(raw) as PrivacyConfig;
}

describe('privacy guard: no analytics, ads, tracking, or error reporting dependency (F12)', () => {
  it('finds no denied package in any workspace package.json', async () => {
    const config = await privacyConfig();
    expect(await scanManifests(REPO_ROOT, config.denyDependencies)).toEqual([]);
  });

  it('finds no denied package anywhere in pnpm-lock.yaml, direct or not', async () => {
    const config = await privacyConfig();
    const lock = await readFile(resolve(REPO_ROOT, 'pnpm-lock.yaml'), 'utf8');
    expect(lockfilePackageNames(lock).length).toBeGreaterThan(300);
    expect(lockfilePackageNames(lock)).toContain('tesseract.js');
    expect(deniedLockfilePackages(lock, config.denyDependencies)).toEqual([]);
  });

  it('reads package names from the packages, snapshots, and importers of a lockfile', async () => {
    const { denyDependencies: deny } = await privacyConfig();
    const lock = [
      'lockfileVersion: 9.0',
      'importers:',
      '  .:',
      '    dependencies:',
      "      '@sentry/react':",
      '        specifier: ^8',
      '        version: 8.0.0',
      '      harmless:',
      '        specifier: npm:posthog-js@1',
      '        version: posthog-js@1.0.0',
      'packages:',
      "  '@sentry/core@8.0.0':",
      '    resolution: {integrity: x}',
      '  mixpanel-browser@2.0.0:',
      '    resolution: {integrity: x}',
      '  react@19.0.0:',
      '    resolution: {integrity: x}',
      'snapshots:',
      "  '@datadog/browser-rum@5.0.0(foo@1.0.0)':",
      '    dependencies: {}',
    ].join('\n');
    expect(lockfilePackageNames(lock)).toEqual([
      '@datadog/browser-rum',
      '@sentry/core',
      '@sentry/react',
      'harmless',
      'mixpanel-browser',
      'react',
    ]);
    expect(deniedLockfilePackages(lock, deny).map((f) => f.name)).toEqual([
      '@datadog/browser-rum',
      '@sentry/core',
      '@sentry/react',
      'mixpanel-browser',
    ]);
  });

  it('reads every workspace manifest, so a new package is covered', async () => {
    const files = (await workspaceManifests(REPO_ROOT)).map((f) => f.slice(REPO_ROOT.length + 1));
    expect(files).toContain('package.json');
    expect(files).toContain('apps/web/package.json');
    expect(files).toContain('apps/api/package.json');
    expect(files).toContain('tools/ci/package.json');
  });

  it('catches a denied name in each dependency field, a scope, and an npm alias', async () => {
    const { denyDependencies: deny } = await privacyConfig();
    const manifest = {
      dependencies: { 'posthog-js': '^1.0.0', react: '^19.0.0' },
      devDependencies: { '@sentry/browser': '^8.0.0' },
      optionalDependencies: { mixpanel: '1' },
      peerDependencies: { 'react-ga4': '1' },
    };
    const found = deniedDependencies(manifest, 'x/package.json', deny);
    expect(found.map((f) => `${f.group}:${f.name}`).sort()).toEqual([
      'analytics:mixpanel',
      'analytics:posthog-js',
      'analytics:react-ga4',
      'errorReporting:@sentry/browser',
    ]);
    const alias = deniedDependencies(
      { dependencies: { harmless: 'npm:@sentry/react@8.0.0' } },
      'x/package.json',
      deny,
    );
    expect(alias).toEqual([{ file: 'x/package.json', name: 'harmless', group: 'errorReporting' }]);
    expect(deniedDependencies({ dependencies: { react: '1', zod: '1' } }, 'x', deny)).toEqual([]);
  });

  it('matches a scope or prefix only when the deny-list name ends with a separator', () => {
    expect(matchesDeniedName('@sentry/node', '@sentry/')).toBe(true);
    expect(matchesDeniedName('@sentry-internal/tracing', '@sentry/')).toBe(false);
    expect(matchesDeniedName('analytics-utils', 'analytics')).toBe(false);
    expect(matchesDeniedName('analytics', 'analytics')).toBe(true);
    expect(matchesDeniedName('@datadog/browser-rum', '@datadog/browser-')).toBe(true);
  });

  it('keeps all four groups filled, so no group is dropped by mistake', async () => {
    const { denyDependencies: deny } = await privacyConfig();
    for (const group of ['analytics', 'ads', 'tracking', 'errorReporting']) {
      expect(deny[group]?.length ?? 0).toBeGreaterThan(0);
    }
  });
});

describe('privacy guard: no third-party origin in the web source or the shipped config', () => {
  it('finds only allowed http and https texts', async () => {
    const config = await privacyConfig();
    const { findings, filesScanned } = await scanRepositoryOrigins(REPO_ROOT, config.originScan);
    expect(findings).toEqual([]);
    // The scan must read real files. A wrong path would make it pass with nothing read.
    expect(filesScanned).toBeGreaterThan(50);
  });

  it('scans the built web app, with the reader files, when apps/web/dist exists', async (ctx) => {
    const { builtOutputScan } = await privacyConfig();
    expect(builtOutputScan).toBeDefined();
    if (builtOutputScan === undefined) return;
    const exists = await stat(resolve(REPO_ROOT, builtOutputScan.path)).then(
      () => true,
      () => false,
    );
    if (!exists) ctx.skip();
    const { findings, filesScanned, scanned } = await scanBuiltOutput(REPO_ROOT, builtOutputScan);
    expect(scanned).toBe(true);
    expect(findings).toEqual([]);
    expect(filesScanned).toBeGreaterThan(5);
  });

  it('names the three dead jsdelivr defaults by file, and allows no jsdelivr host elsewhere', async () => {
    const { builtOutputScan } = await privacyConfig();
    const allowed = builtOutputScan?.allowedPrefixes ?? [];
    const cdn = allowed.filter((a) => a.prefix.includes('jsdelivr'));
    expect(cdn).toHaveLength(3);
    for (const a of cdn) expect(a.onlyIn?.every((f) => f.includes('/ocr/'))).toBe(true);
    const text = "x='https://cdn.jsdelivr.net/npm/tesseract.js@v7/dist/worker.min.js'";
    expect(
      scanOrigins(text, 'apps/web/dist/ocr/7.0.0/engine.js', allowed).map((f) => f.url),
    ).toEqual([]);
    expect(scanOrigins(text, 'apps/web/dist/assets/index.js', allowed)).toHaveLength(1);
  });

  it('names the one link text of the ONNX Runtime file by file, and allows it nowhere else', async () => {
    const { builtOutputScan } = await privacyConfig();
    const allowed = builtOutputScan?.allowedPrefixes ?? [];
    const ort = allowed.filter((a) => a.prefix.startsWith('https://web.dev/'));
    expect(ort).toHaveLength(1);
    expect(ort[0]?.onlyIn?.every((f) => f.includes('/ocr/') && f.endsWith('.mjs'))).toBe(true);
    const text = "w='see https://web.dev/cross-origin-isolation-guide/ for threads'";
    const file = ort[0]?.onlyIn?.[0] ?? '';
    expect(scanOrigins(text, file, allowed)).toEqual([]);
    expect(scanOrigins(text, 'apps/web/dist/assets/paddle.worker.js', allowed)).toHaveLength(1);
  });

  it('allows the namespace names of the PDF library in its two built files only', async () => {
    const { builtOutputScan } = await privacyConfig();
    const allowed = builtOutputScan?.allowedPrefixes ?? [];
    const text = "n='http://www.xfa.org/schema/xfa-data/';b=new URL(e,'https://foo.bar')";
    expect(scanOrigins(text, 'apps/web/dist/assets/pdf.worker-D1ZGPCaH.js', allowed)).toHaveLength(
      1,
    );
    expect(scanOrigins(text, 'apps/web/dist/assets/pdfjs-B6WRkujM.js', allowed)).toHaveLength(1);
    expect(scanOrigins(text, 'apps/web/dist/assets/index-B6WRkujM.js', allowed)).toHaveLength(2);
    // A `*` never crosses a folder, and an exact entry allows no longer address.
    expect(
      fileMatches('apps/web/dist/assets/pdfjs-*.js', 'apps/web/dist/assets/pdfjs-a/b.js'),
    ).toBe(false);
    expect(
      scanOrigins("u='https://foo.bar.example/x'", 'apps/web/dist/assets/pdfjs-x.js', allowed),
    ).toHaveLength(1);
  });

  it('flags ws and wss addresses, a protocol relative host, and a scheme joined to a host', () => {
    const none: AllowedPrefix[] = [];
    const found = (text: string) => scanOrigins(text, 'a.ts', none).map((f) => f.url);
    expect(found("new WebSocket('wss://x.example/y')")).toEqual(['wss://x.example/y']);
    expect(found("const s = 'ws://x.example'")).toEqual(['ws://x.example']);
    expect(found('<script src="//cdn.example.com/a.js">')).toEqual(['//cdn.example.com/a.js']);
    expect(found('fetch(`//tracker.example/p`)')).toEqual(['//tracker.example/p']);
    expect(found("const u = 'https:' + host")).toEqual(["'https:' +"]);
    // A comment, a regex, and a plain path are not addresses.
    expect(found('// see the docs.\nconst a = x / y // z.w')).toEqual([]);
    expect(found("const re = /^a\\/\\/b.c/; const p = '/ocr/7.0.0/x'")).toEqual([]);
  });

  it('flags a third-party address in a string, a comment, and a css url', async () => {
    const { originScan } = await privacyConfig();
    const text = [
      "const a = 'https://tracker.example.com/pixel.gif';",
      '// see http://ads.example.net/x for details',
      '.a { background: url(https://cdn.example.org/a.png); }',
      "const ns = 'http://www.w3.org/2000/svg';",
    ].join('\n');
    const found = scanOrigins(text, 'apps/web/src/x.ts', originScan.allowedPrefixes);
    expect(found.map((f) => [f.line, f.url])).toEqual([
      [1, 'https://tracker.example.com/pixel.gif'],
      [2, 'http://ads.example.net/x'],
      [3, 'https://cdn.example.org/a.png'],
    ]);
  });

  it('allows the bare http:// site address in the Caddyfile only', async () => {
    const { originScan } = await privacyConfig();
    expect(scanOrigins('http:// {', 'config/Caddyfile', originScan.allowedPrefixes)).toEqual([]);
    expect(scanOrigins('http://x', 'apps/web/src/a.ts', originScan.allowedPrefixes)).toHaveLength(
      1,
    );
  });

  it('lists a reason for every allowed prefix', async () => {
    const { originScan } = await privacyConfig();
    for (const a of originScan.allowedPrefixes) expect(a.reason.length).toBeGreaterThan(10);
  });

  it('keeps the payment hosts of the payment config on the allow-list, and no other host', async () => {
    const { originScan } = await privacyConfig();
    const text = await readFile(resolve(REPO_ROOT, originScan.paymentConfigFile), 'utf8');
    const hosts = paymentHostsIn(text);
    expect(hosts.length).toBeGreaterThanOrEqual(4);
    expect(hosts.filter((h) => !originScan.paymentHosts.includes(h))).toEqual([]);
    expect(originScan.paymentHosts.filter((h) => !hosts.includes(h))).toEqual([]);
  });

  it('allows no source but the same origin in the Content-Security-Policy', async () => {
    const config = await privacyConfig();
    const text = await readFile(resolve(REPO_ROOT, config.cspFile), 'utf8');
    expect(disallowedCspSources(text, config.cspAllowedSources)).toEqual([]);
    expect(
      disallowedCspSources(
        `Content-Security-Policy "default-src 'none'; img-src 'self' https://x.example"`,
        config.cspAllowedSources,
      ),
    ).toEqual(['img-src https://x.example']);
    expect(disallowedCspSources('header {}', config.cspAllowedSources)).toHaveLength(1);
  });

  it('runs the request audit source scan of the repository with its own config, clean', async () => {
    const config = await loadConfig();
    expect(await staticScan(REPO_ROOT, config.sourceGlobs, config.allowedOrigins)).toEqual([]);
    expect(config.allowedOrigins).toEqual([]);
  });
});

describe('privacy guard: outbound hosts of the server code', () => {
  it('finds only the listed hosts in the API and worker source', async () => {
    const { serverOutboundScan } = await privacyConfig();
    expect(serverOutboundScan).toBeDefined();
    if (serverOutboundScan === undefined) return;
    const { findings, filesScanned } = await scanRepositoryOrigins(REPO_ROOT, serverOutboundScan);
    expect(filesScanned).toBeGreaterThan(50);
    expect(findings).toEqual([]);
  });

  it('pins every host to the files that may name it, with a reason', async () => {
    const { serverOutboundScan } = await privacyConfig();
    for (const a of serverOutboundScan?.allowedPrefixes ?? []) {
      expect(a.onlyIn?.length ?? 0).toBeGreaterThan(0);
      expect(a.reason.length).toBeGreaterThan(10);
    }
  });

  it('allows the hosted scan address in the scan config and adapter only', async () => {
    const { serverOutboundScan } = await privacyConfig();
    const allowed = serverOutboundScan?.allowedPrefixes ?? [];
    const url = "const u = 'https://api.anthropic.com';";
    expect(scanOrigins(url, 'apps/api/src/scan/config.ts', allowed)).toEqual([]);
    expect(scanOrigins(url, 'apps/api/src/routes/scan.ts', allowed)).toHaveLength(1);
    expect(scanOrigins(url, 'apps/worker/src/config.ts', allowed)).toHaveLength(1);
  });

  it('allows a bare scheme in the address checks, but no host after it', async () => {
    const { serverOutboundScan } = await privacyConfig();
    const allowed = serverOutboundScan?.allowedPrefixes ?? [];
    const file = 'apps/api/src/storage/config.ts';
    expect(scanOrigins("'must be an http:// or https:// URL'", file, allowed)).toEqual([]);
    expect(scanOrigins("fetch('https://collector.example')", file, allowed)).toHaveLength(1);
  });

  it('flags a new outbound host anywhere in the server code', async () => {
    const { serverOutboundScan } = await privacyConfig();
    const allowed = serverOutboundScan?.allowedPrefixes ?? [];
    const text = "await fetch('https://collector.example/v1', { body });";
    expect(scanOrigins(text, 'apps/api/src/scan/anthropic.ts', allowed)).toHaveLength(1);
    expect(scanOrigins(text, 'apps/worker/src/main.ts', allowed)).toHaveLength(1);
  });
});

describe('privacy guard: field words', () => {
  it('splits names at underscores, hyphens, dots, and capital letters', () => {
    expect(fieldWords('payer_member_id')).toEqual(['payer', 'member', 'id']);
    expect(fieldWords('billingEmail')).toEqual(['billing', 'email']);
    expect(fieldWords('home-address.line')).toEqual(['home', 'address', 'line']);
  });
});
