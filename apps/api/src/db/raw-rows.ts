import { isRecord } from '@balance/core';
import type { SQL } from 'drizzle-orm';
import { z } from 'zod/mini';
import type { Database } from './client';

type Execute = Pick<Database, 'execute'>;

/**
 * The rows of a raw query: Drizzle types the result as unknown, so the driver's shape is checked.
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

/** The rows of a raw query, each parsed with `row` (the SQL casts its columns). */
export async function queryRows<T>(db: Execute, query: SQL, row: z.ZodMiniType<T>): Promise<T[]> {
  return (await rawRows(db, query)).map((r) => row.parse(r));
}
