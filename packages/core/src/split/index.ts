export { SplitError, type SplitErrorCode } from './errors';
export type {
  PayerLine,
  ResolvedSplitContext,
  ShareLine,
  SplitContext,
  SplitHandler,
  SplitHandlerRegistry,
  SplitInputsOf,
} from './types';
export { equalShares, exactShares, percentShares, weightShares } from './methods';
export { SPLIT_HANDLERS } from './methods';
export { computeShares, itemShareOutcome, type ItemShareOutcome } from './compute';
export { splitAmongPayers, validatePayerLines } from './payers';
export {
  allocateByPrice,
  assertReceiptSize,
  itemAssignmentIssue,
  itemShares,
  itemSplitMemberIds,
  itemSplitPreview,
  openReceiptError,
  receiptAssigneeEntries,
  receiptFees,
  serviceSplitInput,
  chargeSplitInput,
  chargeSplitOf,
  serviceSplitOf,
  SPLIT_SERVICE_DEFAULT,
  type ItemAmounts,
  type ItemAssignmentIssue,
  type ItemLineTax,
  type ItemMemberBreakdown,
  type ItemMemberTax,
  type ItemSplitInputs,
  type ItemSplitPreview,
  type ItemTaxGroupSummary,
  type ItemTaxTotals,
} from './item';
