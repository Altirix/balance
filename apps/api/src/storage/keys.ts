import { StorageError } from './types';

/** One path segment of a key: letters, digits, `_` and `-`. No dots, so no `.` and no `..`. */
const SEGMENT = '[A-Za-z0-9_-]{1,64}';
const KEY = new RegExp(`^${SEGMENT}(?:/${SEGMENT}){0,3}$`);
const PREFIX = new RegExp(`^${SEGMENT}(?:/${SEGMENT}){0,2}/$`);

/** Object key of an attachment: `<groupId>/<attachmentId>`. Both must be canonical UUIDs. */
export function objectKey(groupId: string, attachmentId: string): string {
  const key = `${groupId}/${attachmentId}`;
  if (!UUID_PAIR.test(key)) throw new StorageError('Object key is not a pair of UUIDs');
  return key;
}

/** Prefix that holds every object of a group: `<groupId>/`. */
export function groupPrefix(groupId: string): string {
  const prefix = `${groupId}/`;
  if (!UUID_PREFIX.test(prefix)) throw new StorageError('Object prefix is not a UUID');
  return prefix;
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const UUID_PAIR = new RegExp(`^${UUID}/${UUID}$`);
const UUID_PREFIX = new RegExp(`^${UUID}/$`);

/** Throws unless `key` is a safe key. Adapters call it first, so a bad key never reaches a path. */
export function assertSafeKey(key: string): void {
  if (!KEY.test(key)) throw new StorageError('Object key is not allowed');
}

/** Throws unless `prefix` is a safe, non-empty prefix that ends with a slash. */
export function assertSafePrefix(prefix: string): void {
  if (!PREFIX.test(prefix)) throw new StorageError('Object prefix is not allowed');
}
