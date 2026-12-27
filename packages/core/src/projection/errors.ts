/**
 * Invariant IDs of the data model (section 7), plus three rules of 04 Algorithms:
 * SHARES_MATCH_SPLIT (sections 2, 3), BASE_MATCHES_RATE (4.3) and RATE_DATE_IN_WINDOW (4.5).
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
  | 'I30'
  | 'I31'
  | 'SHARES_MATCH_SPLIT'
  | 'BASE_MATCHES_RATE'
  | 'RATE_DATE_IN_WINDOW';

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
  constructor(
    readonly code: ProjectionErrorCode,
    message: string,
    readonly eventId: string | null = null,
    readonly violations: readonly InvariantViolation[] = [],
  ) {
    super(`${code}: ${message}`);
    this.name = 'ProjectionError';
  }
}

/** Throws a `ProjectionError` for `event`. */
export function fail(code: ProjectionErrorCode, message: string, event: { id: string }): never {
  throw new ProjectionError(code, message, event.id);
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

/** Throws `INVARIANT_VIOLATION` for one broken invariant. */
export function violate(invariant: InvariantId, message: string, event: { id: string }): never {
  throw new ProjectionError('INVARIANT_VIOLATION', `${invariant} ${message}`, event.id, [
    { invariant, message },
  ]);
}
