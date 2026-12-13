import { emptyState, type ProjectionState } from '@balance/core';
import { describe, expect, it } from 'vitest';
import {
  docMatches,
  parseAmount,
  parseQuery,
  rowMatcher,
  searchDocOf,
  type SearchDoc,
} from '../src/features/expenses/search';
import type { ExpenseRow } from '../src/features/expenses/view';

/** A Tuesday. */
const TODAY = '2026-12-08';

const q = (text: string, today = TODAY) => parseQuery(text, today);

describe('search query: words', () => {
  it('folds case and accents and splits on spaces', () => {
    expect(q('  Café   PIZZA ')).toEqual([{ text: 'cafe' }, { text: 'pizza' }]);
  });

  it('keeps words in quotes together and reads them as text only', () => {
    expect(q('"council  tax" "12.50"')).toEqual([{ text: 'council tax' }, { text: '12.50' }]);
    expect(q('“last week”')).toEqual([{ text: 'last week' }]);
  });

  it('gives no terms for an empty query', () => {
    expect(q('   ')).toEqual([]);
  });
});

describe('search query: amounts', () => {
  it('reads a dot or a comma as the decimal mark, with or without a currency sign', () => {
    const exact = { value: { units: 1250, scale: 2 }, whole: false };
    for (const text of ['12.50', '12,50', '£12.50', '12.50€', '-12.50']) {
      expect(parseAmount(text), text).toEqual(exact);
    }
    expect(q('£12.50')).toEqual([{ text: '£12.50', amount: exact }]);
  });

  it('reads the last mark as the decimal mark when there are several', () => {
    expect(parseAmount('1,250.00')).toEqual({ value: { units: 125000, scale: 2 }, whole: false });
    expect(parseAmount('1.250,5')).toEqual({ value: { units: 12505, scale: 1 }, whole: false });
  });

  it('marks a whole number, and refuses too many decimals or digits', () => {
    expect(parseAmount('12')).toEqual({ value: { units: 12, scale: 0 }, whole: true });
    expect(parseAmount('12.5678')).toBeNull();
    expect(parseAmount('1234567890123')).toBeNull();
    expect(parseAmount('12a')).toBeNull();
    expect(q('12.5678')).toEqual([{ text: '12.5678' }]);
  });

  it('reads a 4-digit number as an amount and as a year', () => {
    expect(q('2025')).toEqual([
      {
        text: '2025',
        amount: { value: { units: 2025, scale: 0 }, whole: true },
        date: { from: '2025-01-01', to: '2025-12-31' },
      },
    ]);
    expect(q('3000')[0]?.date).toBeUndefined();
  });

  it('reads limits and spans', () => {
    const v = (units: number, scale = 0) => ({ units, scale });
    expect(q('>50')[0]?.range).toEqual({
      min: v(50),
      max: null,
      minIncluded: false,
      maxIncluded: false,
    });
    expect(q('>=50')[0]?.range).toMatchObject({ min: v(50), minIncluded: true });
    expect(q('<20.5')[0]?.range).toEqual({
      min: null,
      max: v(205, 1),
      minIncluded: false,
      maxIncluded: false,
    });
    expect(q('<=20')[0]?.range).toMatchObject({ max: v(20), maxIncluded: true });
    const span = { min: v(10), max: v(20), minIncluded: true, maxIncluded: true };
    expect(q('10-20')[0]?.range).toEqual(span);
    expect(q('20-10')[0]?.range).toEqual(span);
    expect(q('£10-£20')[0]?.range).toEqual(span);
  });

  it('reads "over 50", "under 20", and "> 50" as one limit', () => {
    expect(q('over 50')).toEqual([
      {
        text: 'over 50',
        range: { min: { units: 50, scale: 0 }, max: null, minIncluded: false, maxIncluded: false },
      },
    ]);
    expect(q('Under 20')[0]?.range?.max).toEqual({ units: 20, scale: 0 });
    expect(q('> 50')[0]?.range?.min).toEqual({ units: 50, scale: 0 });
    // Without an amount after it, the word is text.
    expect(q('over pizza')).toEqual([{ text: 'over' }, { text: 'pizza' }]);
  });
});

describe('search query: dates', () => {
  const dateOf = (text: string, today = TODAY) => {
    const terms = q(text, today);
    expect(terms, text).toHaveLength(1);
    return terms[0]?.date;
  };

  it('reads month names and their first three or more letters, in any year', () => {
    expect(dateOf('March')).toEqual({ month: 3, day: null });
    expect(dateOf('mar')).toEqual({ month: 3, day: null });
    expect(dateOf('sept')).toEqual({ month: 9, day: null });
    expect(dateOf('may')).toEqual({ month: 5, day: null });
    expect(q('ma')).toEqual([{ text: 'ma' }]);
    expect(q('marble')).toEqual([{ text: 'marble' }]);
  });

  it('reads a month with a year, and a day with a month, in either order', () => {
    expect(dateOf('mar 2026')).toEqual({ from: '2026-03-01', to: '2026-03-31' });
    expect(dateOf('february 2024')).toEqual({ from: '2024-02-01', to: '2024-02-29' });
    expect(dateOf('12 march')).toEqual({ month: 3, day: 12 });
    expect(dateOf('march 12')).toEqual({ month: 3, day: 12 });
    expect(dateOf('3rd mar')).toEqual({ month: 3, day: 3 });
    expect(dateOf('12 mar 2026')).toEqual({ from: '2026-03-12', to: '2026-03-12' });
    expect(dateOf('mar 12 2026')).toEqual({ from: '2026-03-12', to: '2026-03-12' });
    expect(q('12 march')[0]?.text).toBe('12 march');
  });

  it('reads numeric dates day first, as the app shows them', () => {
    expect(dateOf('2026-03')).toEqual({ from: '2026-03-01', to: '2026-03-31' });
    expect(dateOf('2026-03-12')).toEqual({ from: '2026-03-12', to: '2026-03-12' });
    expect(dateOf('12/03')).toEqual({ month: 3, day: 12 });
    expect(dateOf('12/03/2026')).toEqual({ from: '2026-03-12', to: '2026-03-12' });
    expect(dateOf('12/03/26')).toEqual({ from: '2026-03-12', to: '2026-03-12' });
    expect(dateOf('03/2026')).toEqual({ from: '2026-03-01', to: '2026-03-31' });
    expect(dateOf('29/02')).toEqual({ month: 2, day: 29 });
  });

  it('reads a day that does not exist as text', () => {
    expect(q('31/02')).toEqual([{ text: '31/02' }]);
    expect(q('2026-02-30')).toEqual([{ text: '2026-02-30' }]);
    expect(q('29/02/2025')).toEqual([{ text: '29/02/2025' }]);
  });

  it('reads today, yesterday, and this or last week, month, and year', () => {
    expect(dateOf('today')).toEqual({ from: TODAY, to: TODAY });
    expect(dateOf('Yesterday')).toEqual({ from: '2026-12-07', to: '2026-12-07' });
    // Weeks start on Monday: 8 December 2026 is a Tuesday.
    expect(dateOf('this week')).toEqual({ from: '2026-12-07', to: '2026-12-13' });
    expect(dateOf('last week')).toEqual({ from: '2026-11-30', to: '2026-12-06' });
    expect(dateOf('this week', '2026-12-13')).toEqual({ from: '2026-12-07', to: '2026-12-13' });
    expect(dateOf('this month')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(dateOf('last month')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(dateOf('last month', '2026-01-15')).toEqual({ from: '2025-12-01', to: '2025-12-31' });
    expect(dateOf('this year')).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(dateOf('last year')).toEqual({ from: '2025-01-01', to: '2025-12-31' });
    expect(q('last')).toEqual([{ text: 'last' }]);
    expect(q('last taxi')).toEqual([{ text: 'last' }, { text: 'taxi' }]);
  });
});

describe('search query: date ranges', () => {
  /** A Sunday, as on the day the ranges were added. */
  const SUNDAY = '2026-12-13';
  const range = (text: string, today = SUNDAY) => {
    const terms = q(text, today);
    expect(terms, text).toHaveLength(1);
    return terms[0]?.date;
  };

  it('joins two dates with to, until, till, a dash, or between and', () => {
    const week = { from: '2026-12-01', to: '2026-12-07' };
    for (const text of [
      '1 dec to 7 dec',
      '1 Dec until 7 Dec',
      '1 dec till 7 dec',
      '1/12 - 7/12',
      'from 1 dec to 7 dec',
      'between 1 dec and 7 dec',
    ]) {
      expect(range(text), text).toEqual(week);
    }
    expect(range('march to may')).toEqual({ from: '2026-03-01', to: '2026-05-31' });
    expect(range('2025 to 2026')).toEqual({ from: '2025-01-01', to: '2026-12-31' });
  });

  it('takes a missing year from the other end, or runs over a new year', () => {
    expect(range('1 dec to 7 dec 2025')).toEqual({ from: '2025-12-01', to: '2025-12-07' });
    expect(range('1 dec 2025 to 5 jan')).toEqual({ from: '2025-12-01', to: '2026-01-05' });
    expect(range('20 dec to 5 jan')).toEqual({ from: '2025-12-20', to: '2026-01-05' });
    // An end before the start joins nothing: the dates stay apart, and both must match.
    expect(q('20 dec 2025 to 5 jan 2025', SUNDAY)).toHaveLength(3);
  });

  it('reads since, after, until, and before as open ranges on the most recent such day', () => {
    expect(range('since 3 dec')).toEqual({ from: '2026-12-03', to: '9999-12-31' });
    expect(range('from 3 dec')).toEqual({ from: '2026-12-03', to: '9999-12-31' });
    expect(range('after 3 dec')).toEqual({ from: '2026-12-04', to: '9999-12-31' });
    expect(range('until 3 dec')).toEqual({ from: '0001-01-01', to: '2026-12-03' });
    expect(range('before 3 dec')).toEqual({ from: '0001-01-01', to: '2026-12-02' });
    // 20 December has not come yet this year, so it is last year's.
    expect(range('since 20 dec')).toEqual({ from: '2025-12-20', to: '9999-12-31' });
    expect(range('since march')).toEqual({ from: '2026-03-01', to: '9999-12-31' });
    expect(range('after march')).toEqual({ from: '2026-04-01', to: '9999-12-31' });
    expect(range('since 2025')).toEqual({ from: '2025-01-01', to: '9999-12-31' });
  });

  it('leaves the words as words when they join no date, or are in quotes', () => {
    expect(q('trip to porto')).toEqual([{ text: 'trip' }, { text: 'to' }, { text: 'porto' }]);
    expect(q('since')).toEqual([{ text: 'since' }]);
    expect(q('"to" 7 dec', SUNDAY)).toEqual([
      { text: 'to' },
      { text: '7 dec', date: { month: 12, day: 7 } },
    ]);
    expect(q('"since" 3 dec', SUNDAY)).toHaveLength(2);
    expect(q('taxi since 3 dec', SUNDAY)).toEqual([
      { text: 'taxi' },
      { text: 'since 3 dec', date: { from: '2026-12-03', to: '9999-12-31' } },
    ]);
  });
});

function row(over: Partial<ExpenseRow>): ExpenseRow {
  return {
    id: 'x',
    title: 'Thing',
    date: '2026-03-12',
    amount: 1000,
    currency: 'GBP',
    baseAmount: 1000,
    tile: { tone: 'green', icon: { kind: 'line', key: 'tag' } },
    items: null,
    baseCurrency: 'GBP',
    provisional: false,
    refund: false,
    payerNames: ['Ana'],
    payerIds: ['ana'],
    categoryId: 'food',
    categoryParentId: null,
    yourShare: null,
    category: { icon: 'F', label: 'Food', topLabel: 'Food', subLabel: '' },
    pending: false,
    recurringBillId: null,
    openReceipt: false,
    refunded: null,
    ...over,
  };
}

/** A state with three members and one stored expense `e1`, for the fields a row does not hold. */
function stateWith(): ProjectionState {
  const base = emptyState('g');
  const member = (name: string) => ({ data: { name } });
  return {
    ...base,
    members: { ana: member('Ana'), ben: member('Ben'), zoe: member('Zoë') },
    expenses: {
      e1: {
        deleted: false,
        data: {
          note: 'Booked for the long weekend',
          items: [
            { id: 'i1', kind: 'item', label: 'Garlic bread', amount: 450, assignee_ids: [] },
            { id: 'i2', kind: 'tip', label: 'Tip', amount: 300, assignee_ids: [] },
          ],
          payers: [{ member_id: 'ana', amount: 4050 }],
          shares: [
            { member_id: 'ana', amount: 2025 },
            { member_id: 'zoe', amount: 2025 },
            { member_id: 'ben', amount: 0 },
          ],
        },
      },
    },
  } as unknown as ProjectionState;
}

describe('search match', () => {
  const state = stateWith();
  const pizza = row({ id: 'e1', title: 'Pizzería Luigi', amount: 4050, baseAmount: 4050 });
  const doc = searchDocOf(state, pizza);
  const finds = (d: SearchDoc, text: string, today = TODAY) => docMatches(d, q(text, today));

  it('finds by name, note, receipt line, category, payer, split member, and currency', () => {
    for (const text of [
      'pizzeria',
      'LUIGI',
      'long weekend',
      'garlic',
      'food',
      'ana',
      'zoe',
      'gbp',
    ]) {
      expect(finds(doc, text), text).toBe(true);
    }
  });

  it('needs every word to match', () => {
    expect(finds(doc, 'pizzeria garlic')).toBe(true);
    expect(finds(doc, 'pizzeria sushi')).toBe(false);
  });

  it('does not find a member whose share is 0', () => {
    expect(finds(doc, 'ben')).toBe(false);
  });

  it('does not join two fields into one match', () => {
    // The title ends with "luigi" and the next field is the category "Food".
    expect(finds(doc, 'luigifood')).toBe(false);
  });

  it('finds a sub-category by its own name and by its parent', () => {
    const water = searchDocOf(
      state,
      row({
        id: 'w',
        title: 'Bill',
        categoryParentId: 'utilities',
        category: {
          icon: 'U',
          label: 'Utilities › Water',
          topLabel: 'Utilities',
          subLabel: 'Water',
        },
      }),
    );
    expect(finds(water, 'water')).toBe(true);
    expect(finds(water, 'utilities')).toBe(true);
    expect(finds(water, 'gas')).toBe(false);
  });

  it('finds the total, a receipt line, a payer amount, and a share', () => {
    for (const text of ['40.50', '40,50', '£40.50', '4.50', '20.25', '3']) {
      expect(finds(doc, text), text).toBe(true);
    }
    expect(finds(doc, '40.5')).toBe(true);
    expect(finds(doc, '40.51')).toBe(false);
  });

  it('reads a whole number as that many pounds and any pence, never as a start of digits', () => {
    expect(finds(doc, '40')).toBe(true);
    expect(finds(doc, '20')).toBe(true);
    expect(finds(doc, '4')).toBe(true);
    expect(finds(doc, '41')).toBe(false);
    expect(finds(doc, '405')).toBe(false);
    const big = searchDocOf(state, row({ id: 'b', amount: 12000, baseAmount: 12000 }));
    expect(finds(big, '12')).toBe(false);
    expect(finds(big, '120')).toBe(true);
  });

  it('finds a refund by its size and by the word refund', () => {
    const refund = searchDocOf(
      state,
      row({ id: 'r', amount: -1250, baseAmount: -1250, refund: true }),
    );
    expect(finds(refund, '12.50')).toBe(true);
    expect(finds(refund, 'refund')).toBe(true);
    expect(finds(refund, '>10')).toBe(true);
    expect(finds(doc, 'refund')).toBe(false);
  });

  it('finds an expense that was refunded, in full or in part, by its tag', () => {
    const full = searchDocOf(state, row({ id: 'f', refunded: 'full' }));
    const part = searchDocOf(state, row({ id: 'p', refunded: 'partial' }));
    expect(finds(full, 'refunded')).toBe(true);
    expect(finds(part, 'partly refunded')).toBe(true);
    expect(finds(full, 'partly')).toBe(false);
    expect(finds(doc, 'refunded')).toBe(false);
  });

  it('checks limits against the total only, in its currency or the group currency', () => {
    expect(finds(doc, '>40')).toBe(true);
    expect(finds(doc, '>40.50')).toBe(false);
    expect(finds(doc, '>=40.50')).toBe(true);
    expect(finds(doc, '<5')).toBe(false);
    expect(finds(doc, '40-41')).toBe(true);
    // A receipt line of 4.50 is not a total.
    expect(finds(doc, '4-5')).toBe(false);
    expect(finds(doc, 'under 40.50')).toBe(false);
    expect(finds(doc, 'over 40')).toBe(true);
    const euro = searchDocOf(
      state,
      row({ id: 'eur', amount: 5000, currency: 'EUR', baseAmount: 4300, baseCurrency: 'GBP' }),
    );
    expect(finds(euro, '43')).toBe(true);
    expect(finds(euro, '50')).toBe(true);
    expect(finds(euro, '44-49')).toBe(false);
    expect(finds(euro, 'eur')).toBe(true);
  });

  it('compares amounts in the decimals of their currency', () => {
    const yen = searchDocOf(
      state,
      row({ id: 'y', amount: 1500, currency: 'JPY', baseAmount: 800 }),
    );
    expect(finds(yen, '1500')).toBe(true);
    expect(finds(yen, '15')).toBe(false);
    const largest = { text: '', date: '2026-01-01', totals: [], amounts: [] } as SearchDoc;
    const huge = { ...largest, amounts: [{ minor: 9_999_999_999_999, exponent: 0 }] };
    expect(finds(huge, '9999999999.999')).toBe(false);
    expect(
      docMatches(huge, [
        { text: 'x', amount: { value: { units: 9_999_999_999_999_000, scale: 3 }, whole: false } },
      ]),
    ).toBe(true);
  });

  it('finds by date terms', () => {
    // pizza is on 12 March 2026.
    for (const text of [
      'march',
      'mar 2026',
      '2026-03',
      '12/03',
      '12 march',
      '12/03/2026',
      '2026',
    ]) {
      expect(finds(doc, text), text).toBe(true);
    }
    for (const text of ['april', 'mar 2025', '13/03', 'last week', 'today', '2025']) {
      expect(finds(doc, text), text).toBe(false);
    }
    expect(finds(doc, 'yesterday', '2026-03-13')).toBe(true);
    expect(finds(doc, 'last month', '2026-04-02')).toBe(true);
  });

  it('finds by date ranges', () => {
    // pizza is on 12 March 2026.
    for (const text of ['1 mar to 31 mar', 'since 12 march', 'until 12/03', 'march to may']) {
      expect(finds(doc, text, '2026-12-13'), text).toBe(true);
    }
    for (const text of ['after 12 march', 'before 12/03', '13 mar to 1 apr']) {
      expect(finds(doc, text, '2026-12-13'), text).toBe(false);
    }
  });

  it('finds a word that looks like a date or number as text too', () => {
    const may = searchDocOf(state, row({ id: 'm', title: 'May ball', date: '2026-06-01' }));
    expect(finds(may, 'may')).toBe(true);
    const flight = searchDocOf(state, row({ id: 'f', title: 'Flight 2031', amount: 9900 }));
    expect(finds(flight, '2031')).toBe(true);
  });

  it('combines a date, an amount, and a word', () => {
    expect(finds(doc, 'march >30 garlic')).toBe(true);
    expect(finds(doc, 'march <30 garlic')).toBe(false);
  });

  it('builds a matcher for rows, and finds every row without terms', () => {
    const rows = [pizza, row({ id: 'other', title: 'Taxi' })];
    const docs = new Map(rows.map((r) => [r.id, searchDocOf(state, r)]));
    expect(rows.filter(rowMatcher(docs, q('taxi'))).map((r) => r.id)).toEqual(['other']);
    expect(rows.filter(rowMatcher(docs, q(''))).map((r) => r.id)).toEqual(['e1', 'other']);
    expect(rows.filter(rowMatcher(new Map(), q('taxi')))).toEqual([]);
  });
});
