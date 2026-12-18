import { describe, expect, it } from 'vitest';
import { MoneyError, parseMoney } from '../../src/index';

/*
 * parseMoney reads what a member types or pastes (0.6 robustness): an absurdly long number is
 * refused from its digit count, before a BigInt of it, with a short message.
 */

function failure(read: () => unknown): MoneyError {
  try {
    read();
  } catch (error) {
    if (error instanceof MoneyError) return error;
    throw error;
  }
  throw new Error('expected a MoneyError');
}

describe('parseMoney on long input (0.6)', () => {
  it('refuses millions of digits as out of range with a short message', () => {
    const error = failure(() => parseMoney('9'.repeat(3_000_000), 'GBP'));

    expect(error.code).toBe('MONEY_OUT_OF_RANGE');
    expect(error.message.length).toBeLessThan(200);
  });

  it('still reads leading zeros before the amount', () => {
    expect(parseMoney(`${'0'.repeat(40)}12.50`, 'GBP').amount).toBe(1250);
  });

  it('reads the largest amount and refuses one more digit', () => {
    expect(parseMoney('9999999999999', 'JPY').amount).toBe(9_999_999_999_999);
    expect(failure(() => parseMoney('99999999999999', 'JPY')).code).toBe('MONEY_OUT_OF_RANGE');
    expect(failure(() => parseMoney('100000000000.00', 'GBP')).code).toBe('MONEY_OUT_OF_RANGE');
  });
});
