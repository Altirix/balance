/**
 * Object storage port (D19). The API stores attachment files through this small interface. Two
 * adapters exist for production and self-hosting (S3 compatible, filesystem) and one for tests
 * (memory). Keys are never user text: `objectKey` builds them from two validated UUIDs, and every
 * adapter refuses a key or a prefix of another shape.
 */

/** What `head` tells about a stored object. */
export interface ObjectInfo {
  bytes: number;
  contentType: string;
}

/** A stored object ready to stream. The caller must read or cancel `body`. */
export interface StoredObject extends ObjectInfo {
  body: ReadableStream<Uint8Array>;
}

/** The storage port. All methods reject with `StorageError` on a store failure. */
export interface ObjectStorage {
  /** Stores (or replaces) one object. The body is held in memory: files are small (2 MiB). */
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
  /** Streams one object, or returns null when it does not exist. */
  get(key: string): Promise<StoredObject | null>;
  /** Size and type of one object, or null when it does not exist. */
  head(key: string): Promise<ObjectInfo | null>;
  /** Deletes one object. Deleting a missing object is not an error. */
  delete(key: string): Promise<void>;
  /** Deletes every object under a prefix such as `<groupId>/`. Returns how many were deleted. */
  deleteByPrefix(prefix: string): Promise<number>;
}

/**
 * A failure of the store. The message is fixed text; it never holds a URL, a key, a response
 * body, or a credential, so it is safe to log.
 */
export class StorageError extends Error {
  /** HTTP status of the store response, when there was one. */
  readonly status: number | null;
  constructor(message: string, status: number | null = null) {
    super(message);
    this.name = 'StorageError';
    this.status = status;
  }
}
