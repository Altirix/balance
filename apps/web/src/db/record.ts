/**
 * A plain object (not null, not an array): the first shape check of a value read from storage,
 * the network or another context, before its fields are read.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
