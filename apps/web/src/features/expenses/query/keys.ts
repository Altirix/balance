import { foldText, itemHasText } from '@balance/core';
import { t } from '../../../i18n';
import {
  amountTestLabel,
  dayLabel,
  handleOf,
  inRange,
  parseAmountTest,
  parseDateRange,
  parseDateValue,
  spanLabel,
  type AmountTest,
  type DaySpan,
  type DocAmount,
} from './values';

/**
 * The operators of the expense search (project file balance-design/build/search-syntax.md), as
 * one table: for each key, how it is written, how its value reads, what it matches in an
 * expense, what its chip says, and how the "No ..." sentence says it.
 */

/** A member the search can name: `@ines`, `paid:ines`. */
export interface QueryMember {
  id: string;
  name: string;
  /** What to type after `@` or `paid:`: unique in the group (`ines`, `ines.s`). */
  handle: string;
}

/** A category the search can name: `in:groceries`. */
export interface QueryCategory {
  id: string;
  label: string;
  parentId: string | null;
  /** What to type after `in:`: the folded label with hyphens for spaces (`eating-out`). */
  handle: string;
}

/** What the search needs to read names and dates. */
export interface QueryContext {
  /** `YYYY-MM-DD` in the group's time zone. */
  today: string;
  /** The member this device is: `me`. */
  meId: string;
  members: readonly QueryMember[];
  categories: readonly QueryCategory[];
  /** Group currency, for chip labels such as "Over €50". */
  currency: string;
}

type PersonKey = 'paid' | 'with' | 'involved' | 'owes' | 'owed' | 'by';

/** What the search looks at in one expense. Built once for each version of the list. */
export interface QueryDoc {
  /** Folded words of the expense, one field per line, so a term never spans two fields. */
  text: string;
  /** The expense date, `YYYY-MM-DD`. */
  date: string;
  /** The total in its currency and in the group currency. */
  totals: readonly DocAmount[];
  categoryId: string;
  /** The members on each side: who paid, shares, is in it at all, owes, is owed, or made the
   *  change (Activity; no one for an expense). */
  people: Readonly<Record<PersonKey, ReadonlySet<string>>>;
  /** The `has:`, `is:` and `split:` words it meets: `receipt`, `refund`, `payment`, `shares`. */
  flags: ReadonlySet<string>;
  /** The names of the receipt lines. */
  items: readonly string[];
  currency: string;
}

/** The value of each key once read. */
interface Values {
  person: { memberId: string; name: string; me: boolean };
  category: { categoryIds: ReadonlySet<string>; label: string };
  span: { span: DaySpan };
  amount: { test: AmountTest };
  word: { word: string };
}

/** One sentence part of the "No ..." text: the noun, a word before it, or words after it. */
export interface Part {
  slot: 'category' | 'refunds' | 'payments' | 'recurring' | 'rest';
  text: string;
}

/** Why a value could not be read. */
type ValueProblem = 'member' | 'category' | 'date' | 'amount' | 'currency' | 'choice';

interface KeySpec<V> {
  /** How it is written: `paid:`, `@`, `>`. */
  syntax: readonly string[];
  problem: ValueProblem;
  /** The value after the syntax, or null when it cannot be read. */
  read: (raw: string, ctx: QueryContext, op: string) => V | null;
  matches: (doc: QueryDoc, value: V) => boolean;
  /** The chip of one value, or of an OR of several; null when they do not make one chip. */
  chip: (values: readonly V[], ctx: QueryContext) => string | null;
  /** The sentence part of one value, or of an OR of several; null when there is none. */
  phrase: (values: readonly V[], ctx: QueryContext) => Part | null;
  /** The values offered while one is typed (`paid:ti`). */
  offers?: (ctx: QueryContext) => string[];
}

const c = t.search.chips;
const p = t.search.empty.phrase;
const rest = (text: string): Part => ({ slot: 'rest', text });

/** A table row, typed by the value it reads. */
const keySpec = <V>(spec: KeySpec<V>) => spec;

/** A chip or phrase that only one value makes. */
function one<V, R>(make: (value: V, ctx: QueryContext) => R) {
  return (values: readonly V[], ctx: QueryContext) => {
    const [only] = values;
    return values.length === 1 && only !== undefined ? make(only, ctx) : null;
  };
}

/** The member a value names: `me`, a handle, or a full name that only one member has. */
export function findMember(value: string, ctx: QueryContext): QueryMember | null {
  const key = handleOf(value);
  if (key === 'me') return ctx.members.find((m) => m.id === ctx.meId) ?? null;
  const byName = ctx.members.filter((m) => handleOf(m.name) === key);
  const found = ctx.members.find((m) => m.handle === key) ?? (byName.length === 1 && byName[0]);
  return found || null;
}

/** The category a value names, by handle or label. */
export function findCategory(value: string, ctx: QueryContext): QueryCategory | null {
  const key = handleOf(value);
  return ctx.categories.find((cat) => cat.handle === key || handleOf(cat.label) === key) ?? null;
}

/** `me` first, then the other members' handles. */
const memberOffers = (ctx: QueryContext) => [
  'me',
  ...ctx.members.filter((m) => m.id !== ctx.meId).map((m) => m.handle),
];

/** What a member key says when it names only me, in a chip and in the sentence. */
const PEOPLE = {
  paid: { chipMe: c.paidMe, phraseMe: null },
  with: { chipMe: c.withMe, phraseMe: null },
  involved: { chipMe: c.involvedMe, phraseMe: p.mine },
  owes: { chipMe: c.owesMe, phraseMe: p.owesYou },
  owed: { chipMe: c.owedMe, phraseMe: p.owedYou },
  by: { chipMe: c.byMe, phraseMe: p.byYou },
} as const satisfies Record<PersonKey, { chipMe: string; phraseMe: string | null }>;

function person(key: PersonKey, syntax: string): KeySpec<Values['person']> {
  const { chipMe, phraseMe } = PEOPLE[key];
  const onlyMe = (values: readonly Values['person'][]) => values.length === 1 && values[0]?.me;
  return {
    syntax: [syntax],
    problem: 'member',
    read: (raw, ctx) => {
      const member = findMember(raw, ctx);
      return member && { memberId: member.id, name: member.name, me: member.id === ctx.meId };
    },
    matches: (doc, value) => doc.people[key].has(value.memberId),
    chip: (values) =>
      onlyMe(values) ? chipMe : c[key](c.or(values.map((v) => (v.me ? c.me : v.name)))),
    phrase: (values) =>
      rest(
        onlyMe(values) && phraseMe !== null
          ? phraseMe
          : p[key](values.map((v) => (v.me ? p.you : v.name)).join(p.or)),
      ),
    offers: memberOffers,
  };
}

/** `date:`, `after:` or `before:`: the days of the value, and how an expense date meets them. */
function dated(
  key: 'date' | 'after' | 'before',
  read: (raw: string, today: string) => DaySpan | null,
  matches: (date: string, span: DaySpan) => boolean,
): KeySpec<Values['span']> {
  return {
    syntax: [`${key}:`],
    problem: 'date',
    read: (raw, ctx) => {
      const span = read(raw, ctx.today);
      return span && { span };
    },
    matches: (doc, value) => matches(doc.date, value.span),
    chip: one(({ span }, ctx) => {
      const when = spanLabel(span, ctx.today);
      return key === 'date' ? when : c[key](when);
    }),
    phrase: one(({ span }, ctx) => {
      const when = spanLabel(span, ctx.today);
      return rest(key === 'date' ? onDays(span, when, ctx) : p[key](when));
    }),
  };
}

/** `on 3 Dec`, `in Dec`, or `from 3 Jun to 7 Jun`. */
function onDays(span: DaySpan, when: string, ctx: QueryContext): string {
  if (span.from === span.to) return p.on(when);
  if (!when.includes('–')) return p.inPeriod(when);
  return p.range(dayLabel(span.from, ctx.today), dayLabel(span.to, ctx.today));
}

/** A key with a fixed list of values: the chip and sentence part of each. */
function choice(
  syntax: string,
  chips: Readonly<Record<string, string>>,
  parts: Readonly<Record<string, Part>>,
): KeySpec<Values['word']> {
  return {
    syntax: [syntax],
    problem: 'choice',
    read: (raw) => {
      const word = foldText(raw);
      return Object.hasOwn(chips, word) ? { word } : null;
    },
    matches: (doc, value) => doc.flags.has(value.word),
    chip: one((value) => chips[value.word] ?? null),
    phrase: one((value) => parts[value.word] ?? null),
  };
}

const AMOUNT_CHIP = { ...c, exact: (amount: string) => amount };

/** The search keys and their rows. */
const TABLE = {
  paid: person('paid', 'paid:'),
  with: person('with', 'with:'),
  involved: person('involved', '@'),
  owes: person('owes', 'owes:'),
  owed: person('owed', 'owed:'),
  by: person('by', 'by:'),
  in: keySpec({
    syntax: ['in:'],
    problem: 'category',
    read: (raw, ctx) => {
      const found = findCategory(raw, ctx);
      if (found === null) return null;
      const ids = ctx.categories.filter((cat) => cat.parentId === found.id).map((cat) => cat.id);
      return { categoryIds: new Set([found.id, ...ids]), label: found.label };
    },
    matches: (doc, value) => value.categoryIds.has(doc.categoryId),
    chip: (values) => c.in(c.or(values.map((v) => v.label))),
    phrase: (values) => ({
      slot: 'category',
      text: values.map((v) => v.label.toLowerCase()).join(p.or),
    }),
    offers: (ctx) => ctx.categories.map((cat) => cat.handle),
  }),
  date: dated('date', parseDateRange, (day, span) => day >= span.from && day <= span.to),
  after: dated('after', parseDateValue, (day, span) => day > span.to),
  before: dated('before', parseDateValue, (day, span) => day < span.from),
  amount: keySpec({
    syntax: ['amount:', '>=', '<=', '>', '<'],
    problem: 'amount',
    read: (raw, _, op) => {
      const test = parseAmountTest(raw, op);
      return test && { test };
    },
    matches: (doc, value) => doc.totals.some((total) => inRange(total, value.test)),
    chip: one((value, ctx) => amountTestLabel(value.test, ctx.currency, AMOUNT_CHIP)),
    phrase: one((value, ctx) =>
      rest(amountTestLabel(value.test, ctx.currency, { ...p, exact: p.of })),
    ),
  }),
  has: choice(
    'has:',
    { receipt: c.hasReceipt, note: c.hasNote },
    { receipt: rest(p.hasReceipt), note: rest(p.hasNote) },
  ),
  item: keySpec({
    syntax: ['item:'],
    problem: 'choice',
    read: (raw) => ({ word: foldText(raw) }),
    matches: (doc, value) => doc.items.some((item) => itemHasText(item, value.word)),
    chip: one((value) => c.item(value.word)),
    phrase: one((value) => rest(p.item(value.word))),
  }),
  split: choice('split:', c.split, {
    equal: rest(p.split.equal),
    shares: rest(p.split.shares),
    exact: rest(p.split.exact),
  }),
  cur: keySpec({
    syntax: ['cur:'],
    problem: 'currency',
    read: (raw) => (/^[a-z]{3}$/i.test(raw) ? { word: raw.toUpperCase() } : null),
    matches: (doc, value) => doc.currency === value.word,
    chip: one((value) => c.currency(value.word)),
    phrase: one((value) => rest(p.currency(value.word))),
  }),
  is: choice(
    'is:',
    {
      recurring: c.recurring,
      pending: c.pending,
      refund: c.refund,
      payment: c.payment,
      expense: c.expense,
      edit: c.edit,
    },
    {
      recurring: { slot: 'recurring', text: p.recurring },
      expense: rest(p.expenses),
      edit: rest(p.edits),
      pending: rest(p.pending),
      refund: { slot: 'refunds', text: p.refunds },
      payment: { slot: 'payments', text: p.payments },
    },
  ),
};

/** Which kind of value each key reads. */
type KeyValues = {
  [K in keyof typeof TABLE]: (typeof TABLE)[K] extends KeySpec<infer V> ? V : never;
};

/** The search keys, typed so that a key's row takes that key's value. */
const QUERY_KEYS: { [K in keyof KeyValues]: KeySpec<KeyValues[K]> } = TABLE;

type QueryKey = keyof KeyValues;

/** A value the search cannot read: a red chip that matches nothing. `op` is what came before it. */
export interface ErrorFilter {
  key: 'error';
  problem: ValueProblem;
  value: string;
  op: string;
}

/** The filter of one key, with its value read. */
type FilterOf<K extends QueryKey> = { [P in K]: { key: P } & KeyValues[P] }[K];

/** One finished operator, with its value read. */
export type Filter = FilterOf<QueryKey> | ErrorFilter;

/** A filter whose value was read. */
type KeyFilter = Exclude<Filter, ErrorFilter>;

export function isKeyFilter(filter: Filter): filter is KeyFilter {
  return filter.key !== 'error';
}

/** The table row of a key, typed by its value. */
export function specOf<K extends QueryKey>(key: K): KeySpec<KeyValues[K]> {
  return QUERY_KEYS[key];
}

/**
 * The filter of a key from the text of its value, or null when the value cannot be read.
 * `op` is the syntax it was written with.
 */
export function readFilter<K extends QueryKey>(
  key: K,
  raw: string,
  ctx: QueryContext,
  op: string,
): FilterOf<K> | null {
  const value = specOf(key).read(raw, ctx, op);
  return value === null ? null : { key, ...value };
}

function isQueryKey(key: string): key is QueryKey {
  return Object.hasOwn(QUERY_KEYS, key);
}

/** Every way to write a key, longest first, so `>=` is tried before `>`. */
export const SYNTAX: readonly { text: string; key: QueryKey }[] = Object.entries(QUERY_KEYS)
  .flatMap(([key, spec]) => (isQueryKey(key) ? spec.syntax.map((text) => ({ text, key })) : []))
  .sort((a, b) => b.text.length - a.text.length);

/** True when the expense meets one filter. An error filter meets nothing. */
export function filterMatches(doc: QueryDoc, filter: Filter): boolean {
  return filter.key !== 'error' && specOf(filter.key).matches(doc, filter);
}
