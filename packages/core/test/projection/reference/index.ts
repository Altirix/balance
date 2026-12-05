/**
 * Reference fold (test oracle): a frozen copy of the simple immutable projection that copied the
 * record and history maps on every event (before the F2 fix of the M1 security review). It is
 * O(n squared) and kept only so that tests can check the fast fold gives deep-equal results.
 * Do not optimise it and do not import it from src.
 */
export { ProjectionError } from './errors';
export type { InvariantId, InvariantViolation, ProjectionErrorCode } from './errors';
export {
  CONFIRMED_RATE_SOURCE,
  FIRST_SEQ,
  IMPORT_ROLLBACK_REASON,
  PERCENT_SPLIT_TOTAL,
  REPLACEABLE_RATE_SOURCE,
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
  expenseMemberIds,
  splitMemberIds,
  validateExpenseInvariants,
  validateMemberPeriods,
  validateSharesMatchSplit,
  validateSplitInvariants,
  type ExpenseInvariantOptions,
} from './invariants';
export { applyEvent, applyEvents, project } from './project';
export { conflictFlag, currentEntityVersion, stampEvent, type ServerStamp } from './stamp';
export { applyPending, type OptimisticView, type PendingFailure } from './pending';
export {
  entitiesEditedAfterBatch,
  entityAtVersion,
  entityHistory,
  recordContent,
  revisionsOf,
} from './history';
