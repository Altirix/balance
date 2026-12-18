import { announce, noteRead } from './live';
import { committed, request, Table, type Key, type Mode, type Scope } from './store';
import type { ClientEvent, DemoInfo, StoredEvent } from '@balance/schema';

/** Database name in IndexedDB. */
const DB_NAME = 'balance';

/** Current schema version. Bump and add an upgrade step for every store change. */
export const DB_VERSION = 6;

/**
 * `groups`: one row per group on this device. Secrets (never logged, never in a URL but the
 * fragment of a share link): `token`, the PIN `grant` sent as `X-Pin-Grant` (D03), and the
 * `next_token` / `next_grant` of a link rotation or PIN change this device started, saved before
 * the call so a lost response cannot lose the key. While the call may still reach the server
 * (`next_call_until`, epoch ms), a refusal of that pair proves nothing (PIN review, R8).
 * `deleted_held`: the server deleted the group while this device had unsent changes; the data
 * stays until the member removes it (T7). `demo`: the reset facts of the public demo group
 * (D36). Fields after `cursor_seq` are optional, so older rows stay valid; none is indexed.
 */
export interface GroupRow {
  group_id: string;
  token: string;
  name: string;
  base_currency: string;
  selected_member_id: string | null;
  /** Highest server seq pulled so far. */
  cursor_seq: number;
  grant?: string | null;
  /** True when the group has a PIN, as last seen from the server. */
  pin_set?: boolean;
  next_token?: string | null;
  next_grant?: string | null;
  next_call_until?: number | null;
  deleted_held?: boolean;
  demo?: DemoInfo | null;
}

/** `meta`: key-value rows, for example the device ID and app settings. */
export interface MetaRow {
  key: string;
  value: unknown;
}

/** `events`: the confirmed log. Indexed by [group_id+seq] and [group_id+entity_id]. */
export type EventRow = StoredEvent;

/**
 * `outbox`: local events with their push state (02 Architecture 8.3, see sync/outbox.ts).
 * `error` is a version 1 value that means `pending`.
 */
export type OutboxState = 'pending' | 'sending' | 'error' | 'confirmed' | 'rejected';
/**
 * One outbox row. `error` is the server reason of a rejected event (display only), `error_code`
 * its machine-readable code. `seq`, `conflict` (D07), `entity_version` and `server_ts` are the
 * server facts of a confirmed event. Fields after `event` are optional (version 1 rows).
 */
export type OutboxRow = {
  id: string;
  group_id: string;
  local_order: number;
  state: OutboxState;
  error: string | null;
  event: ClientEvent;
  /** Push attempts so far. */
  attempts?: number;
  error_code?: string | null;
  seq?: number | null;
  conflict?: boolean;
  entity_version?: number | null;
  server_ts?: string | null;
};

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

/**
 * The stores of the current version: primary key, then indexes. A name in brackets is a compound
 * index of those fields. Names and key paths are the ones Dexie gave the stores in versions 1 to 5,
 * so a database made by an older app opens as it is.
 */
const STORES = {
  groups: ['group_id'],
  meta: ['key'],
  events: ['id', '[group_id+seq]', '[group_id+entity_id]'],
  outbox: ['id', '[group_id+local_order]', 'state', '[group_id+state]'],
  attachments: ['id', 'owner_id', 'state', 'group_id'],
  blobs: ['attachment_id', 'state', 'group_id'],
  fx_rates: ['[date+quote]', 'date'],
  conflicts: ['event_id', 'group_id', 'seen'],
} as const;

type StoreName = keyof typeof STORES;

/** `[a+b]` is the key path `['a', 'b']`. */
function keyPathOf(spec: string): string | string[] {
  return spec.startsWith('[') ? spec.slice(1, -1).split('+') : spec;
}

function createStore(db: IDBDatabase, name: string, [key, ...indexes]: readonly string[]) {
  const store = db.createObjectStore(name, { keyPath: keyPathOf(key ?? 'id') });
  for (const index of indexes) store.createIndex(index, keyPathOf(index));
  return store;
}

/** Calls `change` on every row of a store, during an upgrade. */
async function modifyAll<T>(store: IDBObjectStore, change: (row: T) => boolean): Promise<void> {
  const cursors = store.openCursor();
  await new Promise<void>((resolve, reject) => {
    cursors.onerror = () => reject(cursors.error ?? new Error('Upgrade cursor failed'));
    cursors.onsuccess = () => {
      const cursor = cursors.result;
      if (cursor === null) {
        resolve();
        return;
      }
      const row = cursor.value as T;
      if (change(row)) cursor.update(row);
      cursor.continue();
    };
  });
}

/**
 * Brings the stores and indexes to `STORES`, as Dexie did from its declared schema: creates what
 * is missing and deletes stores and indexes that are no longer declared.
 */
function matchStores(db: IDBDatabase, tx: IDBTransaction): void {
  for (const name of [...db.objectStoreNames]) {
    if (!(name in STORES)) db.deleteObjectStore(name);
  }
  for (const [name, spec] of Object.entries(STORES)) {
    if (!db.objectStoreNames.contains(name)) {
      createStore(db, name, spec);
      continue;
    }
    const store = tx.objectStore(name);
    const indexes: readonly string[] = spec.slice(1);
    for (const index of [...store.indexNames]) {
      if (!indexes.includes(index)) store.deleteIndex(index);
    }
    for (const index of indexes) {
      if (!store.indexNames.contains(index)) store.createIndex(index, keyPathOf(index));
    }
  }
}

/**
 * Data changes of older versions; the stores themselves follow from `STORES` (matchStores).
 * Version 2: outbox rows gain push fields and states (src/sync).
 * Version 3: attachments and blobs gain an indexed `group_id` (PIN review, R6): old rows take it
 * from their expense, and blobs from their attachment. A row whose owner is not on this device
 * keeps no group ID.
 * Version 4: the rate cache (D13) replaces the unused `rates` store.
 * Version 5: drops the six projection stores that version 1 declared and no code wrote; the
 * state is folded in memory from `events`.
 * Version 6: the outbox gains a `[group_id+state]` index, so the waiting rows of a group are
 * counted without reading every row (no data change).
 */
async function upgradeFrom(version: number, db: IDBDatabase, tx: IDBTransaction): Promise<void> {
  const has = (name: string) => db.objectStoreNames.contains(name);
  if (version < 2 && has('outbox')) {
    await modifyAll<OutboxRow>(tx.objectStore('outbox'), (row) => {
      if (row.state === 'error' || row.state === 'sending') row.state = 'pending';
      row.attempts ??= 0;
      row.error_code ??= null;
      return true;
    });
  }
  if (version < 3 && has('attachments') && has('expenses')) {
    const attachments = tx.objectStore('attachments');
    const rows = (await request(attachments.getAll())) as Partial<AttachmentRow>[];
    const expenses = tx.objectStore('expenses');
    const groupOf = new Map<string, string>();
    for (const a of rows) {
      if (typeof a.owner_id !== 'string' || typeof a.id !== 'string') continue;
      const expense = (await request(expenses.get(a.owner_id))) as
        { group_id?: string } | undefined;
      if (typeof expense?.group_id === 'string') groupOf.set(a.id, expense.group_id);
    }
    await modifyAll<AttachmentRow>(attachments, (a) => setGroup(a, groupOf.get(a.id)));
    if (has('blobs')) {
      await modifyAll<BlobRow>(tx.objectStore('blobs'), (b) =>
        setGroup(b, groupOf.get(b.attachment_id)),
      );
    }
  }
  matchStores(db, tx);
}

function setGroup(row: { group_id?: string }, group: string | undefined): boolean {
  if (group === undefined) return false;
  row.group_id = group;
  return true;
}

/** Opens the database once, upgrading it from any older version. */
function openDatabase(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    // Dexie stored version n as IndexedDB version n * 10. Kept, so old databases open.
    const req = indexedDB.open(name, DB_VERSION * 10);
    let upgrade: Promise<void> = Promise.resolve();
    req.onupgradeneeded = (event) => {
      const db = req.result;
      const tx = req.transaction as IDBTransaction;
      // A new database (version 0) has no stores, so only matchStores does anything.
      upgrade = upgradeFrom(event.oldVersion / 10, db, tx).catch((cause: unknown) => {
        tx.abort();
        throw cause;
      });
    };
    req.onerror = () => reject(req.error ?? new Error('The database did not open'));
    req.onsuccess = () => {
      upgrade.then(() => resolve(req.result), reject);
    };
  });
}

type Tables = { [K in StoreName]: Table<Row<K>, RowKey<K>> };
interface Rows {
  groups: [GroupRow, string];
  meta: [MetaRow, string];
  events: [EventRow, string];
  outbox: [OutboxRow, string];
  attachments: [AttachmentRow, string];
  blobs: [BlobRow, string];
  fx_rates: [FxRateRow, [string, string]];
  conflicts: [ConflictRow, string];
}
type Row<K extends StoreName> = Rows[K][0];
type RowKey<K extends StoreName> = Rows[K][1] & Key;

/** A transaction that several calls share, and the stores its writes changed. */
interface Shared {
  tx: IDBTransaction;
  changed: Set<string>;
}

/** The Balance client database. Stores match claude/03-data-model.md section 6. */
export class BalanceDb implements Tables {
  readonly groups!: Table<GroupRow, string>;
  readonly meta!: Table<MetaRow, string>;
  readonly events!: Table<EventRow, string>;
  readonly outbox!: Table<OutboxRow, string>;
  readonly attachments!: Table<AttachmentRow, string>;
  readonly blobs!: Table<BlobRow, string>;
  readonly fx_rates!: Table<FxRateRow, [string, string]>;
  readonly conflicts!: Table<ConflictRow, string>;
  private connection: Promise<IDBDatabase> | null = null;

  constructor(
    readonly name: string = DB_NAME,
    private readonly shared: Shared | null = null,
    connection: Promise<IDBDatabase> | null = null,
  ) {
    this.connection = connection;
    const scope = shared === null ? this.ownScope() : sharedScope(shared);
    for (const [store, [key]] of Object.entries(STORES)) {
      Object.assign(this, { [store]: new Table(store, key, scope) });
    }
  }

  /** The open connection. Another tab's upgrade closes it, and the next call opens it again. */
  private db(): Promise<IDBDatabase> {
    this.connection ??= openDatabase(this.name).then((db) => {
      db.onversionchange = () => this.close();
      return db;
    });
    this.connection.catch(() => (this.connection = null));
    return this.connection;
  }

  private ownScope(): Scope {
    return {
      run: async (store, mode, work) => {
        if (mode === 'r') noteRead(store);
        const tx = (await this.db()).transaction(store, mode === 'rw' ? 'readwrite' : 'readonly');
        const done = committed(tx);
        try {
          const result = await work(tx.objectStore(store));
          await done;
          return result;
        } catch (cause) {
          abortQuietly(tx);
          await done.catch(() => undefined);
          throw cause;
        }
      },
      changed: (store) => announce([store]),
    };
  }

  get tables(): Table<unknown, Key>[] {
    return Object.keys(STORES).map((store) => this.table(store));
  }

  table(store: string): Table<unknown, Key> {
    return (this as unknown as Record<string, Table<unknown, Key>>)[store] as Table<unknown, Key>;
  }

  /** True for the database a `transaction` hands its work: its calls join that transaction. */
  get inTransaction(): boolean {
    return this.shared !== null;
  }

  /** The schema version (as in the code, not IndexedDB's), once open. */
  verno = 0;

  async open(): Promise<void> {
    this.verno = (await this.db()).version / 10;
  }

  close(): void {
    void this.connection?.then((db) => db.close());
    this.connection = null;
  }

  static delete(name: string): Promise<void> {
    return request(indexedDB.deleteDatabase(name)).then(() => undefined);
  }

  /**
   * Runs `work` in one transaction over `stores`: every call on the database it is given joins
   * it, and either all its writes are kept or none. Inside a transaction this joins the outer one.
   * Like any IndexedDB transaction it ends when `work` waits on something that is not the
   * database.
   */
  async transaction<R>(
    mode: Mode,
    stores: readonly StoreName[],
    work: (db: BalanceDb) => Promise<R>,
  ): Promise<R> {
    if (this.shared !== null) return work(this);
    const connection = this.db();
    const tx = (await connection).transaction(stores, mode === 'rw' ? 'readwrite' : 'readonly');
    const done = committed(tx);
    const shared = { tx, changed: new Set<string>() };
    try {
      const result = await work(new BalanceDb(this.name, shared, connection));
      await done;
      announce(shared.changed);
      return result;
    } catch (cause) {
      abortQuietly(tx);
      await done.catch(() => undefined);
      throw cause;
    }
  }
}

function sharedScope({ tx, changed }: Shared): Scope {
  return {
    run: (store, mode, work) => {
      if (mode === 'r') noteRead(store);
      return work(tx.objectStore(store));
    },
    changed: (store) => changed.add(store),
  };
}

function abortQuietly(tx: IDBTransaction): void {
  try {
    tx.abort();
  } catch {
    // Already committed or aborted.
  }
}

let shared: BalanceDb | undefined;

/** The one database instance for the app. */
export function getDb(): BalanceDb {
  shared ??= new BalanceDb();
  return shared;
}
