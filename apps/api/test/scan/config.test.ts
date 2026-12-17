import { describe, expect, it } from 'vitest';
import { SCAN_MAX_PHOTOS } from '@balance/schema';
import { DEFAULT_LIMITS, loadConfig } from '../../src/config';
import type { AnthropicScanConfig } from '../../src/scan/anthropic';
import { parseScanConfig, scanLimitIssues } from '../../src/scan/config';
import { SCAN_PROVIDERS } from '../../src/scan/providers';

function read(env: Record<string, string>) {
  const issues: string[] = [];
  const config = parseScanConfig((k) => {
    const v = env[k]?.trim();
    return v === undefined || v === '' ? undefined : v;
  }, issues);
  return { config, issues };
}

const KEY = 'sk-ant-config-KEY-0123456789';
const HOSTED = { SCAN_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: KEY };

describe('parseScanConfig', () => {
  it('is off with no SCAN_PROVIDER', () => {
    expect(read({})).toEqual({ config: null, issues: [] });
    expect(read({ SCAN_PROVIDER: '  ' })).toEqual({ config: null, issues: [] });
  });

  it('lists the providers of the registry, and refuses any other', () => {
    expect(SCAN_PROVIDERS).toEqual(['anthropic', 'openai-compatible']);
    for (const name of ['openai', 'local', 'x']) {
      expect(read({ SCAN_PROVIDER: name }).issues).toEqual([
        'SCAN_PROVIDER must be one of: anthropic, openai-compatible',
      ]);
    }
  });

  it('does not ignore a scan key when there is no SCAN_PROVIDER', () => {
    for (const key of ['SCAN_TIMEOUT_SECONDS', 'SCAN_CONCURRENCY', 'SCAN_ANTHROPIC_MODEL']) {
      const { config, issues } = read({ [key]: '5' });
      expect(config).toBeNull();
      expect(issues).toEqual([`${key} is set but SCAN_PROVIDER is not. Set it, or remove the key`]);
    }
  });
});

describe('loadConfig scan', () => {
  const base = {
    API_PORT: '8787',
    DATABASE_URL: 'postgres://u:p@localhost:5432/db',
    API_ENV: 'development',
    OBJECT_STORAGE_DRIVER: 'memory',
  };

  it('has scan off by default', () => {
    expect(loadConfig(base).scan).toBeNull();
  });

  it('fails start on a bad scan setting', () => {
    expect(() => loadConfig({ ...base, ...HOSTED, SCAN_CONCURRENCY: '99' })).toThrow(
      /SCAN_CONCURRENCY/,
    );
  });
});

describe('parseScanConfig, provider choice', () => {
  it('reads SCAN_PROVIDER in any case', () => {
    expect(read({ ...HOSTED, SCAN_PROVIDER: 'ANTHROPIC' }).config?.provider).toBe('anthropic');
  });

  it('refuses values of the shared keys out of range', () => {
    const patches: Array<Record<string, string>> = [
      { SCAN_TIMEOUT_SECONDS: '0' },
      { SCAN_TIMEOUT_SECONDS: '601' },
      { SCAN_TIMEOUT_SECONDS: '1e3' },
      { SCAN_CONCURRENCY: '0' },
      { SCAN_CONCURRENCY: '9' },
      { SCAN_QUEUE_LENGTH: '101' },
      { SCAN_QUEUE_LENGTH: '-1' },
      { SCAN_RESPONSE_FORMAT: 'json_object' },
    ];
    for (const patch of patches) {
      const { config, issues } = read({ ...HOSTED, ...patch });
      expect(config, JSON.stringify(patch)).toBeNull();
      expect(issues.length).toBeGreaterThan(0);
    }
  });

  it('reads the hosted provider with its defaults', () => {
    const { config, issues } = read(HOSTED);
    expect(issues).toEqual([]);
    expect(config).toEqual({
      provider: 'anthropic',
      sentTo: "Anthropic's Claude API",
      baseUrl: 'https://api.anthropic.com',
      model: 'claude-haiku-5-5',
      apiKey: KEY,
      maxPhotos: SCAN_MAX_PHOTOS,
      maxTokens: 16_000,
      requestTimeoutMs: 60_000,
      timeoutMs: 90_000,
      concurrency: 1,
      queueLength: 8,
      responseFormat: 'json_schema',
    });
  });

  it('reads every hosted key', () => {
    const { config, issues } = read({
      ...HOSTED,
      SCAN_ANTHROPIC_MODEL: 'claude-sonnet-5-5',
      SCAN_ANTHROPIC_MAX_TOKENS: '8000',
      SCAN_ANTHROPIC_TIMEOUT_SECONDS: '45',
      SCAN_TIMEOUT_SECONDS: '120',
      SCAN_CONCURRENCY: '4',
      SCAN_QUEUE_LENGTH: '20',
      SCAN_RESPONSE_FORMAT: 'none',
    });
    expect(issues).toEqual([]);
    expect(config).toMatchObject({
      model: 'claude-sonnet-5-5',
      maxPhotos: SCAN_MAX_PHOTOS,
      maxTokens: 8000,
      requestTimeoutMs: 45_000,
      timeoutMs: 120_000,
      concurrency: 4,
      queueLength: 20,
      responseFormat: 'none',
    });
  });

  it('caps the default request time at the job time', () => {
    expect(
      (read({ ...HOSTED, SCAN_TIMEOUT_SECONDS: '30' }).config as AnthropicScanConfig | null)
        ?.requestTimeoutMs,
    ).toBe(30_000);
    expect(
      read({ ...HOSTED, SCAN_TIMEOUT_SECONDS: '30', SCAN_ANTHROPIC_TIMEOUT_SECONDS: '31' }).issues
        .length,
    ).toBe(1);
  });

  it('refuses the hosted provider with no key, and never puts the key in a problem text', () => {
    const none = read({ SCAN_PROVIDER: 'anthropic' });
    expect(none.config).toBeNull();
    expect(none.issues.join()).toContain('ANTHROPIC_API_KEY is required');
    for (const bad of [`${KEY} x`, `${KEY}\u0001`, 'k'.repeat(513), `${KEY}é`]) {
      const r = read({ ...HOSTED, ANTHROPIC_API_KEY: bad });
      expect(r.config).toBeNull();
      expect(r.issues).toHaveLength(1);
      expect(r.issues.join()).not.toContain(KEY);
      expect(r.issues.join()).not.toContain('kkkk');
    }
  });

  it('refuses hosted values out of range', () => {
    const patches: Record<string, string>[] = [
      { SCAN_ANTHROPIC_MAX_TOKENS: '100' },
      { SCAN_ANTHROPIC_MAX_TOKENS: '64001' },
      { SCAN_ANTHROPIC_TIMEOUT_SECONDS: '0' },
      { SCAN_ANTHROPIC_MODEL: 'claude haiku' },
      { SCAN_ANTHROPIC_MODEL: 'm'.repeat(201) },
    ];
    for (const patch of patches) {
      const r = read({ ...HOSTED, ...patch });
      expect(r.config, JSON.stringify(patch)).toBeNull();
      expect(r.issues.length).toBeGreaterThan(0);
    }
  });

  it('does not ignore a stray key of the hosted provider with the scan off', () => {
    const off = read({ ANTHROPIC_API_KEY: KEY });
    expect(off.issues.join()).toContain('ANTHROPIC_API_KEY is set');
    expect(off.issues.join()).not.toContain(KEY);
  });

  it('takes the base URL override only in development, for tests', () => {
    const prod = read({ ...HOSTED, SCAN_ANTHROPIC_BASE_URL: 'http://127.0.0.1:9999' });
    expect(prod.config).toBeNull();
    expect(prod.issues.join()).toContain('API_ENV=development');
    const dev = read({
      ...HOSTED,
      API_ENV: 'development',
      SCAN_ANTHROPIC_BASE_URL: 'http://127.0.0.1:9999/',
    });
    expect(dev.issues).toEqual([]);
    expect((dev.config as AnthropicScanConfig | null)?.baseUrl).toBe('http://127.0.0.1:9999');
    const bad = read({
      ...HOSTED,
      API_ENV: 'development',
      SCAN_ANTHROPIC_BASE_URL: 'http://u:p@127.0.0.1/',
    });
    expect(bad.config).toBeNull();
  });
});

describe('scanLimitIssues', () => {
  const limits = DEFAULT_LIMITS.scan;
  it('has nothing to say about the default limits', () => {
    expect(scanLimitIssues('anthropic', limits)).toEqual([]);
  });
  it('refuses a side the provider does not take, and a photo budget below a full job', () => {
    expect(scanLimitIssues('anthropic', { ...limits, maxImageSide: 8001 })[0]).toContain(
      'maxImageSide',
    );
    expect(
      scanLimitIssues('anthropic', {
        ...limits,
        apiImagesPerIp: { max: limits.maxPhotos - 1, windowSeconds: 60 },
      }),
    ).toHaveLength(1);
    expect(
      scanLimitIssues('anthropic', {
        ...limits,
        apiImagesPerGroup: { max: limits.maxPhotos - 1, windowSeconds: 60 },
      }),
    ).toHaveLength(1);
  });
});

describe('loadConfig, hosted provider', () => {
  const base = {
    API_PORT: '8787',
    DATABASE_URL: 'postgres://u:p@localhost:5432/db',
    API_ENV: 'development',
    OBJECT_STORAGE_DRIVER: 'memory',
  };

  it('starts with the hosted provider and a key', () => {
    const scan = loadConfig({ ...base, ...HOSTED }).scan;
    expect(scan?.provider).toBe('anthropic');
    expect(scan?.model).toBe('claude-haiku-5-5');
  });

  it('refuses to start with the hosted provider and no key, and the error holds no key', () => {
    expect(() => loadConfig({ ...base, SCAN_PROVIDER: 'anthropic' })).toThrow(
      /ANTHROPIC_API_KEY is required/,
    );
    try {
      loadConfig({
        ...base,
        ...HOSTED,
        SCAN_ANTHROPIC_MAX_TOKENS: 'x',
      });
      throw new Error('expected a failure');
    } catch (err) {
      expect(String((err as Error).message)).not.toContain(KEY);
    }
  });
});
