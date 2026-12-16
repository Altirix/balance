import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  codeInLink,
  codeLink,
  deviceLabel,
  matchCode,
  offerDeviceCode,
} from '../src/features/account/account';
import { signedIn } from '../src/features/account/session';
import { AccountServer } from './account-fake-server';
import { resetAll } from './helpers';

const CODE = 'AAAAAAAAAAAAAAAAAAAAAA';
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

  it('derives a stable 4-symbol match code', async () => {
    const one = await matchCode(CODE);
    expect(one).toMatch(/^[0-9A-Z]{4}$/);
    expect(await matchCode(CODE)).toBe(one);
    expect(await matchCode('BBBBBBBBBBBBBBBBBBBBBB')).not.toBe(one);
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

  it('waits until the code is approved, then keeps the session', async () => {
    const sleep = vi.fn(async () => {
      if (server.deviceCode !== null) server.deviceCode.approved = true;
    });
    const offered = await offerDeviceCode(sleep);
    expect(offered.link).toContain(`#approve=${server.deviceCode?.code ?? ''}`);
    expect(offered.match).toBe(await matchCode(server.deviceCode?.code ?? ''));
    await offered.wait?.(new AbortController().signal);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(signedIn.get()).toBe(true);
  });

  it('stops when the code runs out', async () => {
    let now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const offered = await offerDeviceCode(async (ms) => void (now += ms));
    await offered.wait?.(new AbortController().signal);
    vi.restoreAllMocks();
    expect(signedIn.get()).toBe(false);
    expect(server.calls.filter((c) => c.endsWith('/device-code/claim'))).toHaveLength(100);
  });
});
