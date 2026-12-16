import { useCallback, useRef } from 'react';
import type { ProjectionState } from '@balance/core';
import {
  parseSearch,
  queryDocs,
  queryMatcher,
  type QueryContext,
  type QueryDoc,
} from '../../features/expenses/query';
import type { ExpenseRow } from '../../features/expenses/view';
import { filterRows } from './list-model';

/** What the search reads from each row, built on first use and again only when the list changes. */
export function useQueryDocs(
  state: ProjectionState,
  rows: readonly ExpenseRow[],
): () => ReadonlyMap<string, QueryDoc> {
  const built = useRef<{ rows: readonly ExpenseRow[]; docs: ReadonlyMap<string, QueryDoc> } | null>(
    null,
  );
  return useCallback(() => {
    if (built.current?.rows !== rows) built.current = { rows, docs: queryDocs(state, rows) };
    return built.current.docs;
  }, [state, rows]);
}

/** The rows a query shows. */
export function rowsFor(
  rows: readonly ExpenseRow[],
  docsOf: () => ReadonlyMap<string, QueryDoc>,
  query: string,
  ctx: QueryContext,
): ExpenseRow[] {
  const parsed = parseSearch(query, ctx);
  return parsed.terms.length === 0 ? [...rows] : filterRows(rows, queryMatcher(docsOf(), parsed));
}
