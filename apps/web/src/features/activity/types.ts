import type { CategoryVisual } from '../categories/visual';
import type { ProjectionState, RollbackTarget } from '@balance/core';
import type { PanelRow } from './lines';

/** Filter chips of the Activity screen (wireframe element 1). */
export const FILTER_KEYS = ['all', 'expenses', 'settlements', 'edits', 'mine'] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];

/** One version of an entity in a conflict, as plain lines. */
interface ConflictVersion {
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
  /**
   * A new expense, payment or recurring bill (no version before it): undo deletes it. A delete
   * shows in the log with its own undo, so this can be undone too.
   */
  | { kind: 'remove'; entityType: RemovableType; entityId: string }
  /** An import batch that can be undone as a whole with `batch.rolled_back` (D30). */
  /** `restore`: a backup restored into the group, whose undo also brings its data back. */
  | { kind: 'batch'; batchId: string; restore: boolean };

/** What an Activity undo can delete when the change made the item. */
export const REMOVABLE_TYPES = ['expense', 'settlement', 'recurring'] as const;
export type RemovableType = (typeof REMOVABLE_TYPES)[number];

/** One entry of the feed. One entry can stand for several events (a batch, a new group). */
export interface ActivityEntry {
  /** ID of the newest event in the entry. Unique in the feed. */
  key: string;
  eventIds: readonly string[];
  sentence: string;
  /** Name of the author, "You" for this device's member, or the system label. */
  author: string;
  /** Member who made the change, null for the system or an unknown author. */
  authorId: string | null;
  /** Name in the sentence that the row sets in bold (an expense title, a member), or null. */
  subject: string | null;
  /** Short facts before the time on the row, such as "€38.00" and "split 4 ways". */
  meta: readonly string[];
  /** The first field change of an edit, for the row ("€8.40 → €9.60"), or null. */
  preview: { from: string; to: string } | null;
  /** The change deleted the item: its undo sits on the row itself. */
  removal: boolean;
  /** Who changed the item after this change, when undo restores the version before it. */
  laterBy: string | null;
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
  /**
   * The tile the row leads with, as on the Expenses list: the expense's category or the payment
   * mark. Null for entries about anything else, which show the author's avatar.
   */
  tile: EntryTile | null;
  /** Short facts or the field diff, all lines. */
  lines: readonly string[];
  /** The kind of change in a word ("Added", "Edited"), or '' when the sentence says it best. */
  what: string;
  /** The same as label and value rows, for the change card of a wide window. */
  rows: readonly PanelRow[];
  /** True when the rows are the item's own facts (a new or deleted item), not a field diff. */
  factRows: boolean;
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

/** The leading tile of an entry about one expense or payment (board Activity). */
export type EntryTile = { kind: 'category'; visual: CategoryVisual } | { kind: 'payment' };
