import type { ProjectionState, RollbackTarget } from '@balance/core';

/** Filter chips of the Activity screen (wireframe element 1). */
export const FILTER_KEYS = ['all', 'expenses', 'settlements', 'edits'] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];

/** One version of an entity in a conflict, as plain lines. */
export interface ConflictVersion {
  /** Which version: `kept` is the later change, `replaced` is the earlier one. */
  kind: 'kept' | 'replaced';
  lines: readonly string[];
}

/** Where a tap on an entry goes. */
export interface ActivityTarget {
  /** `open` is the expense detail. `deleted` is the read-only view of the last content. */
  kind: 'open' | 'deleted';
  entityId: string;
  /** Text for the link. */
  label: string;
}

/**
 * What the undo action of an entry does (F08, D05). `available`: the change can be undone to
 * the version before it. `done`: the entity already has that content. Entries with no undo
 * (first versions, batches, other entities' versions) have `undo` null.
 */
export type EntryUndo =
  | {
      kind: 'available';
      /** Event that made the version before this change: the rollback target. */
      target: RollbackTarget;
      /** Time of the target event, ISO. */
      versionAt: string;
      /** False when later changes of the item exist: the restore also drops them. */
      newest: boolean;
    }
  | { kind: 'done' }
  /** An import batch that can be undone as a whole with `batch.rolled_back` (D30). */
  | { kind: 'batch'; batchId: string };

/** One entry of the feed. One entry can stand for several events (a batch, a new group). */
export interface ActivityEntry {
  /** ID of the newest event in the entry. Unique in the feed. */
  key: string;
  eventIds: readonly string[];
  sentence: string;
  /** Name of the author, or the system label. */
  author: string;
  /** ISO timestamp. The screen formats it in the group time zone. */
  at: string;
  /** Device ID of the author, or null when the event has none. */
  deviceId: string | null;
  pending: boolean;
  /**
   * Amount of the expense or payment, formatted ("€40.00 (£34.45)"), for the row. Null for
   * entries that are not about one expense or payment.
   */
  amount: string | null;
  /** Short facts or the field diff, all lines. */
  lines: readonly string[];
  /** Present when the server flagged a conflict (D07). */
  conflict: readonly ConflictVersion[] | null;
  filters: readonly FilterKey[];
  target: ActivityTarget | null;
  /** Undo action of the entry, or null when it has none. */
  undo: EntryUndo | null;
  /** Entity that the entry is about, for the deleted view. Null for grouped entries. */
  entityId: string | null;
}

/** The feed with the state that built it. */
export interface ActivityModel {
  /** Newest first. */
  entries: readonly ActivityEntry[];
  state: ProjectionState;
  timeZone: string;
}
