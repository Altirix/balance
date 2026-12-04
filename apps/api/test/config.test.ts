import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config';

const good = {
  API_PORT: '8787',
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  OBJECT_STORAGE_ENDPOINT: 'http://localhost:9000',
  OBJECT_STORAGE_ACCESS_KEY: 'balance',
  OBJECT_STORAGE_SECRET_KEY: 'a-real-secret-key',
  LOG_LEVEL: 'debug',
};

describe('loadConfig', () => {
  it('accepts a good env and applies defaults', () => {
    const c = loadConfig(good);
    expect(c.port).toBe(8787);
    expect(c.logLevel).toBe('debug');
    expect(c.maxBodyBytes).toBe(1048576);
    expect(c.version).toBe('0.0.0');
    // R2: a slow body cannot keep a request open for long.
    expect(c.requestTimeoutMs).toBe(30_000);
    expect(c.headersTimeoutMs).toBe(30_000);
  });

  it('reads the request timeouts and refuses bad ones', () => {
    const c = loadConfig({
      ...good,
      API_REQUEST_TIMEOUT_SECONDS: '45',
      API_HEADERS_TIMEOUT_SECONDS: '20',
    });
    expect(c.requestTimeoutMs).toBe(45_000);
    expect(c.headersTimeoutMs).toBe(20_000);
    expect(() => loadConfig({ ...good, API_REQUEST_TIMEOUT_SECONDS: '0' })).toThrow(ConfigError);
    expect(() =>
      loadConfig({ ...good, API_REQUEST_TIMEOUT_SECONDS: '10', API_HEADERS_TIMEOUT_SECONDS: '20' }),
    ).toThrow(ConfigError);
  });

  it('rejects a bad env and lists every problem', () => {
    const bad = { API_PORT: '99999', DATABASE_URL: 'mysql://x', LOG_LEVEL: 'loud' };
    try {
      loadConfig(bad);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      const issues = (err as ConfigError).issues;
      // Port, database URL, log level, and the endpoint and two keys of the object store.
      expect(issues.length).toBe(6);
    }
  });

  it('rejects missing required keys', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
  });
});
