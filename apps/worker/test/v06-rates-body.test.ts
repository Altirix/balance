import { describe, expect, it } from 'vitest';
import { createFrankfurterProvider } from '../src/rates/frankfurter';
import { RateProviderError } from '../src/rates/provider';
import { fakeFetch } from './rates-fixtures';

describe('rate answer body that is not UTF-8 (v06)', () => {
  it('is refused as BAD_RESPONSE at once, not retried as a network fault', async () => {
    // Arrange: a lone continuation byte is never valid UTF-8.
    const bytes = new Uint8Array([0x5b, 0x80, 0x5d]);
    const { fetch, calls } = fakeFetch(
      () => new Response(bytes, { status: 200, headers: { 'content-type': 'application/json' } }),
    );
    const provider = createFrankfurterProvider({
      url: 'https://rates.test/v2',
      fetch,
      now: () => new Date('2026-12-04T17:00:00Z'),
      sleep: () => Promise.resolve(),
    });

    // Act
    const error = await provider.fetchRates('latest').catch((err: unknown) => err);

    // Assert
    expect(error).toBeInstanceOf(RateProviderError);
    expect((error as RateProviderError).code).toBe('BAD_RESPONSE');
    expect(calls).toHaveLength(1);
  });
});
