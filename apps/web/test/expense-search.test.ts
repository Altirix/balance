import { emptyState, type ProjectionState } from '@balance/core';
import { describe, expect, it } from 'vitest';
import {
  parseSearch,
  queryContextOf,
  queryMatcher,
  suggestFilter,
  type QueryContext,
  type QueryDoc,
} from '../src/features/expenses/query';
import { queryDocOf } from '../src/features/expenses/query/doc';
import { inRange, parseAmount, parseDateValue } from '../src/features/expenses/query/values';
import type { ExpenseRow } from '../src/features/expenses/list';

/** A Tuesday. */
const TODAY = '2026-12-08';

const CTX: QueryContext = {
  today: TODAY,
  meId: 'me',
  currency: 'EUR',
  members: [],
  categories: [],
};

/** The words of a query as the search reads them. */
const words = (text: string) =>
  parseSearch(text, CTX).terms.map((node) => (node.kind === 'text' ? node.text : node.kind));

/** The operator a phrase is offered as, or null. */
const offer = (text: string, today = TODAY) =>
  suggestFilter(text, { ...CTX, today })?.operator ?? null;

describe('search query: words', () => {
  it('folds case and accents and splits on spaces', () => {
    expect(words('  Café   PIZZA ')).toEqual(['cafe', 'pizza']);
  });

  it('keeps words in quotes together and reads them as text only', () => {
    expect(words('"council  tax" "12.50"')).toEqual(['council tax', '12.50']);
    expect(words('“last week”')).toEqual(['last week']);
    expect(offer('“last week”')).toBeNull();
  });

  it('gives no terms for an empty query', () => {
    expect(words('   ')).toEqual([]);
  });
});

describe('search query: amounts', () => {
  it('reads a dot or a comma as the decimal mark, with or without a currency sign', () => {
    for (const text of ['12.50', '12,50', '£12.50', '12.50€', '-12.50']) {
      expect(parseAmount(text), text).toEqual({ units: 1250, scale: 2 });
    }
  });

  it('reads the last mark as the decimal mark when there are several', () => {
    expect(parseAmount('1,250.00')).toEqual({ units: 125000, scale: 2 });
    expect(parseAmount('1.250,5')).toEqual({ units: 12505, scale: 1 });
  });

  it('refuses too many decimals or digits', () => {
    expect(parseAmount('12')).toEqual({ units: 12, scale: 0 });
    expect(parseAmount('12.5678')).toBeNull();
    expect(parseAmount('1234567890123')).toBeNull();
    expect(parseAmount('12a')).toBeNull();
  });

  it('reads limits and spans as operators', () => {
    const testOf = (text: string) => {
      const [node] = parseSearch(text, CTX).terms;
      return node?.kind === 'filter' && 'test' in node.filter ? node.filter.test : null;
    };
    const v = (units: number, scale = 0) => ({ units, scale });
    expect(testOf('>50')).toEqual({
      min: v(50),
      max: null,
      minIncluded: false,
      maxIncluded: false,
    });
    expect(testOf('>=50')).toMatchObject({ min: v(50), minIncluded: true });
    expect(testOf('<20.5')).toEqual({
      min: null,
      max: v(205, 1),
      minIncluded: false,
      maxIncluded: false,
    });
    expect(testOf('<=20')).toMatchObject({ max: v(20), maxIncluded: true });
    expect(testOf('amount:£10..£20')).toEqual({
      min: v(10),
      max: v(20),
      minIncluded: true,
      maxIncluded: true,
    });
  });

  it('offers "over 50" and "under 20" as one limit', () => {
    expect(offer('over 50')).toBe('>50');
    expect(offer('Under 20')).toBe('<20');
    expect(offer('above £12.50')).toBe('>12.50');
    // Without an amount after it, the word is text.
    expect(offer('over pizza')).toBeNull();
  });
});

describe('search query: dates', () => {
  it('reads month names and their first three or more letters', () => {
    expect(offer('March')).toBe('date:mar');
    expect(offer('sept')).toBe('date:sep');
    expect(offer('may')).toBe('date:may');
    expect(offer('ma')).toBeNull();
    expect(offer('marble')).toBeNull();
  });

  it('reads a month with a year, and a day with a month, in either order', () => {
    expect(offer('mar 2025')).toBe('date:mar2025');
    expect(offer('february 2024')).toBe('date:feb2024');
    expect(offer('12 march')).toBe('date:12mar');
    expect(offer('march 12')).toBe('date:12mar');
    expect(offer('3rd mar')).toBe('date:3mar');
    expect(offer('12 mar 2025')).toBe('date:12mar2025');
    expect(offer('mar 12 2025')).toBe('date:12mar2025');
    expect(suggestFilter('taxi 12 march', CTX)?.query).toBe('taxi date:12mar');
  });

  it('reads numeric dates day first, as the app shows them', () => {
    const on = (text: string) => parseDateValue(text, TODAY);
    expect(on('2026-03')).toEqual({ from: '2026-03-01', to: '2026-03-31' });
    expect(on('2026-03-12')).toEqual({ from: '2026-03-12', to: '2026-03-12' });
    expect(on('12/03')).toEqual({ from: '2026-03-12', to: '2026-03-12' });
    expect(on('12/03/2025')).toEqual({ from: '2025-03-12', to: '2025-03-12' });
    expect(on('12/03/25')).toEqual({ from: '2025-03-12', to: '2025-03-12' });
    expect(on('03/2025')).toEqual({ from: '2025-03-01', to: '2025-03-31' });
    expect(on('29/02')).toEqual({ from: '2024-02-29', to: '2024-02-29' });
    // A date of numbers only is one word: "12 2026" is two words, not December.
    expect(offer('12 2026')).toBeNull();
  });

  it('reads a day that does not exist as text', () => {
    expect(parseDateValue('31/02', TODAY)).toBeNull();
    expect(parseDateValue('2026-02-30', TODAY)).toBeNull();
    expect(parseDateValue('29/02/2025', TODAY)).toBeNull();
    expect(offer('since 31/02')).toBeNull();
  });

  it('reads today, yesterday, and this or last week, month, and year', () => {
    const days = (text: string, today = TODAY) => parseDateValue(text, today);
    expect(days('today')).toEqual({ from: TODAY, to: TODAY });
    expect(days('Yesterday')).toEqual({ from: '2026-12-07', to: '2026-12-07' });
    // Weeks start on Monday: 8 December 2026 is a Tuesday.
    expect(days('this week')).toEqual({ from: '2026-12-07', to: '2026-12-13' });
    expect(days('last week')).toEqual({ from: '2026-11-30', to: '2026-12-06' });
    expect(days('this week', '2026-12-13')).toEqual({ from: '2026-12-07', to: '2026-12-13' });
    expect(days('this month')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(days('last month', '2026-01-15')).toEqual({ from: '2025-12-01', to: '2025-12-31' });
    expect(days('last year')).toEqual({ from: '2025-01-01', to: '2025-12-31' });
    expect(offer('this year')).toBe('date:2026');
    expect(offer('last week')).toBe('date:30nov..6dec');
    expect(offer('last')).toBeNull();
    expect(offer('last taxi')).toBeNull();
  });
});

describe('search query: date ranges', () => {
  /** A Sunday, as on the day the ranges were added. */
  const SUNDAY = '2026-12-13';
  const range = (text: string) => offer(text, SUNDAY);

  it('joins two dates with to, until, till, a dash, or between and', () => {
    for (const text of [
      '1 dec to 7 dec',
      '1 Dec until 7 Dec',
      '1 dec till 7 dec',
      '1/12 - 7/12',
      'from 1 dec to 7 dec',
      'between 1 dec and 7 dec',
    ]) {
      expect(range(text), text).toBe('date:1dec..7dec');
    }
    expect(range('march to may')).toBe('date:1mar..31may');
    expect(range('2025 to 2026')).toBe('date:1jan2025..31dec2026');
  });

  it('takes a missing year from the other end, or runs over a new year', () => {
    expect(range('1 dec to 7 dec 2025')).toBe('date:1dec2025..7dec2025');
    expect(range('1 dec 2025 to 5 jan')).toBe('date:1dec2025..5jan');
    expect(range('20 dec to 5 jan')).toBe('date:20dec..5jan');
    // An end before the start joins nothing: the first date is offered alone.
    expect(range('20 dec 2025 to 5 jan 2025')).toBe('date:20dec');
  });

  it('reads since, after, until, and before as open ranges on the most recent such day', () => {
    expect(range('since 3 dec')).toBe('after:2dec');
    expect(range('from 3 dec')).toBe('after:2dec');
    expect(range('after 3 dec')).toBe('after:3dec');
    expect(range('until 3 dec')).toBe('before:4dec');
    expect(range('before 3 dec')).toBe('before:3dec');
    // 20 December has not come yet this year, so it is last year's.
    expect(range('since 20 dec')).toBe('after:19dec');
    expect(range('since march')).toBe('after:28feb');
    expect(range('after march')).toBe('after:31mar');
    expect(range('since 2025')).toBe('after:31dec2024');
  });

  it('leaves the words as words when they join no date, or are in quotes', () => {
    expect(range('trip to porto')).toBeNull();
    expect(range('since')).toBeNull();
    expect(suggestFilter('"to" 7 dec', { ...CTX, today: SUNDAY })?.query).toBe('"to" date:7dec');
    expect(suggestFilter('"since" 3 dec', { ...CTX, today: SUNDAY })?.query).toBe(
      '"since" date:3dec',
    );
    expect(suggestFilter('taxi since 3 dec', { ...CTX, today: SUNDAY })?.query).toBe(
      'taxi after:2dec',
    );
  });
});

function row(over: Partial<ExpenseRow>): ExpenseRow {
  return {
    id: 'x',
    title: 'Thing',
    date: '2026-03-12',
    countsFrom: '2026-03-12',
    amount: 1000,
    currency: 'GBP',
    baseAmount: 1000,
    tile: { tone: 'green', icon: 'tag' },
    items: null,
    comments: 0,
    baseCurrency: 'GBP',
    provisional: false,
    refund: false,
    payerNames: ['Ana'],
    payerIds: ['ana'],
    categoryId: 'food',
    yourShare: null,
    category: { icon: 'F', label: 'Food', topLabel: 'Food', subLabel: '' },
    pending: false,
    recurringBillId: null,
    estimate: false,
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
          split: { method: 'equal', inputs: {} },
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

describe('search text', () => {
  const state = stateWith();
  const searchDocOf = (s: ProjectionState, r: ExpenseRow) => queryDocOf(s, r);
  const pizza = row({ id: 'e1', title: 'Pizzería Luigi', amount: 4050, baseAmount: 4050 });
  const doc = searchDocOf(state, pizza);
  /** True when the query finds the expense. */
  const finds = (d: QueryDoc, text: string) =>
    queryMatcher(
      new Map([['x', d]]),
      parseSearch(text, queryContextOf(state, 'ana', TODAY)),
    )(row({}));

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

  it('finds a refund, and an expense that was refunded in full or in part, by its tag', () => {
    const refund = searchDocOf(
      state,
      row({ id: 'r', amount: -1250, baseAmount: -1250, refund: true }),
    );
    const full = searchDocOf(state, row({ id: 'f', refunded: 'full' }));
    const part = searchDocOf(state, row({ id: 'p', refunded: 'partial' }));
    expect(finds(refund, 'refund')).toBe(true);
    expect(finds(doc, 'refund')).toBe(false);
    expect(finds(full, 'refunded')).toBe(true);
    expect(finds(part, 'partly refunded')).toBe(true);
    expect(finds(full, 'partly')).toBe(false);
    expect(finds(doc, 'refunded')).toBe(false);
  });

  it('keeps the total in its currency and in the group currency', () => {
    const euro = searchDocOf(
      state,
      row({ id: 'eur', amount: 5000, currency: 'EUR', baseAmount: 4300, baseCurrency: 'GBP' }),
    );
    expect(euro.totals).toEqual([
      { minor: 5000, exponent: 2 },
      { minor: 4300, exponent: 2 },
    ]);
    expect(searchDocOf(state, row({ id: 'r', amount: -1250, baseAmount: -1250 })).totals).toEqual([
      { minor: 1250, exponent: 2 },
    ]);
  });
});

describe('amount limits', () => {
  const range = (min: string | null, max: string | null, included = true) => {
    const value = (text: string | null) => (text === null ? null : parseAmount(text));
    return { min: value(min), max: value(max), minIncluded: included, maxIncluded: included };
  };

  it('compares amounts in the decimals of their currency, ends included or not', () => {
    const pounds = { minor: 4050, exponent: 2 };
    expect(inRange(pounds, range('40', '41'))).toBe(true);
    expect(inRange(pounds, range('40.50', null))).toBe(true);
    expect(inRange(pounds, range('40.50', null, false))).toBe(false);
    expect(inRange(pounds, range(null, '40.50', false))).toBe(false);
    expect(inRange(pounds, range('4', '5'))).toBe(false);
    expect(inRange({ minor: 1500, exponent: 0 }, range('1500', '1500'))).toBe(true);
    expect(inRange({ minor: 1500, exponent: 0 }, range(null, '15'))).toBe(false);
  });

  it('stays exact past the safe integers', () => {
    const huge = { minor: 9_999_999_999_999, exponent: 0 };
    const exact = { units: 9_999_999_999_999_000, scale: 3 };
    const at = { min: exact, max: exact, minIncluded: true, maxIncluded: true };
    expect(inRange(huge, at)).toBe(true);
    expect(inRange(huge, { ...at, minIncluded: false })).toBe(false);
  });
});
