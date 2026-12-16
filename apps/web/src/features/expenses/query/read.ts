import { foldText } from '../search/parse';
import type {
  Filter,
  HasKind,
  IsKind,
  PersonKey,
  QueryCategory,
  QueryContext,
  QueryMember,
  SplitKind,
} from './model';
import { parseAmountValue, parseComparison, parseDateRange, parseDateValue } from './values';

/**
 * Reads one word of the search as an operator (project file balance-design/build/search-syntax.md).
 * A word is an operator only when it is written as one: `key:value`, `@name`, or `>50`. Anything
 * else is text, and nothing is read two ways.
 */

/** What one word is: text, a filter, nothing yet (an operator still being typed), or an unknown key. */
export type WordReading =
  | { kind: 'text' }
  | { kind: 'filter'; filter: Filter }
  | { kind: 'empty' }
  | { kind: 'unknown-key'; key: string };

const PERSON_KEYS: readonly PersonKey[] = ['paid', 'with', 'owes', 'owed'];
const HAS: readonly HasKind[] = ['receipt', 'note'];
const IS: readonly IsKind[] = ['recurring', 'pending', 'refund'];
const SPLITS: readonly SplitKind[] = ['equal', 'shares', 'exact'];

/** The keys the search knows, in the order the token row offers them. */
export const QUERY_KEYS = [
  'paid',
  'with',
  'in',
  'owes',
  'owed',
  'date',
  'after',
  'before',
  'amount',
  'has',
  'item',
  'split',
  'cur',
  'is',
] as const;

const KEYS: ReadonlySet<string> = new Set(QUERY_KEYS);

/** A value without its quotes: `"eating out"` is `eating out`. */
export function unquote(raw: string): string {
  return raw.replace(/"/g, '').trim().replace(/\s+/g, ' ');
}

/** A name or label as the search compares it: folded, with hyphens for spaces. */
export function handleOf(text: string): string {
  return foldText(text).trim().replace(/\s+/g, '-');
}

/** The member a value names: `me`, a handle, or a full name. Null when none does. */
export function findMember(value: string, ctx: QueryContext): QueryMember | null {
  const key = handleOf(value);
  if (key === 'me') return ctx.members.find((m) => m.id === ctx.meId) ?? null;
  const byHandle = ctx.members.find((m) => m.handle === key);
  if (byHandle !== undefined) return byHandle;
  const byName = ctx.members.filter((m) => handleOf(m.name) === key);
  return byName.length === 1 ? (byName[0] as QueryMember) : null;
}

/** The category a value names, by handle or label. Null when none does. */
export function findCategory(value: string, ctx: QueryContext): QueryCategory | null {
  const key = handleOf(value);
  return ctx.categories.find((c) => c.handle === key || handleOf(c.label) === key) ?? null;
}

function person(key: PersonKey, value: string, ctx: QueryContext): Filter {
  const member = findMember(value, ctx);
  if (member === null) return { key: 'error', problem: 'member', value, op: '' };
  return { key, memberId: member.id, me: member.id === ctx.meId, name: member.name };
}

function category(value: string, ctx: QueryContext): Filter {
  const found = findCategory(value, ctx);
  if (found === null) return { key: 'error', problem: 'category', value, op: '' };
  const ids = new Set([found.id]);
  for (const c of ctx.categories) if (c.parentId === found.id) ids.add(c.id);
  return { key: 'in', categoryIds: ids, label: found.label };
}

function date(key: 'date' | 'after' | 'before', value: string, ctx: QueryContext): Filter {
  const span = key === 'date' ? parseDateRange(value, ctx.today) : parseDateValue(value, ctx.today);
  if (span === null) return { key: 'error', problem: 'date', value, op: '' };
  return { key: 'date', span, how: key === 'date' ? 'on' : key };
}

function choice<T extends string>(
  list: readonly T[],
  value: string,
  make: (v: T) => Filter,
): Filter {
  const v = foldText(value) as T;
  return list.includes(v) ? make(v) : { key: 'error', problem: 'choice', value, op: '' };
}

/** The filter of a known key and its value, which is not empty. */
function filterOf(key: string, value: string, ctx: QueryContext): Filter {
  if ((PERSON_KEYS as readonly string[]).includes(key)) return person(key as PersonKey, value, ctx);
  switch (key) {
    case 'in':
      return category(value, ctx);
    case 'date':
    case 'after':
    case 'before':
      return date(key, value, ctx);
    case 'amount': {
      const test = parseAmountValue(value);
      return test === null
        ? { key: 'error', problem: 'amount', value, op: '' }
        : { key: 'amount', test, how: 'exact' };
    }
    case 'has':
      return choice(HAS, value, (what) => ({ key: 'has', what }));
    case 'is':
      return choice(IS, value, (what) => ({ key: 'is', what }));
    case 'split':
      return choice(SPLITS, value, (kind) => ({ key: 'split', kind }));
    case 'cur':
      return /^[a-z]{3}$/i.test(value)
        ? { key: 'cur', code: value.toUpperCase() }
        : { key: 'error', problem: 'currency', value, op: '' };
    default:
      return { key: 'item', text: foldText(value) };
  }
}

const COMPARISON = /^(>=|<=|>|<)(.*)$/;
const KEYED = /^([^:"]+):(.*)$/;

/** The filter, with what came before its value when it is an error. */
function withOp(filter: Filter, op: string): WordReading {
  return { kind: 'filter', filter: filter.key === 'error' ? { ...filter, op } : filter };
}

/** Reads one unquoted word. */
export function readWord(word: string, ctx: QueryContext): WordReading {
  if (word.startsWith('@')) {
    const value = unquote(word.slice(1));
    return value === '' ? { kind: 'empty' } : withOp(person('involved', value, ctx), '@');
  }
  const cmp = COMPARISON.exec(word);
  if (cmp !== null) {
    const raw = cmp[2] ?? '';
    if (raw === '') return { kind: 'empty' };
    const test = parseComparison(cmp[1] ?? '>', raw);
    const filter: Filter =
      test === null
        ? { key: 'error', problem: 'amount', value: raw, op: cmp[1] ?? '>' }
        : { key: 'amount', test, how: 'compare' };
    return { kind: 'filter', filter };
  }
  const keyed = KEYED.exec(word);
  if (keyed === null) return { kind: 'text' };
  const key = keyed[1] ?? '';
  // A time such as 10:30 is text: its key is a number.
  if (!/^\p{L}+$/u.test(key)) return { kind: 'text' };
  const folded = key.toLowerCase();
  if (!KEYS.has(folded)) return { kind: 'unknown-key', key };
  const value = unquote(keyed[2] ?? '');
  return value === '' ? { kind: 'empty' } : withOp(filterOf(folded, value, ctx), `${folded}:`);
}
