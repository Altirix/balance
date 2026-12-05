import { Dexie, type EntityTable, type Table } from 'dexie';
import type { ClientEvent, StoredEvent } from '@balance/schema';

/** Database name in IndexedDB. */
export const DB_NAME = 'balance';

/** Current schema version. Bump and add an upgrade step for every store change. */
export const DB_VERSION = 4;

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
  /**
   * Epoch milliseconds until which the call that sends `next_token` / `next_grant` may still
   * reach the server, or null once it has finished. While it may, a refusal of the new pair does
   * not prove the server never took it, so the pair is kept (security review M2-14 R8).
   */
  next_call_until?: number | null;
  /**
   * True when the server said the group was deleted while this device still had unsent changes.
   * The data stays until the member removes it; sync is stopped (security review T7).
   */
  deleted_held?: boolean;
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

/**
 * `attachments`: metadata and lifecycle state. `group_id` (version 3) lets "Leave group" delete
 * every attachment of a group, also one whose expense is not in the projection (review R6).
 */
export interface AttachmentRow {
  id: string;
  group_id: string;
  owner_id: string;
  state: string;
  data: unknown;
}

/** `blobs`: local WebP files and the upload queue. `group_id` since version 3, as above. */
export interface BlobRow {
  attachment_id: string;
  group_id: string;
  state: string;
  blob: Blob;
}

/**
 * `rates`: the version 1 rate cache. Never written; version 4 drops it for `fx_rates`.
 * Kept as a type so the version 1 to 3 declarations stay readable.
 */
export interface RateRow {
  date: string;
  base: string;
  quote: string;
  rate: string;
}

/**
 * `fx_rates` (version 4): cached provider rates for offline use (D12, D13). One row for each
 * published date and quote currency, as `GET /v1/rates` returned it: `rate` is `quote` units for
 * 1 `base` unit (the provider pivot, EUR for Frankfurter), the decimal string as published. Public
 * data only: no group, member, or device reference. Shared by every group on the device.
 */
export interface FxRateRow {
  date: string;
  quote: string;
  base: string;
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
  fx_rates!: Table<FxRateRow, [string, string]>;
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
    // Version 3: attachments and blobs gain an indexed `group_id` (security review M2-14 R6).
    // Old rows take it from their expense, and blobs from their attachment. A row whose owner is
    // not on this device keeps no group ID; no code writes attachments before version 3.
    this.version(3)
      .stores({
        attachments: 'id, owner_id, state, group_id',
        blobs: 'attachment_id, state, group_id',
      })
      .upgrade(async (tx) => {
        const expenses = tx.table<ExpenseRow, string>('expenses');
        const attachments = tx.table<AttachmentRow, string>('attachments');
        const blobs = tx.table<BlobRow, string>('blobs');
        const groupOf = new Map<string, string>();
        await attachments.toCollection().each((a) => {
          if (typeof a.owner_id === 'string') groupOf.set(a.id, a.owner_id);
        });
        const owners = await expenses.bulkGet([...new Set(groupOf.values())]);
        const expenseGroup = new Map(owners.flatMap((e) => (e ? [[e.id, e.group_id]] : [])));
        for (const [id, owner] of groupOf) {
          const g = expenseGroup.get(owner);
          if (g === undefined) groupOf.delete(id);
          else groupOf.set(id, g);
        }
        await attachments.toCollection().modify((a) => {
          const g = groupOf.get(a.id);
          if (g !== undefined) a.group_id = g;
        });
        await blobs.toCollection().modify((b) => {
          const g = groupOf.get(b.attachment_id);
          if (g !== undefined) b.group_id = g;
        });
      });
    // Version 4: the rate cache of M3-04 (D13). `fx_rates` is keyed by date and quote, with the
    // provider base on each row, and indexed by date for the refresh window and pruning. The
    // unused `rates` store of version 1 is dropped.
    this.version(4).stores({
      fx_rates: '[date+quote], date',
      rates: null,
    });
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
