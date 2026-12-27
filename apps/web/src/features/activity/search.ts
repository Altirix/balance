import { foldText } from '@balance/core';
import { dateInZone } from '../../group/events';
import {
  asksFor,
  parseSearch,
  queryContextOf,
  queryMatcher,
  type QueryContext,
  type QueryDoc,
} from '../expenses/query';
import { dayOf } from './time';
import type { ActivityEntry, ActivityModel, FilterKey } from './types';

/*
 * Activity's search: the Expenses search language over the feed. `@` and `by:` name who made the
 * change, `is:expense`, `is:payment` and `is:edit` its kind, `after:` and `before:` its day.
 */

/** The kind flag (`is:`) of each Activity filter the entry shows under. */
const KIND_FLAGS: Partial<Record<FilterKey, string>> = {
  expenses: 'expense',
  settlements: 'payment',
  edits: 'edit',
};

/** What the search looks at in one entry. */
function docOf(entry: ActivityEntry, timeZone: string): QueryDoc {
  const none = new Set<string>();
  const author = new Set(entry.authorId === null ? [] : [entry.authorId]);
  const flags = entry.filters.flatMap((f) => KIND_FLAGS[f] ?? []);
  if (entry.pending) flags.push('pending');
  const words = [entry.sentence, entry.author, ...entry.meta, entry.amount ?? '', ...entry.lines];
  return {
    text: foldText(words.join('\n')),
    date: dayOf(entry.at, timeZone),
    totals: [],
    categoryId: '',
    people: { paid: none, with: none, involved: author, owes: none, owed: none, by: author },
    flags: new Set(flags),
    items: [],
    currency: '',
  };
}

/** The names, categories and days the search reads, for this member of the group. */
export function activityQueryContext(model: ActivityModel, meId: string): QueryContext {
  return queryContextOf(model.state, meId, dateInZone(model.timeZone, new Date()));
}

/**
 * The entries a query shows, newest first. An import is one entry, until the query asks for
 * expenses or payments: then each imported item is its own.
 */
export function searchActivity(
  model: ActivityModel,
  query: string,
  ctx: QueryContext,
): ActivityEntry[] {
  const parsed = parseSearch(query, ctx);
  const items = asksFor(parsed, 'expense') || asksFor(parsed, 'payment');
  const shown = model.entries.filter((e) =>
    items ? e.filters.some((f) => KIND_FLAGS[f] !== undefined) : e.filters.includes('all'),
  );
  const docs = new Map(shown.map((e) => [e.key, docOf(e, model.timeZone)]));
  const matches = queryMatcher(docs, parsed);
  return shown.filter((e) => matches({ id: e.key }));
}
