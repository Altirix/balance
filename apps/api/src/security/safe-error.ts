import { sqlState } from '../db/storable';
import type { Log } from '../log';

/**
 * Text that is safe to log for an error: its class name and, for a database error, the five
 * character SQLSTATE. Never the message: database and Drizzle messages can hold the SQL and its
 * parameters, which can hold user data (F17).
 */
export function safeErrorLabel(err: unknown): string {
  const name = err instanceof Error && /^[A-Za-z0-9_]{1,64}$/.test(err.name) ? err.name : 'Error';
  const code = sqlState(err);
  return code === null ? name : `${name} ${code}`;
}

/** The `onUnhandledError` of the app: logs the safe label of the error, never its message. */
export function logUnhandledError(log: Log): (err: Error) => void {
  return (err) => log('error', `unhandled error: ${safeErrorLabel(err)}`);
}
