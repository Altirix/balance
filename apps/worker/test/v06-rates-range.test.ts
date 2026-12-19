import { describe, expect, it } from 'vitest';
import { lockRate } from '@balance/core';
import { createFrankfurterProvider } from '../src/rates/frankfurter';
import { dayBody, FIXTURE_CODES, fakeFetch, json } from './rates-fixtures';

const DAY = '2026-12-03';
/** A quote of the fixture day, so a dropped rate leaves one currency fewer. */
const QUOTE = FIXTURE_CODES[0] as string;
const OTHER = FIXTURE_CODES[1] as string;

function providerAnswering(body: string) {
  const { fetch } = fakeFetch(() => json(body));
  return createFrankfurterProvider({
    url: 'https://rates.test/v2',
    fetch,
    now: () => new Date('2026-12-04T17:00:00Z'),
    sleep: () => Promise.resolve(),
  });
}

describe('rate range of a provider answer (v06)', () => {
  it.each([
    ['too large', '12345678901'],
    ['too large in exponent form', '1.5e10'],
    ['too small', '0.00000000001'],
    ['too small in exponent form', '9.9e-11'],
  ])('drops a rate that core cannot use: %s', async (_label, text) => {
    // Arrange
    const provider = providerAnswering(dayBody(DAY, { [QUOTE]: text }));

    // Act
    const snapshot = await provider.fetchRates(DAY);

    // Assert
    expect(snapshot.rates[QUOTE]).toBeUndefined();
    expect(Object.keys(snapshot.rates)).toHaveLength(FIXTURE_CODES.length - 1);
  });

  it.each([
    ['the smallest usable rate', '0.0000000001'],
    ['the largest usable rate', '9999999999'],
    ['a small rate in exponent form', '1e-10'],
  ])('keeps %s', async (_label, text) => {
    const provider = providerAnswering(dayBody(DAY, { [QUOTE]: text }));

    const snapshot = await provider.fetchRates(DAY);

    expect(snapshot.rates[QUOTE]).toBeDefined();
  });

  it('every kept rate can be locked by core, so a stored day never blocks a bill', async () => {
    const extremes = { [QUOTE]: '1e15', [OTHER]: '0.000000000001' };
    const provider = providerAnswering(dayBody(DAY, extremes));

    const snapshot = await provider.fetchRates(DAY);
    const table = { pivot: 'EUR', days: { [DAY]: snapshot.rates } };

    for (const quote of Object.keys(snapshot.rates)) {
      const lock = lockRate({ table, expenseDate: DAY, from: quote, to: 'EUR' });
      expect(lock.status, quote).toBe('locked');
    }
  });
});
