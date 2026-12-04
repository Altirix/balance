import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ConfigError, DEFAULT_LIMITS, loadConfig, loadLimits, parseLimits } from '../../src/config';

const limitsPath = new URL('../../../../config/limits.json', import.meta.url).pathname;

describe('limits file', () => {
  it('config/limits.json is valid and equals the built-in defaults', () => {
    expect(loadLimits(limitsPath)).toEqual(DEFAULT_LIMITS);
  });

  it('ignores comment keys and rejects unknown keys, zero, and bad JSON', () => {
    const base = JSON.parse(readFileSync(limitsPath, 'utf8')) as Record<string, unknown>;
    expect(() => parseLimits(JSON.stringify({ ...base, _x: 'note' }))).not.toThrow();
    expect(() => parseLimits(JSON.stringify({ ...base, extra: 1 }))).toThrow(ConfigError);
    expect(() => parseLimits('{')).toThrow(ConfigError);
    const zero = { ...base, quota: { ...(base.quota as object), maxEventsPerGroup: 0 } };
    expect(() => parseLimits(JSON.stringify(zero))).toThrow(ConfigError);
  });

  it('reports a missing file', () => {
    expect(() => loadLimits('/nonexistent/limits.json')).toThrow(ConfigError);
  });
});

describe('security env keys', () => {
  const good = {
    API_PORT: '8787',
    DATABASE_URL: 'postgres://u:p@localhost:5432/db',
    OBJECT_STORAGE_ENDPOINT: 'http://localhost:9000',
  };

  it('defaults to no proxy trust and no CORS origins', () => {
    const c = loadConfig(good);
    expect(c.trustProxy).toBe(false);
    expect(c.corsAllowedOrigins).toEqual([]);
    expect(c.limitsFile).toBe('config/limits.json');
  });

  it('reads TRUST_PROXY and CORS_ALLOWED_ORIGINS', () => {
    const c = loadConfig({
      ...good,
      TRUST_PROXY: 'true',
      CORS_ALLOWED_ORIGINS: 'https://a.example, http://localhost:5173/',
    });
    expect(c.trustProxy).toBe(true);
    expect(c.corsAllowedOrigins).toEqual(['https://a.example', 'http://localhost:5173']);
  });

  it('rejects a wildcard origin, a path, and a bad TRUST_PROXY', () => {
    for (const bad of ['*', 'https://a.example/path', 'ftp://a.example']) {
      expect(() => loadConfig({ ...good, CORS_ALLOWED_ORIGINS: bad })).toThrow(ConfigError);
    }
    expect(() => loadConfig({ ...good, TRUST_PROXY: 'yes' })).toThrow(ConfigError);
  });
});
