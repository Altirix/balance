/** The expense search: operators, chips, hints and the "Filter instead?" card. */
export {
  filterLabel,
  hintParts,
  hintText,
  queryChips,
  removeSpan,
  type QueryChip,
} from './chips';
export { queryDocOf, queryDocs, type QueryDoc } from './doc';
export { queryMatcher } from './match';
export type {
  ParsedQuery,
  QueryContext,
  QueryHint,
  QueryNode,
} from './model';
export { parseSearch } from './parse';
export { suggestFilter, type QuerySuggestion } from './suggest';
export { queryContextOf, memberHandles } from './context';
export { noResultsText, type NoResults } from './explain';
