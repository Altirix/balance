/** The expense search: operators, chips, hints, the filter sheets and the "Filter instead?" card. */
export { asksFor, itemWordsOf, paymentDocOf, queryContextOf, queryDocs, queryMatcher } from './doc';
export type { QueryContext, QueryDoc } from './keys';
export { parseSearch, type ParsedQuery } from './parse';
export * from './sheets';
export { suggestFilter } from './suggest';
export {
  hintParts,
  noResultsText,
  queryChips,
  removeSpan,
  type NoResults,
  type QueryChip,
} from './text';
