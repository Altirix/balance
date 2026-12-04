import { describe, expect, it } from 'vitest';
import { CurrencyCode, IsoDate, MAX_MINOR_AMOUNT, MinorAmount, Rate, TimeZone } from '../src/index';

describe('primitives', () => {
  it('checks currency codes', () => {
    expect(CurrencyCode.safeParse('JPY').success).toBe(true);
    expect(CurrencyCode.safeParse('JP').success).toBe(false);
  });

  it('checks minor amounts', () => {
    expect(MinorAmount.safeParse(-MAX_MINOR_AMOUNT).success).toBe(true);
    expect(MinorAmount.safeParse(MAX_MINOR_AMOUNT + 1).success).toBe(false);
    expect(MinorAmount.safeParse(1.5).success).toBe(false);
  });

  it('checks rates as decimal strings', () => {
    for (const ok of ['1', '0.8571', '1.166725003', '0.005276084949', '162.45', '1.50']) {
      expect(Rate.safeParse(ok).success, ok).toBe(true);
    }
    for (const bad of ['0', '0.000', '-1', '1e3', '.5', '01', '12345678901', '1.1234567891', '']) {
      expect(Rate.safeParse(bad).success, bad).toBe(false);
    }
  });

  it('checks dates and time zones', () => {
    expect(IsoDate.safeParse('2027-02-29').success).toBe(false);
    expect(IsoDate.safeParse('2028-02-29').success).toBe(true);
    expect(TimeZone.safeParse('America/Argentina/Buenos_Aires').success).toBe(true);
    expect(TimeZone.safeParse('Berlin time').success).toBe(false);
  });
});
