import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  applyPending,
  computeShares,
  convertExpenseLines,
  convertMinor,
  nearestCachedRate,
  planRateConfirmations,
  ProjectionError,
  rateIsFinal,
  validateSettlementRate,
  type ProjectionState,
  type RateTable,
} from '../../src/index';
import {
  body,
  clientEvent,
  expensePayload,
  flatGroup,
  KIND,
  settlementPayload,
  uid,
  type LogBuilder,
} from '../projection/builders';
import { fcParams } from '../support/fc-config';

/** EUR is the pivot and the group base currency (flatGroup). USD per 1 EUR by day. */
const TABLE: RateTable = {
  pivot: 'EUR',
  days: {
    '2026-01-08': { USD: '1.1', GBP: '0.85' },
    '2026-01-09': { USD: '1.2', GBP: '0.86' },
    '2026-01-12': { USD: '1.25', GBP: '0.87' },
  },
};

function rejectionOf(fn: () => unknown): ProjectionError {
  try {
    fn();
  } catch (error) {
    if (error instanceof ProjectionError) return error;
    throw error;
  }
  throw new Error('expected a ProjectionError');
}

/** A USD expense whose base values follow from `rate`. */
function usdExpense(
  ana: string,
  ben: string,
  amount: number,
  rate: string,
  rateSource: string,
  extra: Record<string, unknown> = {},
) {
  const split = {
    method: 'equal' as const,
    inputs: { participants: [{ member_id: ana }, { member_id: ben }] },
  };
  const shares = computeShares(amount, split as never, { memberIds: [ana, ben] });
  const converted = convertExpenseLines({
    amount,
    currency: 'USD',
    baseCurrency: 'EUR',
    rate,
    payers: [{ member_id: ana, amount }],
    shares,
  });
  return expensePayload(amount, ana, [], {
    currency: 'USD',
    rate,
    rate_source: rateSource,
    split,
    base_amount: converted.base_amount,
    payers: converted.payers,
    shares: converted.shares,
    ...extra,
  });
}

function usdSettlement(from: string, to: string, amount: number, rate: string, source: string) {
  return {
    ...settlementPayload(from, to, amount),
    currency: 'USD',
    rate,
    rate_source: source,
    base_amount: convertMinor(amount, rate, 'USD', 'EUR'),
    settled_date: '2026-01-10',
  };
}

/** Applies planned bodies as pushed client events and returns the new state. */
function applyPlan(log: LogBuilder, state: ProjectionState = log.state): ProjectionState {
  const plan = planRateConfirmations(state, TABLE);
  for (const p of plan) {
    log.add(p.entity_id, body(p.type, p.payload), { baseVersion: p.base_version });
  }
  return log.state;
}

describe('settlement rate check (section 5.1)', () => {
  it('accepts a same-currency settlement and a foreign one at its rate', () => {
    const { log, ana, ben } = flatGroup();
    log.add(uid(KIND.entity, 1), body('settlement.created', settlementPayload(ben, ana, 500)));
    const id = uid(KIND.entity, 2);
    log.add(id, body('settlement.created', usdSettlement(ben, ana, 1000, '0.8', 'provider')));
    expect(log.state.settlements[id]?.data.base_amount).toBe(800);
  });

  it('rejects a foreign settlement whose base amount does not follow from the rate', () => {
    const { log, ana, ben } = flatGroup();
    const bad = { ...usdSettlement(ben, ana, 1000, '0.8', 'provider'), base_amount: 801 };
    const err = rejectionOf(() => log.add(uid(KIND.entity, 3), body('settlement.created', bad)));
    expect(err.code).toBe('INVARIANT_VIOLATION');
    expect(err.violations.map((v) => v.invariant)).toEqual(['BASE_MATCHES_RATE']);
  });

  it('rejects a rate other than 1 in the base currency, and an update that breaks the rule', () => {
    const { log, ana, ben } = flatGroup();
    const id = uid(KIND.entity, 4);
    const odd = { ...settlementPayload(ben, ana, 500), rate: '2' };
    expect(rejectionOf(() => log.add(id, body('settlement.created', odd))).violations).toEqual([
      { invariant: 'BASE_MATCHES_RATE', message: 'rate between equal currencies is not 1' },
    ]);
    log.add(id, body('settlement.created', usdSettlement(ben, ana, 1000, '0.8', 'manual')));
    const broken = { ...usdSettlement(ben, ana, 1000, '0.8', 'manual'), rate: '0.9' };
    expect(rejectionOf(() => log.add(id, body('settlement.updated', broken))).code).toBe(
      'INVARIANT_VIOLATION',
    );
  });

  it('validateSettlementRate skips unknown currencies (I11 reports them)', () => {
    expect(
      validateSettlementRate({ amount: 5, currency: 'QQQ', rate: '3', base_amount: 1 }, 'EUR'),
    ).toEqual([]);
  });
});

describe('rate date (section 4.1)', () => {
  it('keeps old events without a rate date valid and carries it through a confirmation', () => {
    const { log, ana, ben } = flatGroup();
    const id = uid(KIND.entity, 10);
    log.add(id, body('expense.created', usdExpense(ana, ben, 10000, '0.8', 'provisional')));
    expect(log.state.expenses[id]?.data.rate_date).toBeUndefined();
    const state = applyPlan(log);
    expect(state.expenses[id]?.data).toMatchObject({
      rate_source: 'provider',
      rate_date: '2026-01-09',
    });
  });

  it('drops a stale provisional rate date when the confirmation names none', () => {
    const { log, ana, ben } = flatGroup();
    const id = uid(KIND.entity, 11);
    const payload = usdExpense(ana, ben, 10000, '0.8', 'provisional', { rate_date: '2026-01-05' });
    log.add(id, body('expense.created', payload));
    const confirm = {
      rate: '0.8',
      base_amount: 8000,
      payers: [{ member_id: ana, base_amount: 8000 }],
      shares: [
        { member_id: ana, base_amount: 4000 },
        { member_id: ben, base_amount: 4000 },
      ],
    };
    log.add(id, body('expense.rate_confirmed', confirm));
    expect(log.state.expenses[id]?.data.rate_date).toBeUndefined();
    expect(log.state.expenses[id]?.data.rate_source).toBe('provider');
  });
});

describe('I13 in core: one expense for each recurring bill and run date', () => {
  const bill = uid(KIND.entity, 900);
  const run = { recurring_bill_id: bill, occurrence_date: '2026-01-10' };

  it('rejects a second expense.created for the same bill and date', () => {
    const { log, ana, ben } = flatGroup();
    const lines: [string, number][] = [
      [ana, 50],
      [ben, 50],
    ];
    log.add(uid(KIND.entity, 20), body('expense.created', expensePayload(100, ana, lines, run)));
    expect(Object.values(log.state.occurrences)).toEqual([uid(KIND.entity, 20)]);
    const err = rejectionOf(() =>
      log.add(uid(KIND.entity, 21), body('expense.created', expensePayload(100, ana, lines, run))),
    );
    expect(err.code).toBe('INVARIANT_VIOLATION');
    expect(err.violations.map((v) => v.invariant)).toEqual(['I13']);
    // Another date of the same bill is fine.
    const next = { ...run, occurrence_date: '2026-02-10' };
    log.add(uid(KIND.entity, 22), body('expense.created', expensePayload(100, ana, lines, next)));
  });

  it('keeps the claim after a delete, as the server table does', () => {
    const { log, ana, ben } = flatGroup();
    const lines: [string, number][] = [
      [ana, 50],
      [ben, 50],
    ];
    const first = uid(KIND.entity, 23);
    log.add(first, body('expense.created', expensePayload(100, ana, lines, run)));
    log.add(first, body('expense.deleted'));
    expect(
      rejectionOf(() =>
        log.add(
          uid(KIND.entity, 24),
          body('expense.created', expensePayload(100, ana, lines, run)),
        ),
      ).violations[0]?.invariant,
    ).toBe('I13');
  });

  it('a failed pending event leaves no claim, and two pending twins keep only the first', () => {
    const { log, ana, ben } = flatGroup();
    const lines: [string, number][] = [
      [ana, 50],
      [ben, 50],
    ];
    const first = clientEvent(
      log.state,
      uid(KIND.entity, 25),
      body('expense.created', expensePayload(100, ana, lines, run)),
    );
    const twin = clientEvent(
      log.state,
      uid(KIND.entity, 26),
      body('expense.created', expensePayload(100, ana, lines, run)),
    );
    const view = applyPending(log.state, [first, twin]);
    expect(view.applied).toEqual([first.id]);
    expect(view.failed.map((f) => f.error.violations[0]?.invariant)).toEqual(['I13']);
    expect(log.state.occurrences).toEqual({});
  });
});

describe('rateIsFinal and nearestCachedRate (D12, D13)', () => {
  it('is final when a day on or after the date publishes both currencies', () => {
    expect(rateIsFinal(TABLE, '2026-01-09', 'USD', 'EUR')).toBe(true);
    // Saturday: Monday 12 is published, so the Friday rate is the final rate.
    expect(rateIsFinal(TABLE, '2026-01-10', 'USD', 'EUR')).toBe(true);
    // Today before publication: not final yet.
    expect(rateIsFinal(TABLE, '2026-01-13', 'USD', 'EUR')).toBe(false);
    expect(rateIsFinal(TABLE, '2026-01-13', 'EUR', 'EUR')).toBe(true);
    expect(rateIsFinal(TABLE, '2026-01-09', 'JPY', 'EUR')).toBe(false);
  });

  it('picks the latest day on or before the date, else the earliest later day', () => {
    expect(nearestCachedRate(TABLE, '2026-01-20', 'USD', 'EUR')).toEqual({
      rate: '0.8',
      rateDate: '2026-01-12',
    });
    expect(nearestCachedRate(TABLE, '2026-01-01', 'GBP', 'EUR')?.rateDate).toBe('2026-01-08');
    expect(nearestCachedRate(TABLE, '2026-01-10', 'USD', 'GBP')).toEqual({
      rate: '0.7166666667',
      rateDate: '2026-01-09',
    });
    expect(nearestCachedRate(TABLE, '2026-01-10', 'JPY', 'EUR')).toBeNull();
    expect(nearestCachedRate(TABLE, '2026-01-10', 'EUR', 'EUR')).toEqual({
      rate: '1',
      rateDate: '2026-01-10',
    });
  });
});

describe('planRateConfirmations (section 4.5)', () => {
  it('replaces a provisional rate with the provider rate of the date', () => {
    const { log, ana, ben } = flatGroup();
    const id = uid(KIND.entity, 30);
    // Offline on 10 January (Saturday) with a cached 0.8. The final rate is Friday's 1/1.2.
    log.add(id, body('expense.created', usdExpense(ana, ben, 10001, '0.8', 'provisional')));
    const [plan, ...rest] = planRateConfirmations(log.state, TABLE);
    expect(rest).toEqual([]);
    expect(plan).toEqual({
      type: 'expense.rate_confirmed',
      entity_type: 'expense',
      entity_id: id,
      base_version: 1,
      payload: {
        rate: '0.8333333333',
        rate_date: '2026-01-09',
        base_amount: 8334,
        payers: [{ member_id: ana, base_amount: 8334 }],
        shares: [
          { member_id: ana, base_amount: 4167 },
          { member_id: ben, base_amount: 4167 },
        ],
      },
    });
    const before = log.state.expenses[id]?.data;
    const after = applyPlan(log).expenses[id]?.data;
    expect(after?.amount).toBe(before?.amount);
    expect(after?.payers.map((p) => p.amount)).toEqual(before?.payers.map((p) => p.amount));
    expect(after?.shares.map((s) => s.amount)).toEqual(before?.shares.map((s) => s.amount));
    expect(after).toMatchObject({ rate_source: 'provider', base_amount: 8334 });
    expect(planRateConfirmations(log.state, TABLE)).toEqual([]);
  });

  it('confirms the source only when the rate is equal by value', () => {
    const { log, ana, ben } = flatGroup();
    const id = uid(KIND.entity, 31);
    log.add(id, body('expense.created', usdExpense(ana, ben, 999, '0.80', 'provisional')));
    const before = log.state.expenses[id]?.data;
    const [plan] = planRateConfirmations(
      { ...log.state },
      { pivot: 'EUR', days: { '2026-01-10': { USD: '1.25' } } },
    );
    expect(plan?.payload.rate).toBe('0.80');
    expect(plan?.payload.base_amount).toBe(before?.base_amount);
  });

  it('never replaces manual or provider rates, and skips deleted records', () => {
    const { log, ana, ben } = flatGroup();
    log.add(
      uid(KIND.entity, 32),
      body('expense.created', usdExpense(ana, ben, 100, '0.7', 'manual')),
    );
    log.add(
      uid(KIND.entity, 33),
      body('expense.created', usdExpense(ana, ben, 100, '0.7', 'provider')),
    );
    const gone = uid(KIND.entity, 34);
    log.add(gone, body('expense.created', usdExpense(ana, ben, 100, '0.7', 'provisional')));
    log.add(gone, body('expense.deleted'));
    expect(planRateConfirmations(log.state, TABLE)).toEqual([]);
    // Restored later: the next plan confirms it.
    log.add(gone, body('expense.restored'));
    expect(planRateConfirmations(log.state, TABLE).map((p) => p.entity_id)).toEqual([gone]);
  });

  it('plans nothing while the provider has no final rate for the date', () => {
    const { log, ana, ben } = flatGroup();
    const today = { expense_date: '2026-01-13' };
    log.add(
      uid(KIND.entity, 35),
      body('expense.created', usdExpense(ana, ben, 100, '0.8', 'provisional', today)),
    );
    expect(planRateConfirmations(log.state, TABLE)).toEqual([]);
    expect(planRateConfirmations(log.state, { pivot: 'EUR', days: {} })).toEqual([]);
  });

  it('confirms a provisional settlement', () => {
    const { log, ana, ben } = flatGroup();
    const id = uid(KIND.entity, 36);
    log.add(id, body('settlement.created', usdSettlement(ben, ana, 1200, '0.8', 'provisional')));
    const plan = planRateConfirmations(log.state, TABLE);
    expect(plan).toEqual([
      {
        type: 'settlement.rate_confirmed',
        entity_type: 'settlement',
        entity_id: id,
        base_version: 1,
        payload: { rate: '0.8333333333', rate_date: '2026-01-09', base_amount: 1000 },
      },
    ]);
    const state = applyPlan(log);
    expect(state.settlements[id]?.data).toMatchObject({
      amount: 1200,
      rate_source: 'provider',
      base_amount: 1000,
    });
    expect(planRateConfirmations(state, TABLE)).toEqual([]);
  });

  it('a second confirmation of the same record (another device) changes nothing', () => {
    const { log, ana, ben } = flatGroup();
    const id = uid(KIND.entity, 37);
    log.add(id, body('expense.created', usdExpense(ana, ben, 5000, '0.8', 'provisional')));
    const [plan] = planRateConfirmations(log.state, TABLE);
    if (plan === undefined) throw new Error('no plan');
    log.add(id, body(plan.type, plan.payload), { baseVersion: plan.base_version });
    const confirmed = log.state.expenses[id]?.data;
    const twin = log.add(id, body(plan.type, plan.payload), { baseVersion: plan.base_version });
    expect(twin.conflict).toBe(false);
    expect(log.state.expenses[id]?.data).toEqual(confirmed);
  });
});

describe('planRateConfirmations properties', () => {
  const rateText = fc
    .tuple(fc.integer({ min: 1, max: 99_999 }), fc.integer({ min: 0, max: 5 }))
    .map(([m, s]) => {
      const digits = String(m).padStart(s + 1, '0');
      return s === 0 ? digits : `${digits.slice(0, -s)}.${digits.slice(-s)}`;
    });

  it('keeps original amounts, base lines sum to base_amount, manual stays, plan is idempotent', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 10_000_000 }),
        fc.boolean(),
        rateText,
        rateText,
        fc.constantFrom('provisional', 'manual', 'provider'),
        (abs, refund, provisional, published, source) => {
          const amount = refund ? -abs : abs;
          const { log, ana, ben } = flatGroup();
          const id = uid(KIND.entity, 50);
          let payload;
          try {
            payload = usdExpense(ana, ben, amount, provisional, source);
          } catch {
            return; // Rate out of range or the amount does not convert.
          }
          try {
            log.add(id, body('expense.created', payload));
          } catch {
            return;
          }
          const table: RateTable = { pivot: 'EUR', days: { '2026-01-10': { USD: published } } };
          const before = log.state.expenses[id]?.data;
          const plan = planRateConfirmations(log.state, table);
          if (source !== 'provisional') {
            expect(plan).toEqual([]);
            return;
          }
          for (const p of plan) {
            log.add(p.entity_id, body(p.type, p.payload), { baseVersion: p.base_version });
          }
          const after = log.state.expenses[id]?.data;
          expect(after?.amount).toBe(before?.amount);
          expect(after?.currency).toBe(before?.currency);
          expect(after?.payers.map((l) => l.amount)).toEqual(before?.payers.map((l) => l.amount));
          expect(after?.shares.map((l) => l.amount)).toEqual(before?.shares.map((l) => l.amount));
          const sum = (xs: readonly { base_amount: number }[] = []) =>
            xs.reduce((a, l) => a + l.base_amount, 0);
          expect(sum(after?.payers)).toBe(after?.base_amount);
          expect(sum(after?.shares)).toBe(after?.base_amount);
          if (plan.length === 1) expect(after?.rate_source).toBe('provider');
          expect(planRateConfirmations(log.state, table)).toEqual([]);
        },
      ),
      fcParams(),
    );
  });
});
