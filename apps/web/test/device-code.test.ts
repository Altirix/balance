import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  codeInLink,
  codeLink,
  deviceLabel,
  offerDeviceCode,
} from '../src/features/account/account';
import { signedIn } from '../src/features/account/session';
import { getDb } from '../src/db/schema';
import { AccountServer } from './account-fake-server';
import { resetAll } from './helpers';

const CODE = '4F7K9TQ2';
const ORIGIN = 'https://balance.test';
let server: AccountServer;

beforeEach(async () => {
  await resetAll();
  server = new AccountServer('group');
  vi.stubGlobal('fetch', server.fetch);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await resetAll();
});

describe('device codes (D52)', () => {
  it('reads a code from its own kind of link or bare, and nothing else', () => {
    expect(codeInLink('approve', codeLink('approve', CODE, ORIGIN))).toBe(CODE);
    expect(codeInLink('approve', ` ${CODE} `)).toBe(CODE);
    expect(codeInLink('approve', codeLink('pair', CODE, ORIGIN))).toBeNull();
    expect(codeInLink('approve', 'hello')).toBeNull();
    expect(codeInLink('pair', codeLink('pair', CODE, ORIGIN))).toBe(CODE);
    expect(codeInLink('pair', CODE)).toBe(CODE);
    expect(codeInLink('pair', codeLink('approve', CODE, ORIGIN))).toBeNull();
    expect(codeInLink('pair', 'hello')).toBeNull();
  });

  it('reads a typed code with a dash, spaces, lower case and look-alikes', () => {
    expect(codeInLink('pair', '4f7k-9tq2')).toBe(CODE);
    expect(codeInLink('pair', ' 4F7K 9TQ2 ')).toBe(CODE);
    expect(codeInLink('approve', 'O1IL-AAAA')).toBe('0111AAAA');
    expect(codeInLink('pair', '4F7K-9TQ')).toBeNull();
    expect(codeInLink('pair', 'AAAAAAAAAAAAAAAAAAAAAA')).toBeNull();
  });

  it('names the device from its user agent', () => {
    expect(deviceLabel('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Firefox/140.0')).toBe(
      'Firefox on Linux',
    );
    expect(deviceLabel('Mozilla/5.0 (iPhone) AppleWebKit Version/18 Safari/604.1')).toBe(
      'Safari on iOS',
    );
    expect(deviceLabel('Mozilla/5.0 (Windows NT 10.0) Chrome/140 Safari/537 Edg/140')).toBe(
      'Edge on Windows',
    );
    expect(deviceLabel('curl/8')).toBe('A browser');
  });

  /** Offers a device code that the fake server approves on the first wait. */
  async function approvedClaim() {
    const sleep = vi.fn(async () => {
      if (server.deviceCode !== null) server.deviceCode.approved = true;
    });
    const offered = await offerDeviceCode(sleep);
    expect(offered.link).toContain(`#approve=${server.deviceCode?.code ?? ''}`);
    expect(offered.code).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
    const claim = await offered.wait?.(new AbortController().signal);
    expect(sleep).toHaveBeenCalledTimes(1);
    if (claim === undefined || claim === null) throw new Error('Expected an approved claim');
    return claim;
  }

  it('waits until the code is approved, and keeps the session only once the check is confirmed', async () => {
    const claim = await approvedClaim();
    expect(claim.check).toBe(server.deviceCheck);
    // Approved and collected, but not kept until the person says both screens match.
    expect(signedIn.get()).toBe(false);
    expect(await getDb().meta.get('account_session')).toBeUndefined();
    await claim.confirm();
    expect(signedIn.get()).toBe(true);
    expect((await getDb().meta.get('account_session'))?.value).toEqual(expect.any(String));
  });

  it('ends the collected session on the server and keeps nothing when the checks differ', async () => {
    const claim = await approvedClaim();
    expect(server.sessions.size).toBe(1);
    await claim.decline();
    expect(server.sessions.size).toBe(0);
    expect(server.calls).toContain('/accounts/me/sign-out');
    expect(signedIn.get()).toBe(false);
    expect(await getDb().meta.get('account_session')).toBeUndefined();
  });

  it('stops when the code runs out', async () => {
    let now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const offered = await offerDeviceCode(async (ms) => void (now += ms));
    expect(await offered.wait?.(new AbortController().signal)).toBeNull();
    vi.restoreAllMocks();
    expect(signedIn.get()).toBe(false);
    expect(server.calls.filter((c) => c.endsWith('/device-code/claim'))).toHaveLength(100);
  });
});
