import { z } from 'zod/mini';
import { MAX_MEMBER_NAME_LENGTH, MAX_MEMBER_PERIODS, MAX_PAYMENT_HANDLE_LENGTH } from '../limits';
import { IsoDate, label } from '../primitives';
import { EmptyPayload, eventBody } from './common';

/** Payment handle providers and copy-only bank fields (F11, D22). */
export const PaymentProvider = z.enum(['monzo', 'revolut', 'paypal', 'venmo', 'iban', 'bank']);
export type PaymentProvider = z.infer<typeof PaymentProvider>;

/** One stored payment handle. Provider-specific patterns are checked where links are built. */
export const PaymentHandle = z.strictObject({
  provider: PaymentProvider,
  value: label(MAX_PAYMENT_HANDLE_LENGTH),
});
export type PaymentHandle = z.infer<typeof PaymentHandle>;

/** List of payment handles with at most one for each provider (F11-A1). */
export const PaymentHandles = z.array(PaymentHandle).check(
  z.maxLength(PaymentProvider.options.length, { abort: true }),
  z.refine(
    (rows) => new Set(rows.map((r) => r.provider)).size === rows.length,
    'Duplicate provider',
  ),
);

/**
 * One active period, inclusive (D14). Check (trivial cross-field): leave date is on or after
 * join date (part of I10). Overlap between periods is checked in core.
 */
export const MemberPeriod = z
  .strictObject({ join_date: IsoDate, leave_date: z.nullable(IsoDate) })
  .check(
    z.refine((p) => p.leave_date === null || p.leave_date >= p.join_date, {
      message: 'Leave date is before join date',
      path: ['leave_date'],
    }),
  );
export type MemberPeriod = z.infer<typeof MemberPeriod>;

/** List of 1 to `MAX_MEMBER_PERIODS` active periods. The size check aborts. */
export const MemberPeriods = z
  .array(MemberPeriod)
  .check(z.maxLength(MAX_MEMBER_PERIODS, { abort: true }), z.minLength(1));

/** Payload of `member.added`. */
export const MemberAddedPayload = z.strictObject({
  name: label(MAX_MEMBER_NAME_LENGTH),
  periods: MemberPeriods,
  payment_handles: PaymentHandles,
});
export type MemberAddedPayload = z.infer<typeof MemberAddedPayload>;

/** Payload of `member.updated`. */
export const MemberUpdatedPayload = z.strictObject({
  name: label(MAX_MEMBER_NAME_LENGTH),
  payment_handles: PaymentHandles,
});
export type MemberUpdatedPayload = z.infer<typeof MemberUpdatedPayload>;

/** Payload of `member.period_changed`: the full new list of periods. */
export const MemberPeriodChangedPayload = z.strictObject({
  periods: MemberPeriods,
});
export type MemberPeriodChangedPayload = z.infer<typeof MemberPeriodChangedPayload>;

/** Reason for archiving a member (D30). */
export const MemberArchiveReason = z.enum(['import_rollback', 'manual']);

/** Payload of `member.archived`. */
export const MemberArchivedPayload = z.strictObject({ reason: MemberArchiveReason });
export type MemberArchivedPayload = z.infer<typeof MemberArchivedPayload>;

const entity = z.literal('member');

/** Event bodies for the member entity. */
export const memberEventBodies = [
  eventBody('member.added', entity, MemberAddedPayload),
  eventBody('member.updated', entity, MemberUpdatedPayload),
  eventBody('member.period_changed', entity, MemberPeriodChangedPayload),
  eventBody('member.archived', entity, MemberArchivedPayload),
  /** Brings an archived member back. No payload. */
  eventBody('member.restored', entity, EmptyPayload),
] as const;
