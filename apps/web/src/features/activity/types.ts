import type { CategoryVisual } from '../../components/category-visual';
import type { ProjectionState, RollbackTarget } from '@balance/core';
import type { PanelRow } from './lines';

/** Filter chips of the Activity screen (wireframe element 1). */
/** The groups an entry shows in: everything, its kind, and this member's own. */
export type FilterKey = 'all' | 'expenses' | 'settlements' | 'edits' | 'mine';

/** What an Activity undo can delete when the change made the item. */
export const REMOVABLE_TYPES = ['expense', 'settlement', 'recurring'] as const;
export type RemovableType = (typeof REMOVABLE_TYPES)[number];

/**
 * The undo of an entry (F08, D05). `available`: back to the version before the change (`target`,
 * made at `versionAt`); not `newest` when later changes exist, which the restore drops too.
 * `done`: the entity already has that content. `remove`: a new item, whose undo deletes it.
 * `batch`: an import undone as a whole with `batch.rolled_back` (D30); `restore` for a backup
 * restore, whose undo also brings its data back.
 */
export type EntryUndo =
  | { kind: 'available'; target: RollbackTarget; versionAt: string; newest: boolean }
  | { kind: 'done' }
  | { kind: 'remove'; entityType: RemovableType; entityId: string }
  | { kind: 'batch'; batchId: string; restore: boolean };

/** One entry of the feed. One entry can stand for several events (a batch, a new group). */
export interface ActivityEntry {
  /** ID of the newest event in the entry. Unique in the feed. */
  key: string;
  eventIds: readonly string[];
  sentence: string;
  /** Name of the author, "You" for this device's member, or the system label. */
  author: string;
  /** Null for the system or an unknown author. */
  authorId: string | null;
  /** The name the row sets in bold (an expense title, a member). */
  subject: string | null;
  /** Short facts before the time on the row, such as "split 4 ways". */
  meta: readonly string[];
  /** The first field change of an edit, for the row ("€8.40 → €9.60"). */
  preview: { from: string; to: string } | null;
  /** The change deleted the item: its undo sits on the row itself. */
  removal: boolean;
  /** Who changed the item after this change. */
  laterBy: string | null;
  /** ISO timestamp. The screen formats it in the group time zone. */
  at: string;
  deviceId: string | null;
  pending: boolean;
  /** "€40.00 (£34.45)" of an entry about one expense or payment. */
  amount: string | null;
  /** The category or payment tile of an entry about one expense or payment (board Activity). */
  tile: { kind: 'category'; visual: CategoryVisual } | { kind: 'payment' } | null;
  /** Short facts or the field diff. */
  lines: readonly string[];
  /** The kind of change in a word ("Added", "Edited"), or '' when the sentence says it best. */
  what: string;
  /** The lines as label and value rows, for the change card of a wide window. */
  rows: readonly PanelRow[];
  /** The rows are the item's own facts (a new or deleted item), not a field diff. */
  factRows: boolean;
  /** Both versions, `kept` (the later change) and `replaced`, when the server flagged a conflict (D07). */
  conflict: readonly { kind: 'kept' | 'replaced'; lines: readonly string[] }[] | null;
  filters: readonly FilterKey[];
  /** A tap opens the expense detail, or the read-only view of a deleted item. */
  target: { kind: 'open' | 'deleted'; entityId: string; label: string } | null;
  undo: EntryUndo | null;
  /** Entity of the entry, for the deleted view. Null for grouped entries. */
  entityId: string | null;
}

export interface ActivityModel {
  /** Newest first. */
  entries: readonly ActivityEntry[];
  state: ProjectionState;
  timeZone: string;
}
