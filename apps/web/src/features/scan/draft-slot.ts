import { SCAN_DRAFT_STORAGE_PREFIX, SCAN_DRAFT_VERSION } from './constants';
import type { ScanHandOff } from './hand-off';
import type { ReviewState } from './review';
import { dropScanMemory } from './tab-memory';

/*
 * The review of a scan waits in the session storage of the tab, so a reload or a step back does
 * not lose a draft that the server gave only once. It holds plain text fields only: never the
 * image. It ends with the tab, and is removed when the expense is saved or the person discards it.
 * Reading it back checks its shape (draft-store.ts).
 */

const keyOf = (groupId: string): string => `${SCAN_DRAFT_STORAGE_PREFIX}${groupId}`;

function storage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Keeps the review of a group, and the expense form's draft made from it when there is one.
 * Storage that is full or blocked is ignored.
 */
export function saveReviewDraft(
  groupId: string,
  state: ReviewState,
  form: ScanHandOff | null = null,
  onForm = false,
): void {
  const draft = { v: SCAN_DRAFT_VERSION, state, form, step: onForm ? 'form' : 'review' };
  try {
    storage()?.setItem(keyOf(groupId), JSON.stringify(draft));
  } catch {
    // The review still works in memory.
  }
}

/** Removes the kept review, and the photos held in memory for it. */
export function clearReviewDraft(groupId: string): void {
  dropScanMemory(groupId);
  try {
    storage()?.removeItem(keyOf(groupId));
  } catch {
    // Nothing to remove.
  }
}

/** The kept text of a group's review, unchecked, or null when there is none. */
export function storedReviewDraft(groupId: string): string | null {
  try {
    return storage()?.getItem(keyOf(groupId)) ?? null;
  } catch {
    return null;
  }
}
