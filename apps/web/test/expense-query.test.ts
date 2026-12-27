import { emptyState, type ProjectionState } from '@balance/core';
import { describe, expect, it } from 'vitest';
import {
  asksFor,
  hintParts,
  noResultsText,
  parseSearch,
  paymentDocOf,
  queryChips,
  queryContextOf,
  queryMatcher,
  removeSpan,
  suggestFilter,
  type QueryContext,
  type QueryDoc,
} from '../src/features/expenses/query';
import { type QueryNode } from '../src/features/expenses/query/parse';
import { filterLabel } from '../src/features/expenses/query/text';
import { memberHandles, queryDocOf } from '../src/features/expenses/query/doc';
import { lex } from '../src/features/expenses/query/parse';
import { parseDateRange, parseDateValue } from '../src/features/expenses/query/values';
import type { ExpenseRow, PaymentRow } from '../src/features/expenses/list';

/** A Sunday. */
const TODAY = '2026-12-13';

const CTX: QueryContext = {
  today: TODAY,
  meId: 'me',
  currency: 'EUR',
  members: [
    { id: 'me', name: 'Marta', handle: 'marta' },
    { id: 'ines', name: 'Inês Silva', handle: 'ines.s' },
    { id: 'ines2', name: 'Inês Costa', handle: 'ines.c' },
    { id: 'tiago', name: 'Tiago', handle: 'tiago' },
  ],
  categories: [
    { id: 'food', label: 'Food', parentId: null, handle: 'food' },
    { id: 'groceries', label: 'Groceries', parentId: 'food', handle: 'groceries' },
    { id: 'eating-out', label: 'Eating out', parentId: null, handle: 'eating-out' },
  ],
};

const parse = (query: string) => parseSearch(query, CTX);

/** The tree without positions, to compare shapes. */
function shape(node: QueryNode): unknown {
  switch (node.kind) {
    case 'text':
      return node.text;
    case 'filter':
      return node.filter.key === 'error'
        ? `!${node.filter.problem}:${node.filter.value}`
        : node.raw;
    case 'not':
      return { not: shape(node.child) };
    case 'or':
      return { or: node.children.map(shape) };
    default:
      return { and: node.children.map(shape) };
  }
}
const terms = (query: string) => parse(query).terms.map(shape);

function doc(over: Partial<QueryDoc> = {}): QueryDoc {
  return {
    text: 'taxi to airport',
    date: '2026-12-03',
    totals: [{ minor: 2500, exponent: 2 }],
    categoryId: 'eating-out',
    people: {
      paid: new Set(['ines']),
      with: new Set(['ines', 'me']),
      involved: new Set(['ines', 'me']),
      owes: new Set(['me']),
      owed: new Set(['ines']),
      by: new Set(),
    },
    flags: new Set(['equal']),
    items: [],
    currency: 'EUR',
    ...over,
  };
}

const ROW = { id: 'x' } as ExpenseRow;
const finds = (d: QueryDoc, query: string) => queryMatcher(new Map([['x', d]]), parse(query))(ROW);

describe('query lexer', () => {
  it('keeps phrases, brackets, minus and logic words with their places', () => {
    const out = lex('(taxi OR “night bus”) -paid:me NOT x in:"eating out" or');
    expect(out.map((l) => [l.kind, l.text, l.minus])).toEqual([
      ['open', '(', false],
      ['word', 'taxi', false],
      ['or', 'OR', false],
      ['phrase', 'night bus', false],
      ['close', ')', false],
      ['word', 'paid:me', true],
      ['not', 'NOT', false],
      ['word', 'x', false],
      ['word', 'in:"eating out"', false],
      ['word', 'or', false],
    ]);
    expect(out[5]).toMatchObject({ start: 22, end: 30 });
  });
});

describe('query values', () => {
  it('reads days, months and years, the most recent when no year is given', () => {
    expect(parseDateValue('3dec', TODAY)).toEqual({ from: '2026-12-03', to: '2026-12-03' });
    expect(parseDateValue('20dec', TODAY)).toEqual({ from: '2025-12-20', to: '2025-12-20' });
    expect(parseDateValue('3-dec-2024', TODAY)).toEqual({ from: '2024-12-03', to: '2024-12-03' });
    expect(parseDateValue('2026-02-28', TODAY)?.from).toBe('2026-02-28');
    expect(parseDateValue('jan', TODAY)).toEqual({ from: '2026-01-01', to: '2026-01-31' });
    expect(parseDateValue('2026', TODAY)).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(parseDateValue('yesterday', TODAY)?.from).toBe('2026-12-12');
    expect(parseDateValue('29feb', TODAY)?.from).toBe('2024-02-29');
    expect(parseDateValue('31feb', TODAY)).toBeNull();
    expect(parseDateValue('ja', TODAY)).toBeNull();
  });

  it('reads a range with both ends included, in either order', () => {
    expect(parseDateRange('3jun..7jun', TODAY)).toEqual({ from: '2026-06-03', to: '2026-06-07' });
    expect(parseDateRange('7jun..3jun', TODAY)).toEqual({ from: '2026-06-03', to: '2026-06-07' });
    expect(parseDateRange('3jun..x', TODAY)).toBeNull();
  });
});

describe('query parser', () => {
  it('reads plain words, numbers and lower-case logic words as text only', () => {
    expect(terms('Taxi 38 dec 1999 over or not')).toEqual([
      'taxi',
      '38',
      'dec',
      '1999',
      'over',
      'or',
      'not',
    ]);
    expect(terms('"since 1999"')).toEqual(['since 1999']);
    expect(parse('taxi').hints).toEqual([]);
  });

  it('reads operators, members by handle or full name, and me', () => {
    expect(terms('paid:ines.s with:me @tiago owes:"Inês Costa"')).toEqual([
      'paid:ines.s',
      'with:me',
      '@tiago',
      'owes:"Inês Costa"',
    ]);
    const [paid] = parse('paid:me').terms;
    expect(paid).toMatchObject({ filter: { key: 'paid', memberId: 'me', me: true } });
  });

  it('shows a value it cannot read as an error, never a guess', () => {
    expect(terms('paid:bob in:pets after:31feb >abc has:dog cur:euro')).toEqual([
      '!member:bob',
      '!category:pets',
      '!date:31feb',
      '!amount:abc',
      '!choice:dog',
      '!currency:euro',
    ]);
    // "ines" alone is two members: not a guess between them.
    expect(terms('paid:ines')).toEqual(['!member:ines']);
  });

  it('reads an unknown key as text with a hint, and a time as text with none', () => {
    const foo = parse('foo:bar 10:30');
    expect(foo.terms.map(shape)).toEqual(['foo:bar', '10:30']);
    expect(foo.hints).toEqual([{ kind: 'unknownKey', key: 'foo' }]);
    expect(hintParts(foo.hints[0]!)).toEqual({ lead: 'Unknown filter ', code: 'foo:' });
  });

  it('leaves out an operator still being typed', () => {
    expect(terms('taxi paid: @ > in:')).toEqual(['taxi']);
  });

  it('binds OR tighter than AND, and reads NOT, minus and brackets', () => {
    expect(terms('taxi OR uber >20')).toEqual([{ or: ['taxi', 'uber'] }, '>20']);
    expect(terms('-taxi NOT paid:me')).toEqual([{ not: 'taxi' }, { not: 'paid:me' }]);
    expect(terms('(in:food >20) OR paid:me AND cafe')).toEqual([
      { or: [{ and: ['in:food', '>20'] }, 'paid:me'] },
      'cafe',
    ]);
  });

  it('closes a missing bracket and leaves out an extra one or an extra OR, with hints', () => {
    const open = parse('(taxi OR uber');
    expect(open.terms.map(shape)).toEqual([{ or: ['taxi', 'uber'] }]);
    expect(open.hints).toEqual([{ kind: 'closedBracket' }]);
    expect(parse('taxi)').hints).toEqual([{ kind: 'extraBracket' }]);
    const ors = parse('OR taxi OR OR uber OR');
    expect(ors.terms.map(shape)).toEqual([{ or: ['taxi', 'uber'] }]);
    expect(ors.hints).toEqual([{ kind: 'extraOr' }]);
  });
});

describe('query match', () => {
  const d = doc();

  it('finds text in the words, and every term must match', () => {
    expect(finds(d, 'TAXI')).toBe(true);
    expect(finds(d, 'taxi bus')).toBe(false);
    expect(finds(d, 'taxi OR bus')).toBe(true);
    expect(finds(d, '-taxi')).toBe(false);
  });

  it('reads members: paid, with, involved, owes and owed', () => {
    expect(finds(d, 'paid:ines.s')).toBe(true);
    expect(finds(d, 'paid:me')).toBe(false);
    expect(finds(d, 'with:me @me @ines.s')).toBe(true);
    expect(finds(d, '@tiago')).toBe(false);
    expect(finds(d, 'owes:me owed:ines.s')).toBe(true);
    expect(finds(d, 'owes:ines.s')).toBe(false);
  });

  it('reads a category with its sub-categories', () => {
    expect(finds(doc({ categoryId: 'groceries' }), 'in:food')).toBe(true);
    expect(finds(doc({ categoryId: 'food' }), 'in:groceries')).toBe(false);
    expect(finds(d, 'in:"eating out"')).toBe(true);
    expect(finds(d, 'in:Eating-Out')).toBe(true);
  });

  it('reads dates: on, a range, after and before exclude the named day', () => {
    expect(finds(d, 'date:3dec')).toBe(true);
    expect(finds(d, 'date:dec')).toBe(true);
    expect(finds(d, 'date:1dec..3dec')).toBe(true);
    expect(finds(d, 'after:3dec')).toBe(false);
    expect(finds(d, 'after:2dec')).toBe(true);
    expect(finds(d, 'before:3dec')).toBe(false);
    expect(finds(d, 'before:4dec')).toBe(true);
  });

  it('reads amounts on the total', () => {
    expect(finds(d, '>20 <=25')).toBe(true);
    expect(finds(d, '>25')).toBe(false);
    expect(finds(d, '>=25')).toBe(true);
    expect(finds(d, 'amount:25')).toBe(true);
    expect(finds(d, 'amount:25.01')).toBe(false);
    expect(finds(d, 'amount:10..30')).toBe(true);
  });

  it('reads has, item, split, cur and is', () => {
    const full = doc({
      flags: new Set(['receipt', 'note', 'shares', 'recurring', 'pending', 'refund']),
      items: ['Garlic bread', 'tip'],
      currency: 'USD',
    });
    expect(finds(full, 'has:receipt has:note item:"garlic bread" split:shares cur:usd')).toBe(true);
    expect(finds(full, 'is:recurring is:pending is:refund')).toBe(true);
    expect(finds(d, 'has:receipt')).toBe(false);
    expect(finds(d, 'item:taxi')).toBe(false);
  });

  it('finds a receipt line by the word its shorthand stands for, unless it is in quotes', () => {
    const scanned = doc({ items: ['CHKN BRST', 'SEMI SKM MLK'] });
    expect(finds(scanned, 'chicken')).toBe(true);
    expect(finds(scanned, 'item:"chicken breast"')).toBe(true);
    expect(finds(scanned, '-milk')).toBe(false);
    expect(finds(scanned, '"chicken"')).toBe(false);
    expect(finds(scanned, 'salmon')).toBe(false);
  });

  it('finds nothing for an error chip', () => {
    expect(finds(d, 'paid:bob OR taxi')).toBe(true);
    expect(finds(d, 'paid:bob')).toBe(false);
  });
});

describe('query chips', () => {
  const chips = (query: string) => queryChips(parse(query), query, CTX).map((c) => c.label);

  it('labels each filter and leaves text in the field', () => {
    expect(
      chips('taxi paid:ines.s with:me @me @tiago owes:me owed:tiago in:groceries has:receipt'),
    ).toEqual([
      'Paid by Inês Silva',
      'With me',
      'Mine',
      'Tiago',
      'I owe',
      'Tiago is owed',
      'In Groceries',
      'Has receipt',
    ]);
    expect(
      chips('item:"garlic bread" split:shares cur:usd is:recurring is:pending is:refund'),
    ).toEqual([
      'Item garlic bread',
      'Split: shares',
      'In USD',
      'Recurring',
      'Not synced',
      'Refunds',
    ]);
    expect(chips('is:payment')).toEqual(['Payments']);
  });

  it('labels dates and amounts as the boards do', () => {
    expect(
      chips('date:3dec date:3jun..7jun after:31dec1998 before:7dec date:dec date:2025'),
    ).toEqual(['3 Dec', '3 Jun – 7 Jun', 'After 31 Dec 1998', 'Before 7 Dec', 'Dec', '2025']);
    expect(chips('>50 <20 >=50 <=20 amount:12.50 amount:10..20 >1250')).toEqual([
      'Over €\u202f50',
      'Under €\u202f20',
      '€\u202f50 or more',
      '€\u202f20 or less',
      '€\u202f12.50',
      '€\u202f10–€\u202f20',
      'Over €\u202f1,250',
    ]);
  });

  it('joins an OR on one key, and shows any other group as its text', () => {
    expect(chips('paid:ines.s OR paid:tiago')).toEqual(['Paid by Inês Silva or Tiago']);
    expect(chips('(in:food >20) OR paid:me')).toEqual(['(in:food >20) OR paid:me']);
    expect(chips('-taxi -paid:me')).toEqual(['Not “taxi”', '-paid:me']);
    expect(chips('paid:bob (taxi OR uber')).toEqual(['No member Bob', '(taxi OR uber)']);
  });

  it('marks errors and removes a chip from the query', () => {
    const query = 'taxi paid:bob >20';
    const [bob, over] = queryChips(parse(query), query, CTX);
    expect(bob).toMatchObject({ label: 'No member Bob', error: true, raw: false });
    expect(filterLabel({ key: 'error', problem: 'date', value: '31feb', op: 'after:' }, CTX)).toBe(
      "Can't read date 31feb",
    );
    expect(removeSpan(query, bob!.start, bob!.end)).toBe('taxi >20');
    expect(removeSpan(query, over!.start, over!.end)).toBe('taxi paid:bob');
  });
});

describe('query suggestion', () => {
  const suggest = (query: string) => suggestFilter(query, CTX);

  it('offers the date phrase as an operator (board SearchB)', () => {
    expect(suggest('since 1999 cafe')).toEqual({
      label: 'Date since 1 Jan 1999',
      operator: 'after:31dec1998',
      query: 'after:31dec1998 cafe',
    });
    expect(suggest('taxi until 3 dec')?.query).toBe('taxi before:4dec');
    expect(suggest('1 dec to 7 dec')).toMatchObject({
      label: 'Date 1 Dec – 7 Dec',
      operator: 'date:1dec..7dec',
    });
    expect(suggest('last month')).toMatchObject({ label: 'Date Nov', operator: 'date:nov' });
    expect(suggest('december')?.operator).toBe('date:dec');
  });

  it('offers an amount phrase (board SearchBOver)', () => {
    expect(suggest('dinner over 30')).toEqual({
      label: 'Total over €\u202f30',
      operator: '>30',
      query: 'dinner >30',
    });
  });

  it('offers a member or a category name', () => {
    expect(suggest('tiago')).toMatchObject({ label: 'Paid by Tiago', query: 'paid:tiago' });
    expect(suggest('eating out pizza')).toMatchObject({
      label: 'In Eating out',
      query: 'in:eating-out pizza',
    });
  });

  it('offers nothing for bare numbers, quotes, operators or plain words', () => {
    expect(suggest('38 1999 taxi')).toBeNull();
    expect(suggest('"since 1999"')).toBeNull();
    expect(suggest('paid:me >20')).toBeNull();
    expect(suggest('me')).toBeNull();
  });
});

describe('query context and docs', () => {
  it('gives two people with one first name a unique handle', () => {
    const handles = memberHandles([
      { id: 'a', name: 'Inês Silva' },
      { id: 'b', name: 'Ines Costa' },
      { id: 'c', name: 'Tiago' },
      { id: 'd', name: 'Ana B' },
      { id: 'e', name: 'Ana Bell' },
    ]).map((m) => m.handle);
    expect(handles).toEqual(['ines.s', 'ines.c', 'tiago', 'ana-b', 'ana-bell']);
  });

  it('names the default categories with sub-categories under their parent', () => {
    const ctx = queryContextOf(emptyState('g'), 'me', TODAY);
    const utilities = ctx.categories.find((c) => c.handle === 'utilities');
    const water = ctx.categories.find((c) => c.handle === 'water');
    expect(utilities).toBeDefined();
    expect(water?.parentId).toBe(utilities?.id);
    expect(ctx.categories.some((c) => c.handle === 'eating-out')).toBe(true);
  });

  it('reads who owes and who is owed, the split tab and pictures from the stored expense', () => {
    const state = {
      ...emptyState('g'),
      members: { ana: { data: { name: 'Ana' } }, ben: { data: { name: 'Ben' } } },
      attachments: {
        p1: { removed: false, data: { owner_type: 'expense', owner_id: 'e1' } },
      },
      expenses: {
        e1: {
          deleted: false,
          data: {
            note: '  ',
            items: [],
            split: { method: 'weight', inputs: {} },
            payers: [{ member_id: 'ana', amount: 3000 }],
            shares: [
              { member_id: 'ana', amount: 1500 },
              { member_id: 'ben', amount: 1500 },
            ],
          },
        },
      },
    } as unknown as ProjectionState;
    const row = {
      id: 'e1',
      title: 'Dinner',
      date: '2026-12-03',
      amount: 3000,
      currency: 'EUR',
      baseAmount: 3000,
      baseCurrency: 'EUR',
      refund: false,
      payerNames: ['Ana'],
      payerIds: ['ana'],
      categoryId: 'eating-out',
      category: { icon: '', label: 'Eating out', topLabel: 'Eating out', subLabel: '' },
      pending: false,
      recurringBillId: null,
      openReceipt: false,
      refunded: null,
    } as unknown as ExpenseRow;
    const d = queryDocOf(state, row);
    expect([...d.people.owes]).toEqual(['ben']);
    expect([...d.people.owed]).toEqual(['ana']);
    expect([...d.flags]).toEqual(['expense', 'receipt', 'shares']);
  });
});

describe('query no-results text (gap 57)', () => {
  const say = (query: string) => noResultsText(parse(query), query, CTX);

  it('says what is wrong when a chip is red', () => {
    expect(say('paid:bob (taxi OR uber')).toEqual({
      kind: 'error',
      text: 'There is no member called Bob. Fix the name after paid:, or remove the red filter.',
    });
    expect(say('after:31feb').text).toBe(
      '31feb is not a date. Fix the date after after:, or remove the red filter.',
    );
    expect(say('>abc').text).toBe(
      'abc is not an amount. Fix the amount after >, or remove the red filter.',
    );
  });

  it('names the words when there are only words (board SearchBOver)', () => {
    expect(say('dinner over 30')).toEqual({
      kind: 'text',
      text: 'No expense has "dinner over 30" in it.',
    });
  });

  it('puts plain filters in words (board ExpensesNoResults)', () => {
    expect(say('in:food OR in:eating-out >200').text).toBe(
      'No food or eating out over €\u202f200. Remove a filter, or clear the search.',
    );
    expect(say('paid:me with:tiago date:3dec has:receipt').text).toBe(
      'No expenses paid by you with Tiago on 3 Dec with a receipt. Remove a filter, or clear the search.',
    );
    expect(say('is:refund date:dec').text).toBe(
      'No refunds in Dec. Remove a filter, or clear the search.',
    );
    expect(say('is:payment paid:tiago').text).toBe(
      'No payments paid by Tiago. Remove a filter, or clear the search.',
    );
    expect(say('@me is:recurring amount:10..20').text).toBe(
      'No recurring expenses of yours of €\u202f10–€\u202f20. Remove a filter, or clear the search.',
    );
  });

  it('falls back when words and filters mix, or a group is not one chip', () => {
    expect(say('taxi >20')).toEqual({ kind: 'other', text: 'Nothing matches your search.' });
    expect(say('(in:food >20) OR paid:me').kind).toBe('other');
    expect(say('-paid:me').kind).toBe('other');
  });
});

describe('payments in the search (is:payment)', () => {
  /** Tiago paid Marta (me) €30.00 on 5 Dec. */
  const payment: PaymentRow = {
    id: 'pay-1',
    date: '2026-12-05',
    fromId: 'tiago',
    toId: 'me',
    fromName: 'Tiago',
    toName: 'Marta',
    amount: 3000,
    currency: 'EUR',
    baseAmount: 3000,
    baseCurrency: 'EUR',
    provisional: false,
    yourSide: 'got',
    pending: false,
  };
  const finds = (query: string, row: PaymentRow = payment) =>
    queryMatcher(new Map([[row.id, paymentDocOf(row)]]), parse(query))(row);

  it('finds a payment by is:payment, and narrows it with the other filters', () => {
    expect(finds('is:payment')).toBe(true);
    expect(finds('is:payment paid:tiago')).toBe(true);
    expect(finds('is:payment paid:me')).toBe(false);
    expect(finds('is:payment with:me')).toBe(true);
    expect(finds('is:payment @me')).toBe(true);
    expect(finds('is:payment @ines.s')).toBe(false);
    expect(finds('is:payment date:dec >20')).toBe(true);
    expect(finds('is:payment before:1dec')).toBe(false);
    expect(finds('is:payment tiago')).toBe(true);
  });

  it('keeps a payment out of expense-only filters', () => {
    expect(finds('is:payment in:food')).toBe(false);
    expect(finds('is:payment is:refund')).toBe(false);
    expect(finds('is:payment has:receipt')).toBe(false);
    expect(finds('is:payment is:pending')).toBe(false);
    expect(finds('is:payment is:pending', { ...payment, pending: true })).toBe(true);
  });

  it('brings payments into a search only when the query asks for them', () => {
    const asks = (query: string) => asksFor(parse(query), 'payment');
    expect(asks('is:payment')).toBe(true);
    expect(asks('taxi OR is:payment')).toBe(true);
    expect(asks('(is:payment paid:me)')).toBe(true);
    expect(asks('')).toBe(false);
    expect(asks('tiago')).toBe(false);
    expect(asks('paid:tiago')).toBe(false);
    expect(asks('-is:payment')).toBe(false);
  });
});
