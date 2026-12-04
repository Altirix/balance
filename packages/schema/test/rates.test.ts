import { describe, expect, it } from 'vitest';
import { MAX_RATES_RANGE_DAYS, RatesQuery, RatesResponse } from '../src/index';

describe('RatesQuery', () => {
  it('accepts a range of one day up to the maximum, both ends included', () => {
    expect(RatesQuery.safeParse({ from: '2026-12-01', to: '2026-12-01' }).success).toBe(true);
    expect(RatesQuery.safeParse({ from: '2026-01-01', to: '2026-04-30' }).success).toBe(true);
    expect(RatesQuery.safeParse({ from: '2026-01-01', to: '2026-05-01' }).success).toBe(false);
    expect(MAX_RATES_RANGE_DAYS).toBe(120);
  });

  it('rejects a reversed range, bad dates, and extra keys', () => {
    expect(RatesQuery.safeParse({ from: '2026-12-02', to: '2026-12-01' }).success).toBe(false);
    expect(RatesQuery.safeParse({ from: '2026-12-01' }).success).toBe(false);
    expect(RatesQuery.safeParse({ from: '2026-02-30', to: '2026-03-01' }).success).toBe(false);
    expect(
      RatesQuery.safeParse({ from: '2026-12-01', to: '2026-12-02', base: 'USD' }).success,
    ).toBe(false);
  });
});

describe('RatesResponse', () => {
  const ok = {
    base: 'EUR',
    source: 'frankfurter',
    from: '2026-12-01',
    to: '2026-12-04',
    rates: { '2026-12-01': { USD: '1.10', JPY: '123456.7890' } },
  };

  it('accepts decimal strings and keeps their text', () => {
    expect(RatesResponse.parse(ok).rates['2026-12-01']?.USD).toBe('1.10');
  });

  it('rejects numbers, exponents, zero, and bad codes or dates', () => {
    const day = (rates: unknown) => ({ ...ok, rates: { '2026-12-01': rates } });
    expect(RatesResponse.safeParse(day({ USD: 1.1 })).success).toBe(false);
    expect(RatesResponse.safeParse(day({ USD: '1e-7' })).success).toBe(false);
    expect(RatesResponse.safeParse(day({ USD: '0' })).success).toBe(false);
    expect(RatesResponse.safeParse(day({ usd: '1.1' })).success).toBe(false);
    expect(RatesResponse.safeParse({ ...ok, rates: { today: { USD: '1.1' } } }).success).toBe(
      false,
    );
  });
});
