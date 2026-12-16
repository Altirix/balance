import { describe, expect, it } from 'vitest';
import { checkProviderRate, providerRateClaim, type RateTable } from '../../src/index';
import {
  body,
  clientEvent,
  expensePayload,
  flatGroup,
  KIND,
  settlementPayload,
  uid,
} from './builders';

/** EUR pivot. 2026-01-10 is a Saturday: its lock is Friday's rate, final once Monday is in. */
const TABLE: RateTable = {
  pivot: 'EUR',
  days: {
    '2026-01-09': { USD: '2' },
    '2026-01-12': { USD: '4' },
  },
};
const SATURDAY = '2026-01-10';

function claim(rate: string, rateDate: string | null, date = SATURDAY) {
  return { date, from: 'USD', to: 'EUR', rate, rateDate };
}

/** A USD expense on Saturday 2026-01-10 with the given rate fields, split by Ana and Ben. */
function usdExpense(ana: string, ben: string, fields: Record<string, unknown>) {
  const rate = Number(fields.rate ?? '0.5');
  return expensePayload(
    200,
    ana,
    [
      [ana, 100],
      [ben, 100],
    ],
    {
      currency: 'USD',
      base_amount: 200 * rate,
      payers: [{ member_id: ana, amount: 200, base_amount: 200 * rate }],
      shares: [
        { member_id: ana, amount: 100, base_amount: 100 * rate },
        { member_id: ben, amount: 100, base_amount: 100 * rate },
      ],
      ...fields,
    },
  );
}

describe('checkProviderRate (security review M3-14, S3)', () => {
  it('takes the final provider rate of the table, compared as an exact decimal', () => {
    expect(checkProviderRate(claim('0.5', '2026-01-09'), TABLE)).toBe('ok');
    expect(checkProviderRate(claim('0.50000', '2026-01-09'), TABLE)).toBe('ok');
    expect(checkProviderRate(claim('0.5', null), TABLE)).toBe('ok');
  });

  it('refuses another rate or another published day with RATE_MISMATCH', () => {
    expect(checkProviderRate(claim('0.6', '2026-01-09'), TABLE)).toBe('RATE_MISMATCH');
    expect(checkProviderRate(claim('0.25', '2026-01-09'), TABLE)).toBe('RATE_MISMATCH');
    expect(checkProviderRate(claim('0.5', SATURDAY), TABLE)).toBe('RATE_MISMATCH');
    expect(checkProviderRate(claim('not a rate', null), TABLE)).toBe('RATE_MISMATCH');
  });

  it('answers RATE_UNAVAILABLE without a final rate for the date', () => {
    const friday = { pivot: 'EUR', days: { '2026-01-09': { USD: '2' } } };
    expect(checkProviderRate(claim('0.5', '2026-01-09'), friday)).toBe('RATE_UNAVAILABLE');
    expect(checkProviderRate(claim('0.5', null, '2025-06-01'), TABLE)).toBe('RATE_UNAVAILABLE');
    const bad = { pivot: 'EUR', days: { '2026-01-09': { USD: '0' }, '2026-01-12': { USD: '4' } } };
    expect(checkProviderRate(claim('0.5', null), bad)).toBe('RATE_UNAVAILABLE');
  });
});

describe('providerRateClaim', () => {
  it('claims for a provider rate in another currency, never for provisional, manual, or base', () => {
    const { log, ana, ben } = flatGroup();
    const id = uid(KIND.entity, 801);
    const created = (fields: Record<string, unknown>) =>
      providerRateClaim(
        log.state,
        clientEvent(log.state, id, body('expense.created', usdExpense(ana, ben, fields))),
      );
    expect(created({ rate: '0.5', rate_source: 'provider', rate_date: '2026-01-09' })).toEqual(
      claim('0.5', '2026-01-09'),
    );
    expect(created({ rate: '0.5', rate_source: 'provisional' })).toBeNull();
    expect(created({ rate: '0.5', rate_source: 'manual' })).toBeNull();
    const base = clientEvent(
      log.state,
      id,
      body(
        'expense.created',
        expensePayload(2, ana, [[ana, 2]], { rate: '1', rate_source: 'provider' }),
      ),
    );
    expect(providerRateClaim(log.state, base)).toBeNull();
    const settlement = clientEvent(
      log.state,
      id,
      body('settlement.created', {
        ...settlementPayload(ben, ana, 200),
        currency: 'USD',
        rate: '0.5',
        rate_source: 'provider',
        base_amount: 100,
      }),
    );
    expect(providerRateClaim(log.state, settlement)).toEqual(claim('0.5', null, '2026-01-20'));
    const old = clientEvent(
      log.state,
      id,
      body('settlement.created', {
        ...settlementPayload(ben, ana, 200),
        currency: 'USD',
        rate: '0.5',
        base_amount: 100,
      }),
    );
    expect(providerRateClaim(log.state, old)).toBeNull();
  });

  it('claims for an update only when it changes the rate, the currency, or the date', () => {
    const { log, ana, ben } = flatGroup();
    const id = uid(KIND.entity, 802);
    const fields = { rate: '0.5', rate_source: 'provider', rate_date: '2026-01-09' };
    log.add(id, body('expense.created', usdExpense(ana, ben, fields)));
    const update = (extra: Record<string, unknown>) =>
      providerRateClaim(
        log.state,
        clientEvent(
          log.state,
          id,
          body('expense.updated', usdExpense(ana, ben, { ...fields, ...extra })),
        ),
      );
    expect(update({ title: 'Taxi' })).toBeNull();
    expect(update({ expense_date: '2026-01-11' })).toEqual(
      claim('0.5', '2026-01-09', '2026-01-11'),
    );
    expect(update({ rate: '0.25' })).toEqual(claim('0.25', '2026-01-09'));
  });

  it('claims for a rate confirmation that applies, with the date of the record', () => {
    const { log, ana, ben } = flatGroup();
    const id = uid(KIND.entity, 803);
    log.add(
      id,
      body('expense.created', usdExpense(ana, ben, { rate: '1', rate_source: 'provisional' })),
    );
    const confirm = (baseVersion: number) =>
      clientEvent(
        log.state,
        id,
        body('expense.rate_confirmed', {
          rate: '0.5',
          rate_date: '2026-01-09',
          base_amount: 100,
          payers: [{ member_id: ana, base_amount: 100 }],
          shares: [
            { member_id: ana, base_amount: 50 },
            { member_id: ben, base_amount: 50 },
          ],
        }),
        { baseVersion },
      );
    expect(providerRateClaim(log.state, confirm(1))).toEqual(claim('0.5', '2026-01-09'));
    // A stale confirmation changes nothing, so it claims nothing.
    expect(providerRateClaim(log.state, confirm(0))).toBeNull();
  });

  it('claims for a settlement rate confirmation that applies', () => {
    const { log, ana, ben } = flatGroup();
    const id = uid(KIND.entity, 804);
    log.add(
      id,
      body('settlement.created', {
        ...settlementPayload(ben, ana, 200),
        currency: 'USD',
        rate: '1',
        rate_source: 'provisional',
        base_amount: 200,
      }),
    );
    const event = clientEvent(
      log.state,
      id,
      body('settlement.rate_confirmed', { rate: '0.5', base_amount: 100 }),
    );
    expect(providerRateClaim(log.state, event)).toEqual(claim('0.5', null, '2026-01-20'));
    log.add(id, body('settlement.rate_confirmed', { rate: '0.5', base_amount: 100 }));
    const again = clientEvent(
      log.state,
      id,
      body('settlement.rate_confirmed', { rate: '0.25', base_amount: 50 }),
    );
    // The record is final now: a second confirmation is a no-op and claims nothing.
    expect(providerRateClaim(log.state, again)).toBeNull();
  });
});
