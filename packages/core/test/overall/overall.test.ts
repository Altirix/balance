import { describe, expect, it } from 'vitest';
import { overallBalance, type RateTable } from '../../src/index';

const TODAY = '2026-12-21';
// 1 EUR = 0.8 GBP = 160 JPY, published on the Friday before.
const RATES: RateTable = { pivot: 'EUR', days: { '2026-12-18': { GBP: '0.8', JPY: '160' } } };
const NO_RATES: RateTable = { pivot: 'EUR', days: {} };

const gbp = (amount: number) => ({ amount, currency: 'GBP' });
const eur = (amount: number) => ({ amount, currency: 'EUR' });
const jpy = (amount: number) => ({ amount, currency: 'JPY' });

describe('overallBalance', () => {
  it('adds balances in one currency without needing a rate', () => {
    expect(overallBalance([gbp(-1600), gbp(2450)], NO_RATES, TODAY)).toEqual(gbp(850));
  });

  it('converts to the currency most balances have', () => {
    expect(overallBalance([eur(4000), gbp(-1600), gbp(2450)], RATES, TODAY)).toEqual(gbp(4050));
  });

  it('uses the first currency when no currency has the most balances', () => {
    expect(overallBalance([eur(-1000), gbp(800)], RATES, TODAY)).toEqual(eur(0));
  });

  it('converts between currencies with different minor units', () => {
    expect(overallBalance([gbp(100), gbp(0), jpy(1600)], RATES, TODAY)).toEqual(gbp(900));
  });

  it('gives no total when a balance has no rate', () => {
    expect(overallBalance([gbp(100), eur(100)], NO_RATES, TODAY)).toBeNull();
  });

  it('needs no rate for a settled balance', () => {
    expect(overallBalance([gbp(100), eur(0)], NO_RATES, TODAY)).toEqual(gbp(100));
  });

  it('gives no total for fewer than two balances', () => {
    expect(overallBalance([gbp(100)], RATES, TODAY)).toBeNull();
  });

  it('gives no total for a currency it does not know', () => {
    expect(overallBalance([gbp(100), { amount: 5, currency: 'ZZZ' }], RATES, TODAY)).toBeNull();
  });
});
