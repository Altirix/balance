import { sqlState } from '../db/storable';
import type { Log } from '../log';

/** Class name and SQLSTATE only: messages can hold SQL parameters with user data (F17). */
export function safeErrorLabel(err: unknown): string {
  const name = err instanceof Error && /^[A-Za-z0-9_]{1,64}$/.test(err.name) ? err.name : 'Error';
  const code = sqlState(err);
  return code === null ? name : `${name} ${code}`;
}

export function logUnhandledError(log: Log): (err: Error) => void {
  return (err) => log('error', `unhandled error: ${safeErrorLabel(err)}`);
}
