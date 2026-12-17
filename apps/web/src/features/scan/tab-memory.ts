import type { ScanSnapshot } from './session';

/*
 * What a scan holds only in memory (the photos or a PDF's parts, the pictures the reader made,
 * the readings) while its screen is closed: Back out of the Scanned receipt and in again keeps
 * the receipt with its lines. It lives as long as the page; a reload loses it, as before. It is
 * dropped with the kept draft (draft-slot.ts), so it never outlives the scan it belongs to.
 */

/** The in-memory part of a scan. */
export type ScanMemory = Pick<
  ScanSnapshot,
  'list' | 'pieces' | 'prepared' | 'photo' | 'lastFile' | 'readings'
> & {
  /** The lines as the scan made them, to tell whether the member edited them. */
  fresh: string | null;
};

const memories = new Map<string, ScanMemory>();

export function keepScanMemory(groupId: string, memory: ScanMemory): void {
  memories.set(groupId, memory);
}

/** The memory kept for a group's scan, or null. It stays kept until dropped. */
export function scanMemory(groupId: string): ScanMemory | null {
  return memories.get(groupId) ?? null;
}

export function dropScanMemory(groupId: string): void {
  memories.delete(groupId);
}
