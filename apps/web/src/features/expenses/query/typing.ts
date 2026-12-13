import type { QueryContext } from './model';

/**
 * Helpers for typing in the search field: the value suggestions under it while a member or a
 * category is being typed (`paid:i`, `@ti`, `in:gro`), and writing a token or a value in.
 */

/** Most value suggestions shown at once. */
export const MAX_VALUE_SUGGESTIONS = 5;

const MEMBER_KEY = /^(paid|with|owes|owed):(.*)$/;
const CATEGORY_KEY = /^in:(.*)$/;

/** The word being typed: the last one, unless the query ends in a space. */
export function wordBeingTyped(query: string): string {
  return /\s$/.test(query) ? '' : (query.split(/\s+/).pop() ?? '');
}

/** Whole operators (`paid:tiago`) that finish the word being typed. Empty when none fits. */
export function valueSuggestions(query: string, ctx: QueryContext): string[] {
  const word = wordBeingTyped(query);
  let prefix: string;
  let typed: string;
  let pool: string[];
  const member = MEMBER_KEY.exec(word);
  const category = CATEGORY_KEY.exec(word);
  if (word.startsWith('@')) {
    prefix = '@';
    typed = word.slice(1);
    pool = memberValues(ctx);
  } else if (member !== null) {
    prefix = `${member[1] ?? ''}:`;
    typed = member[2] ?? '';
    pool = memberValues(ctx);
  } else if (category !== null) {
    prefix = 'in:';
    typed = category[1] ?? '';
    pool = ctx.categories.map((c) => c.handle);
  } else {
    return [];
  }
  const start = typed.toLowerCase();
  return pool
    .filter((v) => v.startsWith(start) && v !== start)
    .slice(0, MAX_VALUE_SUGGESTIONS)
    .map((v) => prefix + v);
}

/** `me` first, then the other members' handles. */
function memberValues(ctx: QueryContext): string[] {
  return ['me', ...ctx.members.filter((m) => m.id !== ctx.meId).map((m) => m.handle)];
}

/** The query with the word being typed replaced by `operator` and a space. */
export function replaceWordBeingTyped(query: string, operator: string): string {
  const word = wordBeingTyped(query);
  return `${query.slice(0, query.length - word.length)}${operator} `;
}

/**
 * The query with a token added at the end. A key (`paid:`), `@`, `>` and `-` are left open for
 * the value; a whole word (`OR`, `@me`) gets a space after it.
 */
export function addToken(query: string, token: string): string {
  const open = token.endsWith(':') || token === '@' || token === '>' || token === '-';
  const base = query.trimEnd();
  return `${base === '' ? '' : `${base} `}${token}${open ? '' : ' '}`;
}
