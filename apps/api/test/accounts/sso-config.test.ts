import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseSsoConfig } from '../../src/accounts/sso/config';
import { loadConfig } from '../../src/config';
import { envReader, type Env } from '../../src/env';

/** The SSO keys of config/sso.env (D53). */
function read(env: Env, opts = { development: false, accountsOn: true }) {
  const issues: string[] = [];
  const config = parseSsoConfig(envReader(env), issues, opts);
  return { config, issues };
}

const KANIDM = {
  SSO_ISSUER: 'https://idm.example.org/oauth2/openid/balance',
  SSO_CLIENT_ID: 'balance',
  SSO_CLIENT_SECRET: 'a-secret',
};

describe('SSO settings (D53)', () => {
  it('is off with no issuer', () => {
    expect(read({})).toEqual({ config: null, issues: [] });
  });

  it('reads a Kanidm client with the defaults', () => {
    expect(read({ ...KANIDM, SSO_NAME: 'Kanidm' })).toEqual({
      issues: [],
      config: {
        issuer: KANIDM.SSO_ISSUER,
        clientId: 'balance',
        clientSecret: 'a-secret',
        name: 'Kanidm',
        only: false,
        allowedGroups: [],
        sessionDays: 30,
        allowHttp: false,
      },
    });
  });

  it('reads the secret from a file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sso-'));
    const file = join(dir, 'secret');
    writeFileSync(file, 'from-file\n');
    const noSecret = { SSO_ISSUER: KANIDM.SSO_ISSUER, SSO_CLIENT_ID: KANIDM.SSO_CLIENT_ID };
    expect(read({ ...noSecret, SSO_CLIENT_SECRET_FILE: file }).config?.clientSecret).toBe(
      'from-file',
    );
  });

  it.each<[string, Env, Partial<{ development: boolean; accountsOn: boolean }>, RegExp]>([
    ['a stray key with no issuer', { SSO_CLIENT_ID: 'balance' }, {}, /SSO_ISSUER is not/],
    ['an http issuer', { ...KANIDM, SSO_ISSUER: 'http://idm.example.org/x' }, {}, /https/],
    ['an issuer with a query', { ...KANIDM, SSO_ISSUER: `${KANIDM.SSO_ISSUER}?a=1` }, {}, /https/],
    ['no client ID', { ...KANIDM, SSO_CLIENT_ID: '' }, {}, /SSO_CLIENT_ID/],
    ['two secrets', { ...KANIDM, SSO_CLIENT_SECRET_FILE: '/x' }, {}, /only one/],
    ['accounts off', KANIDM, { accountsOn: false }, /PASSKEY_ORIGIN/],
    ['a bad switch', { ...KANIDM, SSO_ONLY: 'yes' }, {}, /SSO_ONLY/],
    ['too many days', { ...KANIDM, SSO_SESSION_DAYS: '366' }, {}, /SSO_SESSION_DAYS/],
  ])('refuses %s', (_, env, opts, message) => {
    const { config, issues } = read(env, { development: false, accountsOn: true, ...opts });
    expect(config).toBeNull();
    expect(issues.join('\n')).toMatch(message);
  });

  it('takes an http issuer on localhost in development only, for tests', () => {
    const local = { ...KANIDM, SSO_ISSUER: 'http://127.0.0.1:8443/oauth2/openid/balance' };
    expect(read(local, { development: true, accountsOn: true }).config?.allowHttp).toBe(true);
    expect(read(local).config).toBeNull();
  });

  it('never puts the secret in a problem text', () => {
    const { issues } = read({ ...KANIDM, SSO_SESSION_DAYS: '0', SSO_ONLY: 'maybe' });
    expect(issues.join('\n')).not.toContain('a-secret');
  });

  it('the shipped sso.env.example starts with api.env.example once accounts and a secret are set', () => {
    const env: Record<string, string> = {};
    for (const name of ['api.env.example', 'sso.env.example']) {
      const text = readFileSync(new URL(`../../../../config/${name}`, import.meta.url), 'utf8');
      for (const line of text.split('\n')) {
        const m = /^([A-Z_]+)=(.*)$/.exec(line);
        if (m?.[1] !== undefined) env[m[1]] = m[2] ?? '';
      }
    }
    const c = loadConfig({
      ...env,
      DATABASE_URL: 'postgres://balance:s3cret-x@postgres:5432/balance',
      OBJECT_STORAGE_SECRET_KEY: 's3cret-y',
      PASSKEY_ORIGIN: 'https://balance.example.org',
      SSO_CLIENT_SECRET: 'from-kanidm',
    });
    expect(c.sso).toMatchObject({ name: 'Kanidm', only: false, clientId: 'balance' });
  });
});
