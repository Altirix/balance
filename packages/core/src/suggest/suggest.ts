import { categoryById, isSeedCategory, type SeedCategoryId } from '@balance/schema';
import type { ProjectionState } from '../projection/state';
import { categoryParentId } from '../summary/category';
import { CATEGORY_KEYWORDS } from './keywords';

/**
 * Category suggestion from an expense description (D41). Pure and on the device: no network, no
 * model. Two sources, the group's own history first, then the built-in words of `keywords.ts`.
 * When neither gives one clear category, there is no suggestion.
 */

/** How many of the latest expenses with the same words the history rule looks at. */
export const SUGGEST_HISTORY_WINDOW = 5;

/** Where a suggestion came from. */
export type SuggestionSource = 'history' | 'keyword';

export interface CategorySuggestion {
  /** The stored `category_id`: the entity ID of a default category, or a custom category ID. */
  readonly categoryId: string;
  readonly source: SuggestionSource;
}

/** One earlier expense that the history rule can count. */
export interface HistoryUse {
  readonly categoryId: string;
  readonly date: string;
  readonly expenseId: string;
}

/** Earlier expenses by `descriptionKey` of their title, the latest first. */
export type CategoryHistory = ReadonlyMap<string, readonly HistoryUse[]>;

const MARKS = /\p{M}+/gu;
const APOSTROPHES = /['’`]/g;
const NOT_WORD = /[^\p{L}\p{N}]+/u;
const DIGIT = /\p{N}/u;

/** Small words that do not change what a description is about. */
const STOP_WORDS: ReadonlySet<string> = new Set([
  'a',
  'an',
  'and',
  'at',
  'by',
  'for',
  'from',
  'in',
  'my',
  'of',
  'on',
  'or',
  'our',
  'per',
  'the',
  'to',
  'with',
]);

/** Month names, so "Rent March" and "Rent April" are the same description. */
const MONTHS: ReadonlySet<string> = new Set([
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
  'jan',
  'feb',
  'mar',
  'apr',
  'jun',
  'jul',
  'aug',
  'sep',
  'sept',
  'oct',
  'nov',
  'dec',
]);

/**
 * The words of a description: accents removed, lower case, "&" read as "and", apostrophes
 * dropped ("Sainsbury's" is "sainsburys"), and every other character that is not a letter or a
 * digit splits words. Linear in the length of the text.
 */
export function descriptionWords(text: string): string[] {
  return text
    .normalize('NFKD')
    .replace(MARKS, '')
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replace(APOSTROPHES, '')
    .split(NOT_WORD)
    .filter((w) => w !== '');
}

/** A plural "s" off a word of more than 3 letters ("bills" is "bill", "gas" stays). */
function singular(word: string): string {
  return word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word;
}

/**
 * The key that the history rule compares: the words of `descriptionWords` without words that hold
 * a digit (amounts, dates, references), month names and small words, each without a plural "s",
 * each once, sorted. So "Tesco shop 12/03" and "shop at Tesco" have the same key. Empty when no
 * word is left.
 */
export function descriptionKey(text: string): string {
  const words = descriptionWords(text).filter(
    (w) => !DIGIT.test(w) && !MONTHS.has(w) && !STOP_WORDS.has(w),
  );
  return [...new Set(words.map(singular))].sort().join(' ');
}

/** True when a picker may offer the category: a default one, or a live custom one (D37). */
function offered(state: Pick<ProjectionState, 'categories'>, id: string): boolean {
  if (isSeedCategory(id)) return true;
  const own = Object.hasOwn(state.categories, id) ? state.categories[id] : undefined;
  if (own === undefined || own.archived) return false;
  const parentId = categoryParentId(state, id);
  if (parentId === null || isSeedCategory(parentId)) return true;
  const parent = Object.hasOwn(state.categories, parentId) ? state.categories[parentId] : undefined;
  return parent !== undefined && !parent.archived;
}

const OTHER_ID = categoryById('other').entityId;

/** Latest first: by expense date, then by ID (a UUIDv7 grows with time). */
function newerFirst(a: HistoryUse, b: HistoryUse): number {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  return a.expenseId < b.expenseId ? 1 : a.expenseId > b.expenseId ? -1 : 0;
}

/**
 * The history index of a group: every expense that is not deleted, by the key of its title.
 * Left out: expenses filed under Other (the category a new expense starts with, so it says
 * nothing), and expenses whose category a picker would not offer now (an archived custom category,
 * or a sub-category of one, or an unknown ID).
 */
export function categoryHistory(
  state: Pick<ProjectionState, 'expenses' | 'categories'>,
): CategoryHistory {
  const out = new Map<string, HistoryUse[]>();
  for (const expense of Object.values(state.expenses)) {
    if (expense.deleted) continue;
    const categoryId = expense.data.category_id;
    if (categoryId === OTHER_ID || !offered(state, categoryId)) continue;
    const key = descriptionKey(expense.data.title);
    if (key === '') continue;
    const use = { categoryId, date: expense.data.expense_date, expenseId: expense.id };
    const list = out.get(key);
    if (list === undefined) out.set(key, [use]);
    else list.push(use);
  }
  for (const list of out.values()) list.sort(newerFirst);
  return out;
}

/**
 * History rule: take the latest `SUGGEST_HISTORY_WINDOW` expenses whose title has the same
 * `descriptionKey`. The category that most of them used wins; on a tie, the one that the latest of
 * the tied categories used. Null when no earlier expense has the same key.
 */
export function historySuggestion(history: CategoryHistory, text: string): string | null {
  const key = descriptionKey(text);
  if (key === '') return null;
  const uses = (history.get(key) ?? []).slice(0, SUGGEST_HISTORY_WINDOW);
  const counts = new Map<string, number>();
  for (const use of uses) counts.set(use.categoryId, (counts.get(use.categoryId) ?? 0) + 1);
  let best: string | null = null;
  let bestCount = 0;
  // `uses` is latest first, so the first category to reach a count keeps a tie.
  for (const use of uses) {
    const count = counts.get(use.categoryId) ?? 0;
    if (count > bestCount) {
      best = use.categoryId;
      bestCount = count;
    }
  }
  return best;
}

/** One word of a keyword entry. */
interface KeywordWord {
  readonly text: string;
  /** True for a word written with a trailing "*": it matches any word that starts with it. */
  readonly prefix: boolean;
}

interface KeywordEntry {
  readonly words: readonly KeywordWord[];
  readonly seedId: SeedCategoryId;
}

/** Shortest stem before a "*". */
export const MIN_PREFIX_LENGTH = 4;

/** Parses one entry of `CATEGORY_KEYWORDS`. Throws on an entry that the rules do not allow. */
export function parseKeyword(raw: string): KeywordWord[] {
  const parts = raw.split(' ');
  return parts.map((part) => {
    const prefix = part.endsWith('*');
    const text = prefix ? part.slice(0, -1) : part;
    const clean = descriptionWords(text);
    if (clean.length !== 1 || clean[0] !== text || (prefix && text.length < MIN_PREFIX_LENGTH)) {
      throw new Error(`Bad category keyword: ${raw}`);
    }
    return { text, prefix };
  });
}

const KEYWORDS: readonly KeywordEntry[] = Object.entries(CATEGORY_KEYWORDS).flatMap(
  ([seedId, list]) =>
    (list ?? []).map((raw) => ({ words: parseKeyword(raw), seedId: seedId as SeedCategoryId })),
);

function wordMatches(word: KeywordWord, token: string): boolean {
  if (word.prefix) return token.startsWith(word.text);
  return token === word.text || token === `${word.text}s` || token === `${word.text}es`;
}

interface KeywordHit {
  readonly seedId: SeedCategoryId;
  readonly start: number;
  readonly end: number;
}

/**
 * Keyword rule: find every entry of `CATEGORY_KEYWORDS` in the words of the text. A hit that lies
 * inside a longer hit is dropped ("tesco" inside "tesco mobile"). A top-level category is dropped
 * when one of its own sub-categories is also hit ("octopus electricity" is Electricity). When one
 * category is left, it is the suggestion; when none or several are left, there is none. Returns
 * the entity ID of the default category.
 */
export function keywordSuggestion(text: string): string | null {
  const tokens = descriptionWords(text);
  if (tokens.length === 0) return null;
  const hits: KeywordHit[] = [];
  for (const entry of KEYWORDS) {
    const n = entry.words.length;
    for (let start = 0; start + n <= tokens.length; start += 1) {
      if (entry.words.every((w, i) => wordMatches(w, tokens[start + i] as string))) {
        hits.push({ seedId: entry.seedId, start, end: start + n });
      }
    }
  }
  const kept = hits.filter(
    (h) =>
      !hits.some((o) => o.end - o.start > h.end - h.start && o.start <= h.start && h.end <= o.end),
  );
  const ids = new Set(kept.map((h) => h.seedId as string));
  for (const id of [...ids]) {
    const parent = categoryById(id).parent;
    if (parent !== undefined) ids.delete(parent);
  }
  if (ids.size !== 1) return null;
  const [only] = ids;
  return categoryById(only as string).entityId;
}

/**
 * The suggested category for a description, or null (D41). The group's history comes first, the
 * built-in words second. A default category is always offered (defaults cannot be archived), and
 * the history leaves out categories that a picker would not offer.
 */
export function suggestCategory(history: CategoryHistory, text: string): CategorySuggestion | null {
  const fromHistory = historySuggestion(history, text);
  if (fromHistory !== null) return { categoryId: fromHistory, source: 'history' };
  const fromKeyword = keywordSuggestion(text);
  if (fromKeyword !== null) return { categoryId: fromKeyword, source: 'keyword' };
  return null;
}
