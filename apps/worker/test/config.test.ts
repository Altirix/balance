import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BATCH_SIZE,
  DEFAULT_TICK_SECONDS,
  loadWorkerConfig,
  WorkerConfigError,
} from '../src/config';

const good = { DATABASE_URL: 'postgres://u:p@localhost:5432/db' };

/** Parses a KEY=value env file, ignoring comments and blank lines. */
function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const m = /^([A-Z_][A-Z0-9_]*)=(.*)$/.exec(line.trim());
    if (m !== null) out[m[1] as string] = m[2] as string;
  }
  return out;
}

describe('loadWorkerConfig', () => {
  it('accepts a good env and applies defaults', () => {
    const c = loadWorkerConfig(good);
    expect(c.tickSeconds).toBe(DEFAULT_TICK_SECONDS);
    expect(c.batchSize).toBe(DEFAULT_BATCH_SIZE);
    expect(c.limitsFile).toBe('config/limits.json');
    expect(c.healthFile).toBeNull();
    expect(c.workerEnv).toBe('production');
  });

  it('lists every problem', () => {
    try {
      loadWorkerConfig({
        DATABASE_URL: 'mysql://x',
        LOG_LEVEL: 'loud',
        WORKER_TICK_SECONDS: '1',
        WORKER_BATCH_SIZE: '0',
        WORKER_ENV: 'staging',
      });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(WorkerConfigError);
      expect((err as WorkerConfigError).issues).toHaveLength(5);
      expect((err as Error).message).toMatch(/^Invalid worker configuration/);
    }
  });

  it('refuses a placeholder password unless in development', () => {
    const env = { DATABASE_URL: 'postgres://balance:change-me@postgres:5432/balance' };
    expect(() => loadWorkerConfig(env)).toThrow(/placeholder password/);
    expect(loadWorkerConfig({ ...env, WORKER_ENV: 'development' }).workerEnv).toBe('development');
  });

  it('starts from the shipped example once the password is set', () => {
    const text = readFileSync(
      new URL('../../../config/worker.env.example', import.meta.url),
      'utf8',
    );
    const env = parseEnvFile(text);
    expect(() => loadWorkerConfig(env)).toThrow(/placeholder password/);
    const c = loadWorkerConfig({
      ...env,
      DATABASE_URL: (env.DATABASE_URL ?? '').replace('change-me', 'real-secret'),
    });
    expect(c.tickSeconds).toBe(900);
    expect(c.healthFile).not.toBeNull();
  });
});
