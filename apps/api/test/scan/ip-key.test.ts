import { describe, expect, it } from 'vitest';
import { scanIpKey } from '../../src/scan/ip-key';
import { normalizeIp } from '../../src/security/rate-limit';

const key = (ip: string): string => scanIpKey(normalizeIp(ip) ?? 'none');

describe('scanIpKey (M5 review, U2)', () => {
  it('keys IPv6 by /56 for the scan', () => {
    // 256 /64 networks of one /56 are one key.
    expect(key('2001:db8:1:200::1')).toBe('2001:db8:1:200::/56');
    expect(key('2001:db8:1:2ff:ffff::9')).toBe('2001:db8:1:200::/56');
    expect(key('2001:0db8:0001:02AB::1')).toBe('2001:db8:1:200::/56');
    expect(key('2001:db8:1:2::1')).toBe('2001:db8:1:0::/56');
    expect(key('2001:db8:1:ff::1')).toBe('2001:db8:1:0::/56');
    // The next /56 is another key.
    expect(key('2001:db8:1:300::1')).not.toBe(key('2001:db8:1:200::1'));
    expect(key('::1')).toBe('0:0:0:0::/56');
  });

  it('keeps IPv4 and the unknown key as they are', () => {
    expect(key('198.51.100.7')).toBe('198.51.100.7');
    expect(key('::ffff:198.51.100.7')).toBe('198.51.100.7');
    expect(scanIpKey('unknown')).toBe('unknown');
  });
});
