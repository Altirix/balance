import { Dexie, type EntityTable, type Table } from 'dexie';
import type { ClientEvent, StoredEvent } from '@balance/schema';

/** Database name in IndexedDB. */
export const DB_NAME = 'balance';

/** Current schema version. Bump and add an upgrade step for every store change. */
export const DB_VERSION = 2;

/** `groups`: one row per group on this device. The token lives here and nowhere else. */
export interface GroupRow {
  group_id: string;
  /** Group token (secret). Never log it, never put it in a URL except the fragment of a share link. */
  token: string;
  name: string;
  base_currency: string;
  selected_member_id: string | null;
  /** Highest server seq pulled so far. */
  cursor_seq: number;
  /**
   * PIN grant of this device (secret, D03), or null when the group has no PIN or this device has
   * not entered it. Sent as `X-Pin-Grant`. Optional, so rows from before M2-14 stay valid.
   */
  grant?: string | null;
  /** True when the group has a PIN, as last seen from the server. */
  pin_set?: boolean;
  /**
   * New token of a link rotation that this device started (secret). Saved before the call, so a
   * lost response cannot lose the key. Cleared once the outcome is known.
   */
  next_token?: string | null;
  /** New grant of a rotation or PIN change that this device started (secret). Same rule. */
  next_grant?: string | null;
}

/** `meta`: key-value rows, for example the device ID and app settings. */
export interface MetaRow {
  key: string;
  value: unknown;
}

/** `events`: the confirmed log. Indexed by [group_id+seq] and [group_id+entity_id]. */
export type EventRow = StoredEvent;

/**
 * `outbox`: local events with their push state (02 Architecture 6a). Writers add rows with
 * `state: 'pending'`; only the sync engine (src/sync) moves them on. `pending` and `sending` wait
 * for the server; `confirmed` is stored on the server and leaves the outbox when the pull brings
 * it into `events`; `rejected` is refused by the server and stays for the member to see.
 * `error` is a legacy value from version 1 and means `pending`.
 */
export type OutboxState = 'pending' | 'sending' | 'error' | 'confirmed' | 'rejected';
/** One outbox row. Fields after `event` are optional, so rows from version 1 stay valid. */
export type OutboxRow = {
  id: string;
  group_id: string;
  local_order: number;
  state: OutboxState;
  /** Server reason of a rejected event (display only), else null. */
  error: string | null;
  event: ClientEvent;
  /** Push attempts so far. */
  attempts?: number;
  /** Machine-readable reject code, for example `invalid` push code `INVARIANT_VIOLATION`. */
  error_code?: string | null;
  /** Server seq of a confirmed event. */
  seq?: number | null;
  /** Server conflict flag of a confirmed event (D07). */
  conflict?: boolean;
  /** Entity version after a confirmed event, as the server counted it. */
  entity_version?: number | null;
  /** Server time of storage of a confirmed event. */
  server_ts?: string | null;
};

/**
 * Projection rows. The projection engine owns the exact shape per store,
 * so only the indexed fields are typed here. Other fields stay in `data`.
 */
interface ProjectionBase {
  id: string;
  group_id: string;
  data: unknown;
}
export type MemberRow = ProjectionBase;
export interface ExpenseRow extends ProjectionBase {
  expense_date: string;
  category_id: string | null;
}
export interface SettlementRow extends ProjectionBase {
  settled_date: string;
}
export type PresetRow = ProjectionBase;
export type RecurringRow = ProjectionBase;
export type CategoryRow = ProjectionBase;

/** `attachments`: metadata and lifecycle state. */
export interface AttachmentRow {
  id: string;
  owner_id: string;
  state: string;
  data: unknown;
}

/** `blobs`: local WebP files and the upload queue. */
export interface BlobRow {
  attachment_id: string;
  state: string;
  blob: Blob;
}

/** `rates`: cached rates for offline use (D13). */
export interface RateRow {
  date: string;
  base: string;
  quote: string;
  rate: string;
}

/** `conflicts`: conflict notices to show (D07). `seen` is 0 or 1 so it can be indexed. */
export interface ConflictRow {
  event_id: string;
  group_id: string;
  seen: 0 | 1;
  data: unknown;
}

/** The Balance client database. Stores match docs/03-data-model.md section 6. */
export class BalanceDb extends Dexie {
  groups!: EntityTable<GroupRow, 'group_id'>;
  meta!: EntityTable<MetaRow, 'key'>;
  events!: EntityTable<EventRow, 'id'>;
  outbox!: EntityTable<OutboxRow, 'id'>;
  members!: EntityTable<MemberRow, 'id'>;
  expenses!: EntityTable<ExpenseRow, 'id'>;
  settlements!: EntityTable<SettlementRow, 'id'>;
  presets!: EntityTable<PresetRow, 'id'>;
  recurring!: EntityTable<RecurringRow, 'id'>;
  categories!: EntityTable<CategoryRow, 'id'>;
  attachments!: EntityTable<AttachmentRow, 'id'>;
  blobs!: EntityTable<BlobRow, 'attachment_id'>;
  rates!: Table<RateRow, [string, string, string]>;
  conflicts!: EntityTable<ConflictRow, 'event_id'>;

  constructor(name: string = DB_NAME) {
    super(name);
    this.version(1).stores({
      groups: 'group_id',
      meta: 'key',
      events: 'id, [group_id+seq], [group_id+entity_id]',
      outbox: 'id, [group_id+local_order], state',
      members: 'id, group_id',
      expenses: 'id, [group_id+expense_date], category_id',
      settlements: 'id, [group_id+settled_date]',
      presets: 'id, group_id',
      recurring: 'id, group_id',
      categories: 'id, group_id',
      attachments: 'id, owner_id, state',
      blobs: 'attachment_id, state',
      rates: '[date+base+quote]',
      conflicts: 'event_id, group_id, seen',
    });
    // Version 2: outbox rows gain push fields and states (src/sync). No index changes.
    this.version(2)
      .stores({})
      .upgrade((tx) =>
        tx
          .table('outbox')
          .toCollection()
          .modify((row: OutboxRow) => {
            if (row.state === 'error' || row.state === 'sending') row.state = 'pending';
            row.attempts ??= 0;
            row.error_code ??= null;
          }),
      );
  }
}

let shared: BalanceDb | undefined;

/** The one database instance for the app. */
export function getDb(): BalanceDb {
  shared ??= new BalanceDb();
  return shared;
}

/** Close and forget the shared instance. For tests that simulate a reload. */
export function closeDb(): void {
  shared?.close();
  shared = undefined;
}
