import { categoryById, isSeedCategory, type SeedCategoryId } from '@balance/schema';
import type { ProjectionState } from '../projection/state';
import { categoryParentId } from '../summary';
import { CATEGORY_KEYWORDS } from './keywords';

/**
 * Category suggestion from an expense description (D41), on the device: the group's own
 * history first, then the built-in words of `keywords.ts`. No clear category means no suggestion.
 */

export { CATEGORY_KEYWORDS };

/** How many of the latest expenses with the same words the history rule looks at. */
export const SUGGEST_HISTORY_WINDOW = 5;
/** Shortest stem before a "*" in a keyword. */
export const MIN_PREFIX_LENGTH = 4;

export type SuggestionSource = 'history' | 'keyword';

export interface CategorySuggestion {
  /** Entity ID of a default category, or a custom category ID. */
  readonly categoryId: string;
  readonly source: SuggestionSource;
}

export interface HistoryUse {
  readonly categoryId: string;
  readonly date: string;
  readonly expenseId: string;
}

/** Earlier expenses by `descriptionKey` of their title, the latest first. */
export type CategoryHistory = ReadonlyMap<string, readonly HistoryUse[]>;

const STOP_WORDS = new Set('a an and at by for from in my of on or our per the to with'.split(' '));
const MONTHS = new Set(
  [
    'january february march april may june july august september october november december',
    'jan feb mar apr jun jul aug sep sept oct nov dec',
  ]
    .join(' ')
    .split(' '),
);

/**
 * Lower-case words without accents; "&" reads as "and", apostrophes go ("Sainsbury's" is
 * "sainsburys"), anything else that is not a letter or digit splits words.
 */
export function descriptionWords(text: string): string[] {
  return text
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replace(/['’`]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w !== '');
}

/**
 * What the history rule compares: the words without digits, month names and small words, each
 * without a plural "s" (on words over 3 letters), once each, sorted. So "Tesco shop 12/03" and
 * "shop at Tesco" match.
 */
export function descriptionKey(text: string): string {
  const words = descriptionWords(text)
    .filter((w) => !/\p{N}/u.test(w) && !MONTHS.has(w) && !STOP_WORDS.has(w))
    .map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
  return [...new Set(words)].sort().join(' ');
}

/** True when a picker may offer the category: a default, or a live custom one under a live parent. */
function offered(state: Pick<ProjectionState, 'categories'>, id: string): boolean {
  const live = (key: string) =>
    isSeedCategory(key) ||
    (Object.hasOwn(state.categories, key) && state.categories[key]?.archived === false);
  const parentId = categoryParentId(state, id);
  return live(id) && (parentId === null || live(parentId));
}

const OTHER_ID = categoryById('other').entityId;

/**
 * Every non-deleted expense by the key of its title, latest first (date, then UUIDv7 ID).
 * Expenses filed under Other (where a new expense starts) or under a category no picker offers
 * now say nothing, so they are left out.
 */
export function categoryHistory(
  state: Pick<ProjectionState, 'expenses' | 'categories'>,
): CategoryHistory {
  const out = new Map<string, HistoryUse[]>();
  for (const { id, deleted, data } of Object.values(state.expenses)) {
    const key = descriptionKey(data.title);
    if (deleted || key === '' || data.category_id === OTHER_ID) continue;
    if (!offered(state, data.category_id)) continue;
    const list = out.get(key) ?? [];
    out.set(key, list);
    list.push({ categoryId: data.category_id, date: data.expense_date, expenseId: id });
  }
  const newer = (a: HistoryUse, b: HistoryUse) =>
    a.date !== b.date ? (a.date < b.date ? 1 : -1) : a.expenseId < b.expenseId ? 1 : -1;
  for (const list of out.values()) list.sort(newer);
  return out;
}

/**
 * The category most of the latest `SUGGEST_HISTORY_WINDOW` same-key expenses used; a tie goes to
 * the one used most recently.
 */
export function historySuggestion(history: CategoryHistory, text: string): string | null {
  const uses = (history.get(descriptionKey(text)) ?? []).slice(0, SUGGEST_HISTORY_WINDOW);
  const counts = new Map<string, number>();
  for (const { categoryId } of uses) counts.set(categoryId, (counts.get(categoryId) ?? 0) + 1);
  let best: string | null = null;
  for (const { categoryId } of uses) {
    if ((counts.get(categoryId) ?? 0) > (best === null ? 0 : (counts.get(best) ?? 0))) {
      best = categoryId;
    }
  }
  return best;
}

interface KeywordWord {
  readonly text: string;
  /** Written with a trailing "*": matches any word that starts with it. */
  readonly prefix: boolean;
}

/** Parses one keyword entry; throws on one the rules in `keywords.ts` do not allow. */
export function parseKeyword(raw: string): KeywordWord[] {
  return raw.split(' ').map((part) => {
    const prefix = part.endsWith('*');
    const text = prefix ? part.slice(0, -1) : part;
    const clean = descriptionWords(text);
    if (clean.length !== 1 || clean[0] !== text || (prefix && text.length < MIN_PREFIX_LENGTH)) {
      throw new Error(`Bad category keyword: ${raw}`);
    }
    return { text, prefix };
  });
}

const KEYWORDS = Object.entries(CATEGORY_KEYWORDS).flatMap(([seedId, list]) =>
  (list ?? []).map((raw) => ({ words: parseKeyword(raw), seedId: seedId as SeedCategoryId })),
);

function wordMatches({ text, prefix }: KeywordWord, token: string): boolean {
  if (prefix) return token.startsWith(text);
  return token === text || token === `${text}s` || token === `${text}es`;
}

/**
 * Finds every keyword entry in the text. A hit inside a longer hit is dropped ("tesco" inside
 * "tesco mobile"), and a top-level category is dropped when one of its sub-categories is hit.
 * Exactly one category left is the suggestion (its entity ID); none or several mean none.
 */
export function keywordSuggestion(text: string): string | null {
  const tokens = descriptionWords(text);
  const hits: { seedId: string; start: number; end: number }[] = [];
  for (const { words, seedId } of KEYWORDS) {
    for (let start = 0; start + words.length <= tokens.length; start += 1) {
      if (words.every((w, i) => wordMatches(w, tokens[start + i] as string))) {
        hits.push({ seedId, start, end: start + words.length });
      }
    }
  }
  const inLonger = (h: (typeof hits)[number]) =>
    hits.some((o) => o.end - o.start > h.end - h.start && o.start <= h.start && h.end <= o.end);
  const ids = new Set(hits.filter((h) => !inLonger(h)).map((h) => h.seedId));
  for (const id of [...ids]) {
    const parent = categoryById(id).parent;
    if (parent !== undefined) ids.delete(parent);
  }
  const [only] = ids;
  return ids.size === 1 && only !== undefined ? categoryById(only).entityId : null;
}

/** History first, built-in words second (D41). */
export function suggestCategory(history: CategoryHistory, text: string): CategorySuggestion | null {
  const fromHistory = historySuggestion(history, text);
  if (fromHistory !== null) return { categoryId: fromHistory, source: 'history' };
  const fromKeyword = keywordSuggestion(text);
  return fromKeyword === null ? null : { categoryId: fromKeyword, source: 'keyword' };
}
