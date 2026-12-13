import { describe, expect, it, vi } from 'vitest';
import { DEVICE_CODE_WAITING } from '@balance/schema';
import {
  buildApproveLink,
  deviceLabel,
  matchCode,
  parseApproveLink,
  waitForApproval,
} from '../src/features/account/device-code';
import { buildPairLink, parsePairLink } from '../src/features/account/pending';

const claim = vi.fn();
const keep = vi.fn(async () => undefined);

vi.mock('../src/api/accounts', () => ({
  claimDeviceCodeCall: (input: unknown) => claim(input),
  startDeviceCodeCall: async () => ({}),
}));
vi.mock('../src/features/account/session', () => ({ keepSession: () => keep() }));

const CODE = 'AAAAAAAAAAAAAAAAAAAAAA';
const ORIGIN = 'https://balance.test';

describe('device codes (D52)', () => {
  it('reads a code from a link or bare, and nothing else', () => {
    expect(parseApproveLink(buildApproveLink(CODE, ORIGIN))).toBe(CODE);
    expect(parseApproveLink(` ${CODE} `)).toBe(CODE);
    expect(parseApproveLink(buildPairLink(CODE, ORIGIN))).toBeNull();
    expect(parseApproveLink('hello')).toBeNull();
    expect(parsePairLink(buildPairLink(CODE, ORIGIN))).toBe(CODE);
    expect(parsePairLink(CODE)).toBe(CODE);
    expect(parsePairLink(buildApproveLink(CODE, ORIGIN))).toBeNull();
    expect(parsePairLink('hello')).toBeNull();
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
    claim.mockReset();
    keep.mockClear();
    claim.mockResolvedValueOnce(DEVICE_CODE_WAITING).mockResolvedValueOnce({ account_id: 'x' });
    const sleep = vi.fn(async () => undefined);
    const offered = { code: CODE, secret: CODE, until: Date.now() + 60_000 };
    const signal = new AbortController().signal;
    expect(await waitForApproval(offered, { signal, sleep })).toEqual({ account_id: 'x' });
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(keep).toHaveBeenCalledTimes(1);
  });

  it('stops when the code runs out', async () => {
    claim.mockReset();
    claim.mockResolvedValue(DEVICE_CODE_WAITING);
    let now = 0;
    const offered = { code: CODE, secret: CODE, until: 10_000 };
    const result = await waitForApproval(offered, {
      signal: new AbortController().signal,
      now: () => now,
      sleep: async (ms) => void (now += ms),
    });
    expect(result).toBeNull();
    expect(claim).toHaveBeenCalledTimes(4);
  });
});
