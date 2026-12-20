import {
  convertMinor,
  validateExpenseInvariants,
  validateSettlementRate,
  type ExpenseRecord,
  type ProjectionState,
  type SettlementRecord,
} from '@balance/core';
import { ClientEvent, COMMON_CURRENCIES, CURRENCIES, newId } from '@balance/schema';
import { beforeEach, describe, expect, it } from 'vitest';
import { diffLines, createdLines } from '../src/features/activity/lines';
import {
  amountToInputText,
  COMMON_CHOICES,
  currencyName,
  currencyPrefix,
  formatAmount,
  formatWithBase,
  searchCurrencies,
} from '../src/components/money';
import { loadLastCurrency, saveLastCurrency } from '../src/features/currency/last';
import {
  baseTotalOf,
  rateErrorMessage,
  rateLine,
  invertedRateText,
  shortRate,
  rateTextForCore,
} from '../src/components/rate-text';
import {
  buildExpensePayload,
  chooseDraftRate,
  newExpenseDraft,
  type ReadyRate,
} from '../src/features/expenses/form';
import { settlementChange } from '../src/features/settlements/actions';
import { eventOf } from '../src/group/events';
import { en } from '../src/i18n/en';

const MEMBERS = ['0190aaaa-0000-7000-8000-00000000000a', '0190aaaa-0000-7000-8000-00000000000b'];
const EUR_RATE: ReadyRate = {
  status: 'ready',
  rate: '0.8612',
  source: 'provider',
  rateDate: '2026-12-03',
};

function foreignExpense(amount: string, currency: string, rate: ReadyRate, base = 'GBP') {
  const draft = {
    ...newExpenseDraft({ date: '2026-12-03', payerId: MEMBERS[0]!, participantIds: MEMBERS }),
    title: 'Dinner',
    amount,
  };
  return buildExpensePayload(draft, {
    currency,
    groupMemberIds: MEMBERS,
    foreign: { baseCurrency: base, rate },
  });
}

describe('money formatter', () => {
  it('knows the minor units: JPY has 0 decimals, GBP\u202f2, KWD\u202f3', () => {
    expect(formatAmount(4800, 'JPY')).toBe('¥\u202f4,800');
    expect(formatAmount(123456, 'GBP')).toBe('£\u202f1,234.56');
    expect(formatAmount(12345, 'KWD')).toBe('KD\u202f12.345');
    expect(formatAmount(-1250, 'EUR')).toBe('-€\u202f12.50');
    expect(amountToInputText(12345, 'KWD')).toBe('12.345');
    expect(amountToInputText(4800, 'JPY')).toBe('4800');
  });

  it('puts a narrow space after every symbol, and falls back to the code', () => {
    expect(currencyPrefix('CHF')).toBe('CHF\u202f');
    expect(currencyPrefix('GBP')).toBe('£\u202f');
    // Core knows these codes, the picker list does not: the plain code shows.
    const unlisted = ['BOV', 'CHE'].filter((code) => !CURRENCIES.some((c) => c.code === code));
    expect(unlisted.length).toBeGreaterThan(0);
    expect(formatAmount(1050, unlisted[0]!)).toBe(`${unlisted[0]}\u202f10.50`);
    expect(currencyName(unlisted[0]!)).toBe(unlisted[0]);
  });

  it('shows a code that core does not know as a plain integer', () => {
    expect(formatAmount(1050, 'ZZZ')).toBe('ZZZ\u202f1050');
  });

  it('shows the original and the base amount where they differ', () => {
    expect(formatWithBase(4000, 'EUR', 3445, 'GBP')).toBe('€\u202f40.00 (£\u202f34.45)');
    expect(formatWithBase(4000, 'GBP', 4000, 'GBP')).toBe('£\u202f40.00');
    expect(formatWithBase(4800, 'JPY', 2533, 'GBP')).toBe('¥\u202f4,800 (£\u202f25.33)');
  });

  it('uses the codes when two currencies share a symbol', () => {
    expect(formatWithBase(4000, 'AUD', 2610, 'USD')).toBe('AUD\u202f40.00 (USD\u202f26.10)');
  });
});

describe('currency list and search', () => {
  it('lists the common currencies first, in the order of the seed list', () => {
    expect(COMMON_CHOICES.map((c) => c.code)).toEqual([...COMMON_CURRENCIES]);
    const all = searchCurrencies('');
    expect(all.filtered).toBe(false);
    expect(all.common[0]?.code).toBe('GBP');
    expect(all.common.length + all.others.length).toBe(CURRENCIES.length);
  });

  it('searches by code, by name, and by symbol', () => {
    expect(searchCurrencies('eur').others[0]?.code).toBe('EUR');
    expect(searchCurrencies('  yen ').others.map((c) => c.code)).toContain('JPY');
    expect(searchCurrencies('dinar').others.map((c) => c.code)).toEqual(
      expect.arrayContaining(['KWD', 'BHD']),
    );
    expect(searchCurrencies('€').others.map((c) => c.code)).toContain('EUR');
    expect(searchCurrencies('qqqq').others).toEqual([]);
  });

  it('remembers the last currency for each group on this device', () => {
    window.localStorage.clear();
    expect(loadLastCurrency('g1')).toBeNull();
    saveLastCurrency('g1', 'JPY');
    saveLastCurrency('g2', 'EUR');
    expect(loadLastCurrency('g1')).toBe('JPY');
    expect(loadLastCurrency('g2')).toBe('EUR');
    window.localStorage.setItem('balance:last-currency:g3', 'NOPE');
    expect(loadLastCurrency('g3')).toBeNull();
    window.localStorage.clear();
  });
});

describe('rate text', () => {
  it('cleans typed rates: comma, leading dot, trailing dot, minus', () => {
    expect(rateTextForCore('0,8612')).toBe('0.8612');
    expect(rateTextForCore('.86')).toBe('0.86');
    expect(rateTextForCore('5.')).toBe('5');
    expect(rateTextForCore('-5')).toBe('5');
    expect(rateTextForCore('1.234,5')).toBe('1234.5');
  });

  it('says what the rate is and where it comes from', () => {
    // The group currency is pinned to 1 (1 / 0.8612, short).
    expect(rateLine(EUR_RATE, 'EUR', 'GBP', '2026-12-04')).toBe('1 GBP = 1.1612 EUR · 3 Dec rate');
    expect(rateLine({ ...EUR_RATE, source: 'provisional' }, 'EUR', 'GBP', '2026-12-04')).toBe(
      '1 GBP = 1.1612 EUR · last rate on this device',
    );
    expect(rateLine({ ...EUR_RATE, source: 'manual', rateDate: null }, 'EUR', 'GBP', '')).toBe(
      '1 GBP = 1.1612 EUR',
    );
    expect(rateLine(EUR_RATE, 'EUR', 'GBP', '2026-12-04', 'foreign-first')).toBe(
      '1 EUR = 0.8612 GBP · 3 Dec rate',
    );
  });

  it('reads rates short and either way round', () => {
    expect(invertedRateText('0.8')).toBe('1.25');
    expect(invertedRateText('0,9217')).toBe('1.08495172');
    expect(invertedRateText('0')).toBeNull();
    expect(shortRate('1.08495172')).toBe('1.085');
    expect(shortRate('0.001234567')).toBe('0.001235');
    expect(shortRate('150')).toBe('150');
  });

  it('gives a clear message for each core error code', () => {
    const r = en.currency.rate.errors;
    expect(rateErrorMessage('RATE_INVALID')).toBe(r.RATE_INVALID);
    expect(rateErrorMessage('RATE_OUT_OF_RANGE')).toBe(r.RATE_OUT_OF_RANGE);
    expect(rateErrorMessage('CONVERSION_OUT_OF_RANGE')).toBe(r.CONVERSION_OUT_OF_RANGE);
    expect(rateErrorMessage('SOMETHING_NEW')).toBe(r.other);
  });

  it('converts with core and reports an out of range result as a code', () => {
    expect(baseTotalOf(4000, '0.8612', 'EUR', 'GBP')).toEqual({ ok: true, amount: 3445 });
    expect(baseTotalOf(4800, '0.005276084949', 'JPY', 'GBP')).toEqual({ ok: true, amount: 2533 });
    const big = baseTotalOf(9_000_000_000_000, '1000', 'GBP', 'EUR');
    expect(big).toEqual({ ok: false, code: 'CONVERSION_OUT_OF_RANGE' });
    expect(baseTotalOf(100, '1', 'ZZZ', 'GBP')).toEqual({ ok: false, code: 'CURRENCY_UNKNOWN' });
  });
});

describe('draft rates (rate-draft.ts with the form inputs)', () => {
  const table = {
    pivot: 'EUR',
    days: {
      '2026-12-02': { GBP: '0.86', JPY: '162' },
      '2026-12-03': { GBP: '0.8571', JPY: '162.45' },
    },
  };

  it('uses the final provider rate of the date', () => {
    const choice = chooseDraftRate({
      table,
      date: '2026-12-03',
      currency: 'EUR',
      baseCurrency: 'GBP',
    });
    expect(choice).toEqual({
      status: 'ready',
      rate: '0.8571',
      source: 'provider',
      rateDate: '2026-12-03',
    });
  });

  it('marks the last cached rate provisional when the date is newer than the cache', () => {
    const choice = chooseDraftRate({
      table,
      date: '2026-12-05',
      currency: 'EUR',
      baseCurrency: 'GBP',
    });
    expect(choice).toMatchObject({ status: 'ready', source: 'provisional', rate: '0.8571' });
  });

  it('asks for a rate when the cache has none, and manual always wins', () => {
    const none = { pivot: 'EUR', days: {} };
    const input = { table: none, date: '2026-12-03', currency: 'EUR', baseCurrency: 'GBP' };
    expect(chooseDraftRate(input)).toEqual({ status: 'needs-manual' });
    expect(chooseDraftRate({ ...input, manual: '0.9' })).toEqual({
      status: 'ready',
      rate: '0.9',
      source: 'manual',
      rateDate: null,
    });
    expect(chooseDraftRate({ ...input, manual: '0' })).toEqual({
      status: 'manual-invalid',
      code: 'RATE_INVALID',
    });
    expect(chooseDraftRate({ ...input, manual: '12345678901' })).toEqual({
      status: 'manual-invalid',
      code: 'RATE_INVALID',
    });
  });
});

describe('expense payloads in another currency', () => {
  it('saves a EUR expense in a GBP group with the rate, source, date, and base amounts', () => {
    const payload = foreignExpense('40', 'EUR', EUR_RATE);
    expect(payload).toMatchObject({
      amount: 4000,
      currency: 'EUR',
      rate: '0.8612',
      rate_source: 'provider',
      rate_date: '2026-12-03',
      base_amount: 3445,
    });
    expect(payload.shares.reduce((n, s) => n + s.base_amount, 0)).toBe(3445);
    expect(payload.payers.reduce((n, s) => n + s.base_amount, 0)).toBe(3445);
    expect(validateExpenseInvariants(payload, { baseCurrency: 'GBP' })).toEqual([]);
  });

  it('JPY has 0 decimals: 4800 yen is 4800 minor units, and converts with the cross rate', () => {
    const rate: ReadyRate = { ...EUR_RATE, rate: '0.005276084949' };
    const payload = foreignExpense('4800', 'JPY', rate);
    expect(payload.amount).toBe(4800);
    expect(payload.base_amount).toBe(2533);
    expect(validateExpenseInvariants(payload, { baseCurrency: 'GBP' })).toEqual([]);
  });

  it('KWD has 3 decimals: 12.345 dinars is 12345 minor units', () => {
    const rate: ReadyRate = { ...EUR_RATE, rate: '2.552412' };
    const payload = foreignExpense('12.345', 'KWD', rate);
    expect(payload.amount).toBe(12345);
    expect(payload.base_amount).toBe(convertMinor(12345, '2.552412', 'KWD', 'GBP'));
    expect(payload.shares.map((s) => s.amount)).toEqual([6173, 6172]);
    expect(validateExpenseInvariants(payload, { baseCurrency: 'GBP' })).toEqual([]);
  });

  it('keeps a provisional and a manual source, and leaves out the date of a manual rate', () => {
    const provisional = foreignExpense('40', 'EUR', { ...EUR_RATE, source: 'provisional' });
    expect(provisional.rate_source).toBe('provisional');
    const manual = foreignExpense('40', 'EUR', {
      status: 'ready',
      rate: '0.9',
      source: 'manual',
      rateDate: null,
    });
    expect(manual.rate_source).toBe('manual');
    expect(manual.rate_date).toBeUndefined();
    expect(manual.base_amount).toBe(3600);
  });

  it('a refund in another currency gets a negative base amount', () => {
    const draft = {
      ...newExpenseDraft({ date: '2026-12-03', payerId: MEMBERS[0]!, participantIds: MEMBERS }),
      title: 'Returned',
      amount: '10',
      refund: true,
    };
    const payload = buildExpensePayload(draft, {
      currency: 'EUR',
      groupMemberIds: MEMBERS,
      foreign: { baseCurrency: 'GBP', rate: EUR_RATE },
    });
    expect(payload.amount).toBe(-1000);
    expect(payload.base_amount).toBe(-861);
  });
});

describe('activity lines', () => {
  const state = {
    group: { id: 'g', data: { base_currency: 'GBP', name: 'Trip', time_zone: 'Europe/London' } },
    members: {},
    expenses: {},
    settlements: {},
  } as unknown as ProjectionState;
  const ctx = { state, today: '2026-12-04' };
  const record = (data: ReturnType<typeof foreignExpense>) =>
    ({ id: 'x', version: 1, deleted: false, lastSeq: 1, data }) as unknown as ExpenseRecord;

  it('formats a changed base amount with the base currency, not the expense currency', () => {
    const before = foreignExpense('40', 'EUR', { ...EUR_RATE, source: 'provisional' });
    const after = foreignExpense('40', 'EUR', { ...EUR_RATE, rate: '0.8571' });
    const lines = diffLines('expense', record(before), record(after), ctx);
    const base = lines.find((l) => l.includes(en.activity.diff.labels.baseAmount));
    expect(base).toBeDefined();
    expect(base).toContain('£\u202f34.45');
    expect(base).toContain('£\u202f34.28');
    expect(base).not.toContain('€');
    expect(lines.join(' ')).toContain(en.currency.diff.sourceProvisional);
  });

  it('shows the original and the base amount in a created line', () => {
    const lines = createdLines('expense', record(foreignExpense('40', 'EUR', EUR_RATE)), ctx);
    expect(lines[0]).toContain('€\u202f40.00 (£\u202f34.45)');
  });

  it('shows no base amount for an expense in the group currency', () => {
    const draft = {
      ...newExpenseDraft({ date: '2026-12-03', payerId: MEMBERS[0]!, participantIds: MEMBERS }),
      title: 'Lunch',
      amount: '40',
    };
    const payload = buildExpensePayload(draft, { currency: 'GBP', groupMemberIds: MEMBERS });
    expect(createdLines('expense', record(payload), ctx)[0]).toContain('£\u202f40.00');
    expect(createdLines('expense', record(payload), ctx)[0]).not.toContain('(');
  });
});

describe('settlements in another currency', () => {
  const ctx = {
    groupId: newId(),
    deviceId: 'device-of-ana',
    authorMemberId: MEMBERS[0]!,
    now: new Date('2026-12-04T10:00:00Z'),
  };

  beforeEach(() => undefined);

  it('records the rate, its source and date, and the converted base amount', () => {
    const event = eventOf(
      ctx,
      settlementChange('GBP', {
        kind: 'created',
        from: MEMBERS[0]!,
        to: MEMBERS[1]!,
        amount: 4000,
        date: '2026-12-04',
        foreign: {
          currency: 'EUR',
          rate: { ...EUR_RATE, source: 'provisional' },
          baseAmount: convertMinor(4000, '0.8612', 'EUR', 'GBP'),
        },
      }),
    );
    expect(event.type).toBe('settlement.created');
    if (event.type !== 'settlement.created') return;
    expect(event.payload).toMatchObject({
      amount: 4000,
      currency: 'EUR',
      rate: '0.8612',
      rate_source: 'provisional',
      rate_date: '2026-12-03',
      base_amount: 3445,
    });
    expect(validateSettlementRate(event.payload, 'GBP')).toEqual([]);
  });

  it('a payment in the group currency keeps rate 1 and no rate source', () => {
    const event = eventOf(
      ctx,
      settlementChange('GBP', {
        kind: 'created',
        from: MEMBERS[0]!,
        to: MEMBERS[1]!,
        amount: 2500,
        date: '2026-12-04',
      }),
    );
    if (event.type !== 'settlement.created') throw new Error('type');
    expect(event.payload).toMatchObject({ currency: 'GBP', rate: '1', base_amount: 2500 });
    expect(event.payload.rate_source).toBeUndefined();
  });

  it('editing the amount of a foreign payment converts again with the stored rate', () => {
    const created = eventOf(
      ctx,
      settlementChange('GBP', {
        kind: 'created',
        from: MEMBERS[0]!,
        to: MEMBERS[1]!,
        amount: 4000,
        date: '2026-12-04',
        foreign: { currency: 'EUR', rate: EUR_RATE, baseAmount: 3445 },
      }),
    );
    if (created.type !== 'settlement.created') throw new Error('type');
    const record = {
      id: created.entity_id,
      version: 1,
      data: created.payload,
    } as unknown as SettlementRecord;
    const updated = eventOf(
      ctx,
      settlementChange('GBP', { kind: 'updated', record, amount: 5000 }),
    );
    const parsed = ClientEvent.parse(updated);
    if (parsed.type !== 'settlement.updated') throw new Error('type');
    expect(parsed.payload).toMatchObject({ amount: 5000, base_amount: 4306, rate: '0.8612' });
    expect(validateSettlementRate(parsed.payload, 'GBP')).toEqual([]);
  });
});
