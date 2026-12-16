import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flipRateDirection, useRateDirection } from '../src/features/currency/rate-direction';
import { invertedRateText, ratePair, shortRate } from '../src/features/currency/rate-text';

const RATE = { status: 'ready', rate: '0.8', source: 'provider', rateDate: null } as const;

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.removeItem('balance:rate-direction');
});

describe('rate direction', () => {
  it('reads group first by default and flips both ways, kept on the device', () => {
    const { result } = renderHook(() => useRateDirection());
    expect(result.current).toBe('group-first');
    act(() => flipRateDirection());
    expect(result.current).toBe('foreign-first');
    expect(window.localStorage.getItem('balance:rate-direction')).toBe('foreign-first');
    act(() => flipRateDirection());
    expect(result.current).toBe('group-first');
  });

  it('still flips for this visit when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const { result } = renderHook(() => useRateDirection());
    act(() => flipRateDirection());
    expect(result.current).toBe('foreign-first');
    act(() => flipRateDirection());
    expect(result.current).toBe('group-first');
  });

  it('falls back to group first when storage cannot be read', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const { result } = renderHook(() => useRateDirection());
    expect(result.current).toBe('group-first');
  });
});

describe('rate pair', () => {
  it('pins the group currency to 1, or reads foreign first', () => {
    expect(ratePair(RATE, 'EUR', 'GBP')).toBe('1 GBP = 1.25 EUR');
    expect(ratePair(RATE, 'EUR', 'GBP', 'foreign-first')).toBe('1 EUR = 0.8 GBP');
  });

  it('shows a rate it cannot invert as it is', () => {
    expect(ratePair({ ...RATE, rate: 'x' }, 'EUR', 'GBP')).toBe('1 EUR = x GBP');
    expect(invertedRateText('')).toBeNull();
    expect(shortRate('x')).toBe('x');
  });
});
