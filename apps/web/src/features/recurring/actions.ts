import { newId, type RecurringCreatedPayload } from '@balance/schema';
import type { RecurringRecord } from '@balance/core';
import { queueEvent, type Who } from '../../group/queue';
import { RecurringInvalidError, billRuleProblem } from './check';
import {
  buildRecurringCreated,
  buildRecurringDeleted,
  buildRecurringPaused,
  buildRecurringResumed,
  buildRecurringUpdated,
} from './events';

function author(who: Who, deviceId: string) {
  return { groupId: who.groupId, deviceId, authorMemberId: who.memberId };
}

function check(payload: RecurringCreatedPayload, baseCurrency: string): void {
  const code = billRuleProblem(payload, baseCurrency);
  if (code !== null) throw new RecurringInvalidError(code);
}

/** Save a new bill: `recurring.created`. Returns the new bill ID. */
export async function createRecurring(
  who: Who,
  payload: RecurringCreatedPayload,
): Promise<string> {
  const billId = newId();
  await queueEvent(who, (deviceId, state) => {
    check(payload, state.group?.data.base_currency ?? payload.currency);
    return buildRecurringCreated(author(who, deviceId), billId, payload);
  });
  return billId;
}

/** Save an edit: `recurring.updated`. `baseVersion` is the version the form opened with. */
export async function updateRecurring(
  who: Who,
  billId: string,
  baseVersion: number,
  payload: RecurringCreatedPayload,
): Promise<void> {
  await queueEvent(who, (deviceId, state) => {
    check(payload, state.group?.data.base_currency ?? payload.currency);
    return buildRecurringUpdated(author(who, deviceId), billId, baseVersion, payload);
  });
}

/** Pause a bill: `recurring.paused`. */
export async function pauseRecurring(who: Who, bill: RecurringRecord): Promise<void> {
  await queueEvent(who, (deviceId) =>
    buildRecurringPaused(author(who, deviceId), bill.id, bill.version),
  );
}

/** Resume a bill: `recurring.resumed`. Runs before `resumeFrom` are skipped for good. */
export async function resumeRecurring(
  who: Who,
  bill: RecurringRecord,
  resumeFrom: string,
): Promise<void> {
  await queueEvent(who, (deviceId) =>
    buildRecurringResumed(author(who, deviceId), bill.id, bill.version, resumeFrom),
  );
}

/** Delete a bill: `recurring.deleted`. Expenses it already posted stay. */
export async function deleteRecurring(who: Who, bill: RecurringRecord): Promise<void> {
  await queueEvent(who, (deviceId) =>
    buildRecurringDeleted(author(who, deviceId), bill.id, bill.version),
  );
}
