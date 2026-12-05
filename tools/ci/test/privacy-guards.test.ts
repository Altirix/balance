import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PACKAGE_ROOT, REPO_ROOT, loadConfig } from '../src/config.js';
import {
  deniedDependencies,
  disallowedCspSources,
  fieldWords,
  matchesDeniedName,
  paymentHostsIn,
  scanManifests,
  scanOrigins,
  scanRepositoryOrigins,
  workspaceManifests,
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

describe('privacy guard: no third-party origin in the web source or the shipped config (M5-14)', () => {
  it('finds only allowed http and https texts', async () => {
    const config = await privacyConfig();
    const { findings, filesScanned } = await scanRepositoryOrigins(REPO_ROOT, config.originScan);
    expect(findings).toEqual([]);
    // The scan must read real files. A wrong path would make it pass with nothing read.
    expect(filesScanned).toBeGreaterThan(50);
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

describe('privacy guard: field words', () => {
  it('splits names at underscores, hyphens, dots, and capital letters', () => {
    expect(fieldWords('payer_member_id')).toEqual(['payer', 'member', 'id']);
    expect(fieldWords('billingEmail')).toEqual(['billing', 'email']);
    expect(fieldWords('home-address.line')).toEqual(['home', 'address', 'line']);
  });
});
