import { isRecord } from '@balance/core';
import type { SQL } from 'drizzle-orm';
import { z } from 'zod/mini';
import type { Database } from './client';

/** Anything that runs a raw query: the database or a transaction. */
interface Execute {
  execute: Database['execute'];
}

/**
 * The rows of a raw query (`db.execute`), as plain objects. Drizzle types a raw result as
 * unknown; this checks the driver's `{ rows: [...] }` shape. Callers read each column with a
 * check of their own, or through `queryRows` with a schema.
 */
export async function rawRows(
  db: Execute,
  query: SQL,
): Promise<Readonly<Record<string, unknown>>[]> {
  const result: unknown = await db.execute(query);
  const rows = isRecord(result) ? result.rows : undefined;
  if (!Array.isArray(rows) || !rows.every(isRecord)) {
    throw new TypeError('A raw query did not return rows');
  }
  return rows;
}

/**
 * The rows of a raw query, each parsed with `row`. Raw queries cast their columns (`::int`,
 * `::text`), so the schema names the types the SQL gives.
 */
export async function queryRows<T>(db: Execute, query: SQL, row: z.ZodMiniType<T>): Promise<T[]> {
  return (await rawRows(db, query)).map((r) => row.parse(r));
}
