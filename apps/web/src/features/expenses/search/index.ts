import type { ExpenseRow } from '../view';
import { docMatches, type SearchDoc } from './match';
import type { SearchTerm } from './parse';

export { searchDocOf, searchDocs } from './doc';
export { docMatches, type SearchDoc } from './match';
export { parseAmount, parseQuery, type SearchTerm } from './parse';
/** A test for one row: true when the row's search data meets every term. */
export function rowMatcher(
  docs: ReadonlyMap<string, SearchDoc>,
  terms: readonly SearchTerm[],
): (row: ExpenseRow) => boolean {
  if (terms.length === 0) return () => true;
  return (row) => {
    const doc = docs.get(row.id);
    return doc !== undefined && docMatches(doc, terms);
  };
}
