import type { ExpenseRecord } from '@balance/core';
import type { ExpenseCreatedPayload } from '@balance/schema';
import { getDb } from '../../db/schema';
import { StorageFullError } from '../../sync/storage-full';
import { discardDrafts, releaseDrafts, removePhoto } from '../attachments/photos';
import { kickUploads } from '../attachments/queue';
import type { KeptPictures } from '../scan/save';
import { addExpense, updateExpense } from './actions';
import { clearParkedAdd, type HeldPhoto, type SaveFailure } from './form-draft';

/*
 * The save of the expense form, with its photos: what Save does once the draft is valid.
 */

interface Who {
  groupId: string;
  memberId: string;
}

interface FormSave {
  /** The saved expense when editing, and the version the form opened with (D07). */
  expense?: { record: ExpenseRecord; baseVersion: number } | undefined;
  /** A scan's form: the pictures the save keeps, named in the payload. */
  keep?: ((payload: ExpenseCreatedPayload) => Promise<KeptPictures>) | undefined;
  /** Photos of the saved expense removed in the form. */
  held: readonly HeldPhoto[];
  /** The ID the form's photos are kept under. */
  photoOwnerId: string;
}

/** Saves the expense and says where to go next: its detail after an edit, the list after an add. */
export async function storeExpense(
  who: Who,
  step: FormSave,
  payload: ExpenseCreatedPayload,
): Promise<string> {
  const { expense, photoOwnerId } = step;
  if (expense) {
    await updateExpense(who, expense.record.id, expense.baseVersion, payload);
    // The photo changes of the edit land with it: removals, then the new photos upload.
    for (const photo of step.held) {
      await removePhoto(who, photo.id, photo.version === null ? null : { version: photo.version });
    }
    await releaseDrafts(getDb(), photoOwnerId);
    kickUploads(who.groupId);
    return `/expenses/${expense.record.id}`;
  }
  // A scan keeps its pictures: named in the payload, stored once the expense is queued.
  const kept = step.keep === undefined ? null : await step.keep(payload);
  await addExpense(who, kept?.payload ?? payload, getDb(), photoOwnerId);
  await kept?.store({ ...who, expenseId: photoOwnerId });
  clearParkedAdd();
  // The expense is queued: its photos may upload now. The expense never waits for them.
  await releaseDrafts(getDb(), photoOwnerId);
  kickUploads(who.groupId);
  return '/expenses';
}

/** Why a save failed, as the form says it. */
export function saveFailureOf(error: unknown): SaveFailure {
  return error instanceof StorageFullError ? 'storageFull' : 'error';
}

/**
 * Photos picked in the form wait as drafts until Save. Leaving the form drops them; saved ones
 * are queued by then.
 */
export function discardFormPhotos(photoOwnerId: string): void {
  discardDrafts(getDb(), photoOwnerId).catch(() => undefined);
}
