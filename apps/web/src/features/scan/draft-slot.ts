import { SCAN_DRAFT_STORAGE_PREFIX, SCAN_DRAFT_VERSION } from './constants';
import type { ScanHandOff } from './hand-off';
import type { ReviewState } from './review';
import type { ScanSnapshot } from './session';

// The review of a scan waits in the session storage of the tab, so a reload or a step back does
// not lose a draft that the server gave only once. Plain text fields only: never the image.
// Reading it back checks its shape (draft-store.ts).

const keyOf = (groupId: string): string => `${SCAN_DRAFT_STORAGE_PREFIX}${groupId}`;

function storage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** Keeps the review of a group and its form draft. Storage that is full or blocked is ignored. */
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

export function clearReviewDraft(groupId: string): void {
  dropScanMemory(groupId);
  try {
    storage()?.removeItem(keyOf(groupId));
  } catch {
    // Nothing to remove.
  }
}

export function storedReviewDraft(groupId: string): string | null {
  try {
    return storage()?.getItem(keyOf(groupId)) ?? null;
  } catch {
    return null;
  }
}

/**
 * What a scan holds only in memory while its screen is closed, so Back out of Scanned receipt and
 * in again keeps the receipt. It lives as long as the page and goes with the kept draft.
 */
type ScanMemory = Pick<
  ScanSnapshot,
  'list' | 'pieces' | 'prepared' | 'photo' | 'lastFile' | 'readings'
> & { fresh: string | null };

const memories = new Map<string, ScanMemory>();

export function keepScanMemory(groupId: string, memory: ScanMemory): void {
  memories.set(groupId, memory);
}

export function scanMemory(groupId: string): ScanMemory | null {
  return memories.get(groupId) ?? null;
}

export function dropScanMemory(groupId: string): void {
  memories.delete(groupId);
}
