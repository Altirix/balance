export { ProjectionError } from './errors';
export type { InvariantId, InvariantViolation, ProjectionErrorCode } from './errors';
export {
  CONFIRMED_RATE_SOURCE,
  FIRST_SEQ,
  IMPORT_ROLLBACK_REASON,
  PERCENT_SPLIT_TOTAL,
  REPLACEABLE_RATE_SOURCE,
  ROLLBACK_PREVIEW_EVENT_ID,
  VERSION_BEFORE_CREATE,
} from './constants';
export { emptyState } from './state';
export type {
  AppliedEnvelope,
  AppliedEvent,
  AppliedEventOf,
  AttachmentRecord,
  BatchRecord,
  BudgetRecord,
  CategoryRecord,
  ConflictNotice,
  EntityRecord,
  EntityRef,
  ExpenseRecord,
  GroupRecord,
  IndexedState,
  MemberRecord,
  PresetRecord,
  ProjectionState,
  RecordByType,
  RecordMap,
  RecordMeta,
  RecurringRecord,
  Revision,
  SettlementRecord,
} from './state';
export { getRecord } from './records';
export {
  categoryParentProblem,
  hasSubcategories,
  type CategoryParentProblem,
} from './category-rules';
export {
  checkBatchCommit,
  closesOpenBatch,
  isBatchMemberEvent,
  repeatsRollback,
} from './apply/batch';
export { checkCommitBeforeWork } from './apply/index';
export {
  expenseMemberIds,
  isOpenReceipt,
  splitMemberIds,
  validateBaseMatchesRate,
  validateExpenseInvariants,
  validateSettlementRate,
  validateMemberPeriods,
  validateOpenReceipt,
  validateSharesMatchSplit,
  validateSplitInvariants,
  receiptPositionViolations,
  type ExpenseInvariantOptions,
  type KnownItemShareOutcome,
} from './invariants';
export { validateStateInvariants } from './state-invariants';
export { applyEvent, applyEvents, project, ProjectionBuilder } from './project';
export { conflictFlag, currentEntityVersion, stampEvent, type ServerStamp } from './stamp';
export { applyPending, type OptimisticView, type PendingFailure } from './pending';
export {
  entitiesEditedAfterBatch,
  entityAtVersion,
  entityHistory,
  recordContent,
  revisionsOf,
} from './history';
export {
  planRollback,
  rollbackBlockReason,
  undoTarget,
  type FieldChange,
  type RollbackBlockReason,
  type RollbackEventBody,
  type RollbackPlan,
  type RollbackPlanOptions,
  type RollbackPreview,
  type RollbackTarget,
} from './rollback';
export {
  countProvisionalRates,
  planRateConfirmations,
  type ExpenseRateConfirmationBody,
  type RateConfirmationBody,
  type RateConfirmationOptions,
  type SettlementRateConfirmationBody,
} from './confirm-rates';
export {
  checkProviderRate,
  providerRateClaim,
  type ProviderRateClaim,
  type ProviderRateVerdict,
} from './rate-claims';
