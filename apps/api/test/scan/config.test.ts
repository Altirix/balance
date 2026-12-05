import { describe, expect, it } from 'vitest';
import { SCAN_MAX_OUTPUT_TOKENS } from '@balance/schema';
import { loadConfig } from '../../src/config';
import { parseScanConfig } from '../../src/scan/config';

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
