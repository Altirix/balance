import { isRecord } from './record';

/*
 * A small layer over IndexedDB with the table API the app uses: get, put, update, delete, and
 * queries on an index (`where('[group_id+seq]').between(...)`) read through a cursor. A table is
 * either on its own (each call is its own transaction) or bound to a transaction that several
 * calls share (`Database.transaction`). Every write says which stores changed, so live queries
 * (db/live.ts) run again.
 */

export type Key = IDBValidKey;
/** A key to query by; compound keys may be read-only tuples such as `[groupId, 0] as const`. */
export type QueryKey = Key | readonly QueryKey[];

function isList(key: QueryKey): key is readonly QueryKey[] {
  return Array.isArray(key);
}

/** A key IndexedDB takes: a read-only tuple becomes an array. */
function valid(key: QueryKey): Key {
  return isList(key) ? key.map(valid) : key;
}
export type Mode = 'r' | 'rw';

/** Waits for a request. */
export function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

/** Waits until a transaction has committed. */
export function committed(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new DOMException('Transaction aborted', 'AbortError'));
    tx.onerror = () => undefined;
  });
}

/** How a table reaches its object store: in a shared transaction, or in one of its own. */
export interface Scope {
  /** Runs `work` on the store, in the shared transaction or a new one, and returns its result. */
  run<R>(store: string, mode: Mode, work: (os: IDBObjectStore) => Promise<R>): Promise<R>;
  /** A write changed the store: live queries learn it once the transaction has committed. */
  changed(store: string): void;
}

interface Query<T> {
  /** Index name, or null for the primary key. */
  index: string | null;
  /** Key ranges to read in order; `[null]` reads everything. */
  ranges: (IDBKeyRange | null)[];
  filters: ((row: T) => boolean)[];
  reverse: boolean;
  limit: number | null;
}

/** The rows of a query, read through a cursor. */
export class Collection<T extends object, K extends Key> {
  constructor(
    private readonly table: Table<T, K>,
    private readonly query: Query<T>,
  ) {}

  private with(change: Partial<Query<T>>): Collection<T, K> {
    return new Collection(this.table, { ...this.query, ...change });
  }

  filter(test: (row: T) => boolean): Collection<T, K> {
    return this.with({ filters: [...this.query.filters, test] });
  }

  and(test: (row: T) => boolean): Collection<T, K> {
    return this.filter(test);
  }

  reverse(): Collection<T, K> {
    return this.with({ reverse: !this.query.reverse });
  }

  limit(n: number): Collection<T, K> {
    return this.with({ limit: n });
  }

  /** Calls `visit` with each matching row, its primary key and its cursor, in key order. */
  private walk(mode: Mode, visit: (row: T, key: K, cursor: IDBCursorWithValue) => void) {
    const { index, ranges, filters, reverse, limit } = this.query;
    return this.table.scope.run(this.table.name, mode, async (os) => {
      const source = index === null ? os : os.index(index);
      let seen = 0;
      for (const range of reverse ? [...ranges].reverse() : ranges) {
        const cursors = source.openCursor(range, reverse ? 'prev' : 'next');
        await new Promise<void>((resolve, reject) => {
          cursors.onerror = () => reject(cursors.error ?? new Error('Cursor failed'));
          cursors.onsuccess = () => {
            const cursor = cursors.result;
            if (cursor === null || (limit !== null && seen >= limit)) {
              resolve();
              return;
            }
            const row = this.table.row(cursor.value);
            if (filters.every((test) => test(row))) {
              seen += 1;
              visit(row, this.table.key(cursor.primaryKey), cursor);
            }
            cursor.continue();
          };
        });
      }
    });
  }

  /**
   * Reads every range with one request each (`getAll`, `count`, `getAllKeys`) when no filter or
   * reverse order needs a cursor: a cursor costs one round trip for each row. A limit needs a
   * cursor too, except on one range for a read that takes a count (`canLimit`). A count of 0
   * means "all" to IndexedDB, so a limit of 0 keeps the cursor.
   */
  private bulk<R>(
    read: (
      source: IDBObjectStore | IDBIndex,
      range: IDBKeyRange | null,
      count: number | undefined,
    ) => IDBRequest<R>,
    canLimit = false,
  ) {
    const { index, ranges, filters, reverse, limit } = this.query;
    if (filters.length > 0 || reverse) return null;
    if (limit !== null && !(canLimit && ranges.length === 1 && limit > 0)) return null;
    return this.table.scope.run(this.table.name, 'r', (os) => {
      const source = index === null ? os : os.index(index);
      return Promise.all(ranges.map((range) => request(read(source, range, limit ?? undefined))));
    });
  }

  async toArray(): Promise<T[]> {
    const all = this.bulk((source, range, count) => source.getAll(range, count), true);
    if (all !== null) return this.table.rows((await all).flat());
    const rows: T[] = [];
    await this.walk('r', (row) => rows.push(row));
    return rows;
  }

  async first(): Promise<T | undefined> {
    return (await this.limit(1).toArray())[0];
  }

  async last(): Promise<T | undefined> {
    return this.reverse().first();
  }

  async count(): Promise<number> {
    const counts = this.bulk((source, range) => source.count(range ?? undefined));
    if (counts !== null) return (await counts).reduce((sum, n) => sum + n, 0);
    let n = 0;
    await this.walk('r', () => (n += 1));
    return n;
  }

  async primaryKeys(): Promise<K[]> {
    const all = this.bulk((source, range, count) => source.getAllKeys(range, count), true);
    if (all !== null) return (await all).flat().map((key) => this.table.key(key));
    const keys: K[] = [];
    await this.walk('r', (_row, key) => keys.push(key));
    return keys;
  }

  async each(visit: (row: T) => void): Promise<void> {
    await this.walk('r', (row) => visit(row));
  }

  async sortBy(field: keyof T & string): Promise<T[]> {
    const rows = await this.toArray();
    return rows.sort((a, b) => indexedDB.cmp(a[field], b[field]));
  }

  /** Changes each row: `change` edits the row in place, or its fields are set on the row. */
  async modify(change: ((row: T) => void) | Partial<T>): Promise<number> {
    let n = 0;
    await this.walk('rw', (row, _key, cursor) => {
      if (typeof change === 'function') change(row);
      else Object.assign(row, change);
      cursor.update(row);
      n += 1;
    });
    if (n > 0) this.table.changed();
    return n;
  }

  async delete(): Promise<number> {
    let n = 0;
    await this.walk('rw', (_row, _key, cursor) => {
      cursor.delete();
      n += 1;
    });
    if (n > 0) this.table.changed();
    return n;
  }
}

/** Starts a query on an index (or the primary key): which keys to read. */
export class WhereClause<T extends object, K extends Key> {
  constructor(
    private readonly table: Table<T, K>,
    private readonly index: string | null,
  ) {}

  private over(ranges: (IDBKeyRange | null)[]): Collection<T, K> {
    return new Collection(this.table, {
      index: this.index,
      ranges,
      filters: [],
      reverse: false,
      limit: null,
    });
  }

  equals(value: QueryKey): Collection<T, K> {
    return this.over([IDBKeyRange.only(valid(value))]);
  }

  anyOf(values: readonly QueryKey[]): Collection<T, K> {
    const sorted = values.map(valid).sort((a, b) => indexedDB.cmp(a, b));
    const unique = sorted.filter((v, i) => i === 0 || indexedDB.cmp(v, sorted[i - 1]) !== 0);
    return this.over(unique.map((v) => IDBKeyRange.only(v)));
  }

  /** Keys from `lower` (included) to `upper` (left out), unless said otherwise. */
  between(lower: QueryKey, upper: QueryKey, withLower = true, withUpper = false): Collection<T, K> {
    const [low, high] = [valid(lower), valid(upper)];
    if (indexedDB.cmp(low, high) > 0) return this.over([]);
    return this.over([IDBKeyRange.bound(low, high, !withLower, !withUpper)]);
  }

  below(value: QueryKey): Collection<T, K> {
    return this.over([IDBKeyRange.upperBound(valid(value), true)]);
  }

  above(value: QueryKey): Collection<T, K> {
    return this.over([IDBKeyRange.lowerBound(valid(value), true)]);
  }
}

/** One object store. `K` is its primary key. */
export class Table<T extends object, K extends Key> {
  /** The fields of the primary key, in order. */
  private readonly keyFields: readonly string[];

  constructor(
    readonly name: string,
    /** The primary key as written in the schema, such as `id` or `[date+quote]`. */
    private readonly primaryKey: string,
    readonly scope: Scope,
  ) {
    this.keyFields = keyFields(primaryKey);
  }

  /** Says that this store changed. */
  changed(): void {
    this.scope.changed(this.name);
  }

  /**
   * A row read back from the store. The store holds only what `put` and `add` wrote, as `T`;
   * IndexedDB itself checks that each row has its primary key, which the guard checks again.
   */
  row(value: unknown): T {
    if (!this.isRow(value)) throw new Error(`A row of ${this.name} has no primary key`);
    return value;
  }

  rows(values: readonly unknown[]): T[] {
    return values.map((value) => this.row(value));
  }

  private isRow(value: unknown): value is T {
    return (
      typeof value === 'object' &&
      value !== null &&
      this.keyFields.every((field) => Object.hasOwn(value, field))
    );
  }

  /** A primary key read back from the store: a string, or a list of them for a compound key. */
  key(value: IDBValidKey): K {
    if (!this.isKey(value)) throw new Error(`A key of ${this.name} has the wrong shape`);
    return value;
  }

  private isKey(value: IDBValidKey): value is K {
    if (this.keyFields.length === 1) return typeof value === 'string';
    return (
      Array.isArray(value) &&
      value.length === this.keyFields.length &&
      value.every((part) => typeof part === 'string')
    );
  }

  private read<R>(work: (os: IDBObjectStore) => IDBRequest<R>): Promise<R> {
    return this.scope.run(this.name, 'r', (os) => request(work(os)));
  }

  private async write<R>(work: (os: IDBObjectStore) => Promise<R>): Promise<R> {
    const result = await this.scope.run(this.name, 'rw', work);
    this.changed();
    return result;
  }

  private found(value: unknown): T | undefined {
    return value === undefined ? undefined : this.row(value);
  }

  async get(key: K): Promise<T | undefined> {
    return this.found(await this.read((os): IDBRequest<unknown> => os.get(key)));
  }

  async bulkGet(keys: readonly K[]): Promise<(T | undefined)[]> {
    const found = await this.scope.run(this.name, 'r', (os) =>
      Promise.all(keys.map((key) => request<unknown>(os.get(key)))),
    );
    return found.map((value) => this.found(value));
  }

  put(row: T): Promise<K> {
    return this.write(async (os) => this.key(await request(os.put(row))));
  }

  add(row: T): Promise<K> {
    return this.write(async (os) => this.key(await request(os.add(row))));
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

  count(): Promise<number> {
    return this.read((os) => os.count());
  }

  async toArray(): Promise<T[]> {
    return this.rows(await this.read((os): IDBRequest<unknown[]> => os.getAll()));
  }

  /** The index of this name, or null when the name is the primary key. */
  private indexOf(name: string): string | null {
    return name === this.primaryKey || name === ':id' ? null : name;
  }

  where(index: string): WhereClause<T, K> {
    return new WhereClause(this, this.indexOf(index));
  }

  orderBy(index: string): Collection<T, K> {
    return new Collection(this, {
      index: this.indexOf(index),
      ranges: [null],
      filters: [],
      reverse: false,
      limit: null,
    });
  }

  toCollection(): Collection<T, K> {
    return this.orderBy(this.primaryKey);
  }

  filter(test: (row: T) => boolean): Collection<T, K> {
    return this.toCollection().filter(test);
  }

  each(visit: (row: T) => void): Promise<void> {
    return this.toCollection().each(visit);
  }
}

/** The fields of a key path as the schema writes it: `id`, or `[date+quote]`. */
function keyFields(spec: string): string[] {
  return spec.startsWith('[') ? spec.slice(1, -1).split('+') : [spec];
}

/** Lowest and highest keys, for a range over every key that starts with some fields. */
export const MIN_KEY = -Infinity;
export const MAX_KEY: Key = [[]];
