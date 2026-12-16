export { SplitError, type SplitErrorCode } from './errors';
export {
  SPLIT_ITEM_WEIGHT_MAX,
  SPLIT_MIN_PARTICIPANTS,
  SPLIT_MIN_PAYERS,
  SPLIT_PERCENT_MAX_BP,
  SPLIT_PERCENT_TOTAL_BP,
  SPLIT_SERVICE_DEFAULT,
  SPLIT_WEIGHT_MAX_THOUSANDTHS,
} from './limits';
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
export { SPLIT_HANDLERS } from './registry';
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
  serviceSplitInput,
  serviceSplitOf,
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
