import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config';

const good = {
  API_PORT: '8787',
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  OBJECT_STORAGE_ENDPOINT: 'http://localhost:9000',
  LOG_LEVEL: 'debug',
};

describe('loadConfig', () => {
  it('accepts a good env and applies defaults', () => {
    const c = loadConfig(good);
    expect(c.port).toBe(8787);
    expect(c.logLevel).toBe('debug');
    expect(c.maxBodyBytes).toBe(1048576);
    expect(c.version).toBe('0.0.0');
  });

  it('rejects a bad env and lists every problem', () => {
    const bad = { API_PORT: '99999', DATABASE_URL: 'mysql://x', LOG_LEVEL: 'loud' };
    try {
      loadConfig(bad);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      const issues = (err as ConfigError).issues;
      expect(issues.length).toBe(4);
    }
  });

  it('rejects missing required keys', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
  });
});
