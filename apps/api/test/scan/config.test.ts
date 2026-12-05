import { describe, expect, it } from 'vitest';
import { SCAN_MAX_OUTPUT_TOKENS, SCAN_MAX_PHOTOS } from '@balance/schema';
import { loadConfig } from '../../src/config';
import { parseScanConfig, scanLimitIssues } from '../../src/scan/config';

function read(env: Record<string, string>) {
  const issues: string[] = [];
  const config = parseScanConfig((k) => {
    const v = env[k]?.trim();
    return v === undefined || v === '' ? undefined : v;
  }, issues);
  return { config, issues };
}

const ON = { SCAN_RUNTIME_URL: 'http://scan-runtime:11434/v1', SCAN_MODEL: 'qwen2.5vl:7b' };

describe('parseScanConfig', () => {
  it('is off with no URL, and has no default runtime', () => {
    expect(read({})).toEqual({ config: null, issues: [] });
    expect(read({ SCAN_RUNTIME_URL: '  ' })).toEqual({ config: null, issues: [] });
  });

  it('reads the settings and applies the defaults', () => {
    const { config, issues } = read(ON);
    expect(issues).toEqual([]);
    expect(config).toEqual({
      provider: 'ollama',
      baseUrl: 'http://scan-runtime:11434/v1',
      model: 'qwen2.5vl:7b',
      apiKey: null,
      maxPhotos: 1,
      maxTokens: SCAN_MAX_OUTPUT_TOKENS,
      requestTimeoutMs: 90_000,
      timeoutMs: 90_000,
      concurrency: 1,
      queueLength: 8,
      responseFormat: 'json_schema',
    });
  });

  it('reads every optional key', () => {
    const { config } = read({
      ...ON,
      SCAN_RUNTIME_URL: 'https://gpu.internal:8443/v1/',
      SCAN_API_KEY: 'secret-key',
      SCAN_LOCAL_MAX_PHOTOS: '3',
      SCAN_TIMEOUT_SECONDS: '30',
      SCAN_CONCURRENCY: '2',
      SCAN_QUEUE_LENGTH: '0',
      SCAN_RESPONSE_FORMAT: 'none',
    });
    expect(config).toEqual({
      provider: 'ollama',
      baseUrl: 'https://gpu.internal:8443/v1',
      model: 'qwen2.5vl:7b',
      apiKey: 'secret-key',
      maxPhotos: 3,
      maxTokens: SCAN_MAX_OUTPUT_TOKENS,
      requestTimeoutMs: 30_000,
      timeoutMs: 30_000,
      concurrency: 2,
      queueLength: 0,
      responseFormat: 'none',
    });
  });

  it('needs a model when the URL is set', () => {
    const { config, issues } = read({ SCAN_RUNTIME_URL: ON.SCAN_RUNTIME_URL });
    expect(config).toBeNull();
    expect(issues.join()).toContain('SCAN_MODEL is required');
  });

  it('refuses a URL with a user, a query, a fragment, or another scheme', () => {
    for (const url of [
      'http://user:pw@host/v1',
      'http://host/v1?key=1',
      'http://host/v1#x',
      'ftp://host/v1',
      'file:///etc/passwd',
      'not a url',
    ]) {
      const { config, issues } = read({ ...ON, SCAN_RUNTIME_URL: url });
      expect(config).toBeNull();
      expect(issues.join()).toContain('SCAN_RUNTIME_URL');
    }
  });

  it('refuses values out of range', () => {
    const patches: Array<Record<string, string>> = [
      { SCAN_TIMEOUT_SECONDS: '0' },
      { SCAN_TIMEOUT_SECONDS: '601' },
      { SCAN_TIMEOUT_SECONDS: '1e3' },
      { SCAN_CONCURRENCY: '0' },
      { SCAN_CONCURRENCY: '9' },
      { SCAN_QUEUE_LENGTH: '101' },
      { SCAN_QUEUE_LENGTH: '-1' },
      { SCAN_RESPONSE_FORMAT: 'json_object' },
      { SCAN_MODEL: 'a\nb' },
      { SCAN_MODEL: 'm'.repeat(201) },
    ];
    for (const patch of patches) {
      const { config, issues } = read({ ...ON, ...patch });
      expect(config).toBeNull();
      expect(issues.length).toBeGreaterThan(0);
    }
  });

  it('does not ignore a scan key when there is no URL', () => {
    const { config, issues } = read({ SCAN_MODEL: 'qwen2.5vl:7b' });
    expect(config).toBeNull();
    expect(issues[0]).toContain('SCAN_MODEL is set but SCAN_RUNTIME_URL is not');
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

  it('reads the scan settings from the process env', () => {
    expect(loadConfig({ ...base, ...ON }).scan?.model).toBe('qwen2.5vl:7b');
  });

  it('fails start on a bad scan setting', () => {
    expect(() => loadConfig({ ...base, ...ON, SCAN_CONCURRENCY: '99' })).toThrow(
      /SCAN_CONCURRENCY/,
    );
  });
});

const KEY = 'sk-ant-config-KEY-0123456789';
const HOSTED = { SCAN_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: KEY };

describe('parseScanConfig, provider choice', () => {
  it('keeps the old behaviour with no SCAN_PROVIDER: the local runtime when the URL is set', () => {
    expect(read(ON).config?.provider).toBe('ollama');
    expect(read({ ...ON, SCAN_PROVIDER: 'ollama' }).config?.provider).toBe('ollama');
    expect(read({ ...ON, SCAN_PROVIDER: 'OLLAMA' }).config?.provider).toBe('ollama');
  });

  it('refuses an unknown provider, and ollama with no URL', () => {
    expect(read({ SCAN_PROVIDER: 'openai' }).issues.join()).toContain(
      'SCAN_PROVIDER must be one of',
    );
    expect(read({ SCAN_PROVIDER: 'ollama' }).issues.join()).toContain(
      'SCAN_RUNTIME_URL is required',
    );
  });

  it('reads the hosted provider with its defaults', () => {
    const { config, issues } = read(HOSTED);
    expect(issues).toEqual([]);
    expect(config).toEqual({
      provider: 'anthropic',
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
    expect(read({ ...HOSTED, SCAN_TIMEOUT_SECONDS: '30' }).config?.requestTimeoutMs).toBe(30_000);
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

  it('reads SCAN_LOCAL_MAX_PHOTOS from 1 to the shared cap, and refuses the rest', () => {
    expect(read({ ...ON, SCAN_LOCAL_MAX_PHOTOS: String(SCAN_MAX_PHOTOS) }).config?.maxPhotos).toBe(
      SCAN_MAX_PHOTOS,
    );
    for (const bad of ['0', String(SCAN_MAX_PHOTOS + 1), '-1', '1.5', 'x']) {
      const r = read({ ...ON, SCAN_LOCAL_MAX_PHOTOS: bad });
      expect(r.config, bad).toBeNull();
      expect(r.issues.join()).toContain('SCAN_LOCAL_MAX_PHOTOS must be an integer from 1 to');
    }
  });

  it('does not ignore a key of the other provider', () => {
    for (const key of [
      'SCAN_RUNTIME_URL',
      'SCAN_MODEL',
      'SCAN_API_KEY',
      'SCAN_LOCAL_MAX_PHOTOS',
    ]) {
      const r = read({ ...HOSTED, [key]: 'x' });
      expect(r.config).toBeNull();
      expect(r.issues.join()).toContain(`${key} is set but SCAN_PROVIDER is anthropic`);
    }
    for (const key of ['ANTHROPIC_API_KEY', 'SCAN_ANTHROPIC_MODEL', 'SCAN_ANTHROPIC_MAX_TOKENS']) {
      const r = read({ ...ON, [key]: 'x' });
      expect(r.config).toBeNull();
      expect(r.issues.join()).toContain(`${key} is set but SCAN_PROVIDER is not anthropic`);
    }
    // With the scan off, a stray key is a problem too, and the key value is not shown.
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
    expect(dev.config?.baseUrl).toBe('http://127.0.0.1:9999');
    const bad = read({
      ...HOSTED,
      API_ENV: 'development',
      SCAN_ANTHROPIC_BASE_URL: 'http://u:p@127.0.0.1/',
    });
    expect(bad.config).toBeNull();
  });
});

describe('scanLimitIssues', () => {
  const limits = {
    maxImageSide: 4096,
    maxPhotos: 12,
    apiImagesPerIp: { max: 60, windowSeconds: 3600 },
    apiImagesPerGroup: { max: 120, windowSeconds: 3600 },
  };
  it('has nothing to say about the default limits', () => {
    expect(scanLimitIssues('anthropic', limits)).toEqual([]);
    expect(scanLimitIssues('ollama', { ...limits, maxImageSide: 16_384 })).toEqual([]);
  });
  it('refuses a side the provider does not take, and a photo budget below a full job', () => {
    expect(scanLimitIssues('anthropic', { ...limits, maxImageSide: 8001 })[0]).toContain(
      'maxImageSide',
    );
    expect(
      scanLimitIssues('anthropic', { ...limits, apiImagesPerIp: { max: 5, windowSeconds: 60 } }),
    ).toHaveLength(1);
    expect(
      scanLimitIssues('anthropic', {
        ...limits,
        apiImagesPerGroup: { max: 11, windowSeconds: 60 },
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
        SCAN_RUNTIME_URL: 'http://a',
      });
      throw new Error('expected a failure');
    } catch (err) {
      expect(String((err as Error).message)).not.toContain(KEY);
    }
  });
});
