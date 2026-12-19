import type { ClientEvent, DemoInfo, StoredEvent } from '@balance/schema';
import { announce, noteRead } from './live';
import { isRecord } from './record';

/*
 * The client database (claude/03-data-model.md section 6): one typed IndexedDB store with its
 * version steps. A table call is its own transaction, or joins the one `transaction` shares. Every
 * write says which stores changed, so live queries (db/live.ts) run again.
 */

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
interface MetaRow {
  key: string;
  value: unknown;
}

/** `events`: the confirmed log. Indexed by [group_id+seq] and [group_id+entity_id]. */
type EventRow = StoredEvent;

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
interface BlobRow {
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

/** Database name in IndexedDB. */
const DB_NAME = 'balance';

/**
 * The stores of the current version: primary key, then indexes. A name in brackets is a compound
 * index of those fields. Names and key paths are the ones Dexie gave the stores in versions 1 to 5,
 * so a database made by an older app opens as it is. Every upgrade brings the database to this
 * table: missing stores and indexes are made, ones no longer listed are deleted.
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
type IndexOf<S extends StoreName> = (typeof STORES)[S][number];

type Untyped = Record<string, unknown>;

/**
 * The version steps. The stores follow from `STORES`; a step that moves data has `upgrade`, which
 * runs in the version change transaction before the stores are matched.
 */
const VERSIONS: readonly { version: number; change: string; upgrade?: Upgrade }[] = [
  { version: 1, change: 'first schema, with six projection stores no code wrote' },
  {
    version: 2,
    change: 'outbox rows gain push fields; `error` and `sending` rows wait again',
    upgrade: (tx) =>
      modifyAll(tx, 'outbox', (row) => {
        if (row.state === 'error' || row.state === 'sending') row.state = 'pending';
        row.attempts ??= 0;
        row.error_code ??= null;
        return true;
      }),
  },
  {
    version: 3,
    change: 'attachments and blobs gain an indexed `group_id` (PIN review, R6)',
    upgrade: groupAttachments,
  },
  { version: 4, change: 'the rate cache `fx_rates` (D13) replaces the unused `rates` store' },
  { version: 5, change: 'the projection stores go: state is folded in memory from `events`' },
  { version: 6, change: 'the outbox gains `[group_id+state]`: waiting rows count by index' },
];

/** Current schema version. Add a step to `VERSIONS` for every store change. */
export const DB_VERSION = 6;

type Upgrade = (tx: IDBTransaction) => Promise<void>;

/**
 * Version 3: old attachments take the group of their expense, and blobs that of their
 * attachment. A row whose owner is not on this device keeps no group ID.
 */
async function groupAttachments(tx: IDBTransaction): Promise<void> {
  const has = (name: string) => tx.objectStoreNames.contains(name);
  if (!has('attachments') || !has('expenses')) return;
  const expenses = tx.objectStore('expenses');
  const groupOf = new Map<string, string>();
  for (const a of (await request(tx.objectStore('attachments').getAll())).filter(isRecord)) {
    if (typeof a.owner_id !== 'string' || typeof a.id !== 'string') continue;
    const expense: unknown = await request(expenses.get(a.owner_id));
    if (isRecord(expense) && typeof expense.group_id === 'string') {
      groupOf.set(a.id, expense.group_id);
    }
  }
  const setGroup = (row: Untyped, attachmentId: unknown) => {
    const group = typeof attachmentId === 'string' ? groupOf.get(attachmentId) : undefined;
    if (group !== undefined) row.group_id = group;
    return group !== undefined;
  };
  await modifyAll(tx, 'attachments', (a) => setGroup(a, a.id));
  await modifyAll(tx, 'blobs', (b) => setGroup(b, b.attachment_id));
}

/** Calls `change` on every row of a store, if the store exists: true writes the row back. */
async function modifyAll(tx: IDBTransaction, name: string, change: (row: Untyped) => boolean) {
  if (!tx.objectStoreNames.contains(name)) return;
  await eachCursor(tx.objectStore(name).openCursor(), (cursor) => {
    const row: unknown = cursor.value;
    if (isRecord(row) && change(row)) cursor.update(row);
  });
}

/** The fields of a key path as `STORES` writes it: `id`, or `[date+quote]`. */
function keyFields(spec: string): string[] {
  return spec.startsWith('[') ? spec.slice(1, -1).split('+') : [spec];
}

/** `[a+b]` is the key path `['a', 'b']`. */
function keyPathOf(spec: string): string | string[] {
  return spec.startsWith('[') ? keyFields(spec) : spec;
}

/** Brings the stores and indexes to `STORES`, as Dexie did from its declared schema. */
function matchStores(db: IDBDatabase, tx: IDBTransaction): void {
  for (const name of [...db.objectStoreNames]) {
    if (!(name in STORES)) db.deleteObjectStore(name);
  }
  for (const [name, [key, ...indexes]] of Object.entries(STORES)) {
    const store = db.objectStoreNames.contains(name)
      ? tx.objectStore(name)
      : db.createObjectStore(name, { keyPath: keyPathOf(key) });
    const wanted: readonly string[] = indexes;
    for (const index of [...store.indexNames]) {
      if (!wanted.includes(index)) store.deleteIndex(index);
    }
    for (const index of wanted) {
      if (!store.indexNames.contains(index)) store.createIndex(index, keyPathOf(index));
    }
  }
}

/** Opens the database, upgrading it from any older version: data steps, then the stores. */
function openDatabase(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    // Dexie stored version n as IndexedDB version n * 10. Kept, so old databases open.
    const req = indexedDB.open(name, DB_VERSION * 10);
    let upgrade: Promise<void> = Promise.resolve();
    req.onupgradeneeded = (event) => {
      const tx = req.transaction;
      if (tx === null) return; // Never: an upgrade always runs in a version change transaction.
      const from = event.oldVersion / 10;
      // A new database (version 0) has no stores, so only `matchStores` does anything.
      upgrade = (async () => {
        for (const step of VERSIONS) {
          if (from > 0 && step.version > from) await step.upgrade?.(tx);
        }
        matchStores(req.result, tx);
      })().catch((cause: unknown) => {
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

/** Waits for a request. */
function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

/** Calls `visit` with each row of a cursor until it ends or `visit` returns false. */
function eachCursor(
  req: IDBRequest<IDBCursorWithValue | null>,
  visit: (cursor: IDBCursorWithValue) => boolean | void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    req.onerror = () => reject(req.error ?? new Error('Cursor failed'));
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor === null || visit(cursor) === false) resolve();
      else cursor.continue();
    };
  });
}

/** Waits until a transaction has committed. */
function committed(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new DOMException('Transaction aborted', 'AbortError'));
    tx.onerror = () => undefined;
  });
}

/** Runs `work` in `tx` and waits for the commit. On a failure the transaction is aborted. */
async function within<R>(tx: IDBTransaction, work: () => Promise<R>): Promise<R> {
  const done = committed(tx);
  try {
    const result = await work();
    await done;
    return result;
  } catch (cause) {
    try {
      tx.abort();
    } catch {
      // Already committed or aborted.
    }
    await done.catch(() => undefined);
    throw cause;
  }
}

type Key = IDBValidKey;
type Mode = 'r' | 'rw';

/**
 * Which keys of an index a query reads: one key, a key range (`IDBKeyRange.bound(...)`), or
 * several ranges read in order. Null reads every key.
 */
export type Range = string | IDBKeyRange | readonly IDBKeyRange[] | null;

/**
 * A `[group_id+seq]` or `[group_id+local_order]` range, both bounds included: the whole group, or
 * from `from` on. Empty when `from` is above `to`.
 */
export function groupRange(groupId: string, from = 0, to = Number.MAX_SAFE_INTEGER): Range {
  return from > to ? [] : IDBKeyRange.bound([groupId, from], [groupId, to]);
}

/** How a table reaches its object store: in a shared transaction, or in one of its own. */
interface Scope {
  run<R>(store: string, mode: Mode, work: (os: IDBObjectStore) => Promise<R>): Promise<R>;
  /** A write changed the store: live queries learn it once the transaction has committed. */
  changed(store: string): void;
}

/** One object store with rows `T`, primary key `K` and indexes `I`. */
export class Table<T extends object, K extends Key, I extends string = string> {
  constructor(
    readonly name: string,
    /** The primary key as `STORES` writes it, such as `id` or `[date+quote]`. */
    private readonly primaryKey: I,
    private readonly scope: Scope,
  ) {}

  private run<R>(mode: Mode, work: (os: IDBObjectStore) => Promise<R>): Promise<R> {
    return this.scope.run(this.name, mode, work);
  }

  private async write<R>(work: (os: IDBObjectStore) => Promise<R>): Promise<R> {
    const result = await this.run('rw', work);
    this.scope.changed(this.name);
    return result;
  }

  /** The index of this name, or the store itself for its primary key. */
  private source(os: IDBObjectStore, index: I): IDBObjectStore | IDBIndex {
    return index === this.primaryKey ? os : os.index(index);
  }

  /**
   * Rows read back from the store. It holds only what `put` and `add` wrote, as `T`; IndexedDB
   * itself checks that each row has its primary key, which the guard checks again.
   */
  private rows(values: readonly unknown[]): T[] {
    return values.map((value) => {
      if (!this.isRow(value)) throw new Error(`A row of ${this.name} has no primary key`);
      return value;
    });
  }

  private isRow(value: unknown): value is T {
    const fields = keyFields(this.primaryKey);
    return isRecord(value) && fields.every((field) => Object.hasOwn(value, field));
  }

  /** Primary keys read back from the store: a string, or a list of them for a compound key. */
  private keysOf(values: readonly IDBValidKey[]): K[] {
    return values.map((value) => {
      if (!this.isKey(value)) throw new Error(`A key of ${this.name} has the wrong shape`);
      return value;
    });
  }

  private isKey(value: IDBValidKey): value is K {
    const fields = keyFields(this.primaryKey);
    if (fields.length === 1) return typeof value === 'string';
    return (
      Array.isArray(value) &&
      value.length === fields.length &&
      value.every((part) => typeof part === 'string')
    );
  }

  async get(key: K): Promise<T | undefined> {
    return (await this.bulkGet([key]))[0];
  }

  /** The rows of these keys, in the same order: undefined for a key with no row. */
  async bulkGet(keys: readonly K[]): Promise<(T | undefined)[]> {
    const found = await this.run('r', (os) =>
      Promise.all(keys.map((key) => request<unknown>(os.get(key)))),
    );
    return found.map((value) => (value === undefined ? undefined : this.rows([value])[0]));
  }

  async put(row: T): Promise<void> {
    await this.write((os) => request(os.put(row)));
  }

  async add(row: T): Promise<void> {
    await this.write((os) => request(os.add(row)));
  }

  async bulkPut(rows: readonly T[]): Promise<void> {
    await this.write((os) => Promise.all(rows.map((row) => request(os.put(row)))));
  }

  async bulkAdd(rows: readonly T[]): Promise<void> {
    await this.write((os) => Promise.all(rows.map((row) => request(os.add(row)))));
  }

  /**
   * Sets fields of the row with this key; a field set to `undefined` is removed. Returns 1 when
   * the row exists, else 0 (and nothing is written).
   */
  update(key: K, changes: Partial<T>): Promise<0 | 1> {
    return this.write(async (os) => {
      const row: unknown = await request<unknown>(os.get(key));
      if (!isRecord(row)) return 0;
      for (const [field, value] of Object.entries(changes)) {
        if (value === undefined) delete row[field];
        else row[field] = value;
      }
      await request(os.put(row));
      return 1;
    });
  }

  async delete(key: K): Promise<void> {
    await this.write((os) => request(os.delete(key)));
  }

  async bulkDelete(keys: readonly K[]): Promise<void> {
    await this.write((os) => Promise.all(keys.map((key) => request(os.delete(key)))));
  }

  async clear(): Promise<void> {
    await this.write((os) => request(os.clear()));
  }

  /** Every row, in primary key order. */
  toArray(): Promise<T[]> {
    return this.select(this.primaryKey);
  }

  /**
   * Rows whose `index` key is in `range`, in key order (or reverse), at most `limit`. Forward reads
   * take one request for each range; a reverse read walks a cursor, so it stops at the limit.
   */
  select(index: I, range: Range = null, { reverse = false, limit = Infinity } = {}): Promise<T[]> {
    return this.run('r', async (os) => {
      const source = this.source(os, index);
      const rows: unknown[] = [];
      for (const r of rangesOf(range, reverse)) {
        if (rows.length >= limit) break;
        if (!reverse) {
          const count = limit === Infinity ? undefined : limit - rows.length;
          rows.push(...(await request<unknown[]>(source.getAll(r, count))));
          continue;
        }
        await eachCursor(source.openCursor(r, 'prev'), (cursor) => {
          rows.push(cursor.value);
          return rows.length < limit;
        });
      }
      return this.rows(rows);
    });
  }

  /** The last row of `range` in key order, or undefined. */
  async last(index: I, range: Range = null): Promise<T | undefined> {
    return (await this.select(index, range, { reverse: true, limit: 1 }))[0];
  }

  /** The primary keys of the rows whose `index` key is in `range`, in key order. */
  keys(index: I, range: Range = null, { limit = Infinity } = {}): Promise<K[]> {
    return this.run('r', async (os) => {
      const source = this.source(os, index);
      const keys: IDBValidKey[] = [];
      for (const r of rangesOf(range, false)) {
        if (keys.length >= limit) break;
        const count = limit === Infinity ? undefined : limit - keys.length;
        keys.push(...(await request(source.getAllKeys(r, count))));
      }
      return this.keysOf(keys);
    });
  }

  /** The number of rows, or of rows whose `index` key is in `range`. */
  count(index: I = this.primaryKey, range: Range = null): Promise<number> {
    return this.run('r', async (os) => {
      const source = this.source(os, index);
      const counts = rangesOf(range, false).map((r) => request(source.count(r ?? undefined)));
      return (await Promise.all(counts)).reduce((sum, n) => sum + n, 0);
    });
  }

  /** Deletes the rows whose `index` key is in `range`. Returns how many. */
  async deleteWhere(index: I, range: Range): Promise<number> {
    const keys = await this.keys(index, range);
    if (keys.length > 0) await this.bulkDelete(keys);
    return keys.length;
  }
}

/** The ranges of a query in read order. */
function rangesOf(range: Range, reverse: boolean): (IDBKeyRange | null)[] {
  if (range === null) return [null];
  if (typeof range === 'string') return [IDBKeyRange.only(range)];
  const list = range instanceof IDBKeyRange ? [range] : [...range];
  return reverse ? list.reverse() : list;
}

type Rows = {
  groups: [GroupRow, string];
  meta: [MetaRow, string];
  events: [EventRow, string];
  outbox: [OutboxRow, string];
  attachments: [AttachmentRow, string];
  blobs: [BlobRow, string];
  fx_rates: [FxRateRow, [string, string]];
  conflicts: [ConflictRow, string];
};
type Tables = { readonly [S in StoreName]: Table<Rows[S][0], Rows[S][1], IndexOf<S>> };

/** A transaction that several calls share, and the stores its writes changed. */
interface Shared {
  tx: IDBTransaction;
  changed: Set<string>;
}

/** The Balance client database. */
export class BalanceDb implements Tables {
  declare readonly groups: Tables['groups'];
  declare readonly meta: Tables['meta'];
  declare readonly events: Tables['events'];
  declare readonly outbox: Tables['outbox'];
  declare readonly attachments: Tables['attachments'];
  declare readonly blobs: Tables['blobs'];
  declare readonly fx_rates: Tables['fx_rates'];
  declare readonly conflicts: Tables['conflicts'];
  /** Every table, in the order of `STORES`. */
  readonly tables: Table<object, Key>[] = [];
  private connection: Promise<IDBDatabase> | null;

  constructor(
    readonly name: string = DB_NAME,
    private readonly shared: Shared | null = null,
    connection: Promise<IDBDatabase> | null = null,
  ) {
    this.connection = connection;
    const scope: Scope = shared === null ? this.ownScope() : sharedScope(shared);
    for (const [store, [key]] of Object.entries(STORES)) {
      const table = new Table<object, Key>(store, key, scope);
      this.tables.push(table);
      Object.assign(this, { [store]: table });
    }
  }

  /**
   * Called when a newer build of the app upgraded this database in another tab (WD-7): this tab's
   * code can no longer open it, so only a reload with the new code works again.
   */
  onOutdated: (() => void) | null = null;

  /** The schema version (as in the code, not IndexedDB's), once open. */
  verno = 0;

  /**
   * The open connection. Another tab's upgrade closes it, so that upgrade is never blocked; the
   * next call opens it again, which fails with `VersionError` when the other tab's version is
   * newer than this code's. Both tell `onOutdated`.
   */
  private db(): Promise<IDBDatabase> {
    this.connection ??= openDatabase(this.name).then((db) => {
      db.onversionchange = (event) => {
        this.close();
        if (event.newVersion !== null && event.newVersion > db.version) this.onOutdated?.();
      };
      return db;
    });
    this.connection.catch((error: unknown) => {
      this.connection = null;
      if (isRecord(error) && error.name === 'VersionError') this.onOutdated?.();
    });
    return this.connection;
  }

  private ownScope(): Scope {
    return {
      run: async (store, mode, work) => {
        if (mode === 'r') noteRead(store);
        const tx = (await this.db()).transaction(store, mode === 'rw' ? 'readwrite' : 'readonly');
        return within(tx, () => work(tx.objectStore(store)));
      },
      changed: (store) => announce([store]),
    };
  }

  /** The table of a store, by name. */
  table(store: string): Table<object, Key> {
    const table = this.tables.find((t) => t.name === store);
    if (table === undefined) throw new Error(`No store ${store}`);
    return table;
  }

  /** True for the database a `transaction` hands its work: its calls join that transaction. */
  get inTransaction(): boolean {
    return this.shared !== null;
  }

  async open(): Promise<void> {
    this.verno = (await this.db()).version / 10;
  }

  close(): void {
    // A connection that never opened has nothing to close.
    this.connection?.then((db) => db.close()).catch(() => undefined);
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
    const shared = { tx, changed: new Set<string>() };
    const result = await within(tx, () => work(new BalanceDb(this.name, shared, connection)));
    announce(shared.changed);
    return result;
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

let shared: BalanceDb | undefined;

/** The one database instance for the app. */
export function getDb(): BalanceDb {
  shared ??= new BalanceDb();
  return shared;
}

/**
 * Full device storage (IndexedDB `QuotaExceededError`). The browser error may come as it is, or
 * wrapped (an aborted transaction keeps it as `inner` or `cause`).
 */
export function isStorageFull(error: unknown): boolean {
  for (let e: unknown = error, depth = 0; isRecord(e) && depth < 5; depth += 1) {
    if (e.name === 'QuotaExceededError') return true;
    e = e.inner ?? e.cause;
  }
  return false;
}

/** A change that could not be kept: the device is full and offline, or the server refused it. */
export class StorageFullError extends Error {
  constructor() {
    super('Device storage is full');
    this.name = 'StorageFullError';
  }
}

/** The ask of this page, once made: the browser answers the same until the member changes it. */
let asked: Promise<void> | null = null;

/**
 * Asks the browser to keep this site's storage under storage pressure (build plan R6). The
 * group token and the unsent changes live only in IndexedDB, which is best-effort storage
 * until then. Asked once per page, after a group is saved and when a change waits for a push.
 * A browser without the API, or that refuses, changes nothing: the app works as before.
 */
export function askPersistentStorage(): void {
  asked ??= (async () => {
    const storage = globalThis.navigator?.storage;
    if (typeof storage?.persist !== 'function') return;
    if (await storage.persisted()) return;
    await storage.persist();
  })().catch(() => undefined);
}
