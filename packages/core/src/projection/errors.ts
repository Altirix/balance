/**
 * Invariant IDs from the data model invariants table (section 7), plus SHARES_MATCH_SPLIT:
 * the stored shares equal what the split method gives (04 Algorithms sections 2 and 3), and
 * BASE_MATCHES_RATE: the base amounts follow from the stored rate (04 Algorithms section 4.3),
 * and RATE_DATE_IN_WINDOW: the rate date of a rate confirmation is the entity date or an earlier
 * day within the look-back window (04 Algorithms section 4.5). I21 is the open receipt rule:
 * an item split whose assignment is not complete has shares equal to its payer lines. I22 is
 * the budget rule: one budget for each scope, and the scope of a budget never changes. I24 is the
 * receipt position rule: every line position names a kept receipt picture, inside its bounds.
 * I25 is the category rule: a custom category never takes the ID of a default category. I27 is
 * the sub-category rule: one level only (D37). I29 is the refund link rule (`refund/rules.ts`).
 */
export type InvariantId =
  | 'I04'
  | 'I05'
  | 'I06'
  | 'I07'
  | 'I08'
  | 'I10'
  | 'I11'
  | 'I12'
  | 'I13'
  | 'I14'
  | 'I15'
  | 'I17'
  | 'I21'
  | 'I22'
  | 'I24'
  | 'I25'
  | 'I27'
  | 'I29'
  | 'SHARES_MATCH_SPLIT'
  | 'BASE_MATCHES_RATE'
  | 'RATE_DATE_IN_WINDOW';

/** One failed invariant check. */
export interface InvariantViolation {
  readonly invariant: InvariantId;
  readonly message: string;
}

/** Stable reasons for a rejected event. */
export type ProjectionErrorCode =
  | 'WRONG_GROUP'
  | 'GROUP_NOT_CREATED'
  | 'SEQ_GAP'
  | 'OPTIMISTIC_STATE'
  | 'UNKNOWN_ENTITY'
  | 'ENTITY_EXISTS'
  | 'ENTITY_DELETED'
  | 'VERSION_MISMATCH'
  | 'UNKNOWN_REFERENCE'
  | 'ROLLBACK_TARGET_INVALID'
  | 'BATCH_INVALID'
  | 'BATCH_SIZE_LIMIT'
  | 'INVARIANT_VIOLATION';

/** Error thrown when an event cannot apply. The input state is never changed. */
export class ProjectionError extends Error {
  readonly code: ProjectionErrorCode;
  readonly eventId: string | null;
  readonly violations: readonly InvariantViolation[];

  constructor(
    code: ProjectionErrorCode,
    message: string,
    eventId: string | null = null,
    violations: readonly InvariantViolation[] = [],
  ) {
    super(`${code}: ${message}`);
    this.name = 'ProjectionError';
    this.code = code;
    this.eventId = eventId;
    this.violations = violations;
  }
}

/** Throws `INVARIANT_VIOLATION` when the list is not empty. */
export function throwIfViolations(
  violations: readonly InvariantViolation[],
  eventId: string,
): void {
  if (violations.length > 0) {
    const text = violations.map((v) => `${v.invariant} ${v.message}`).join('; ');
    throw new ProjectionError('INVARIANT_VIOLATION', text, eventId, violations);
  }
}
