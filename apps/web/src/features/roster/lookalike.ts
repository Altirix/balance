import { nameSkeleton } from '@balance/core';
import { normalizeLabel } from '@balance/schema';

const keyOf = (name: string): string => normalizeLabel(name).toLocaleLowerCase();

/**
 * The name of a member that `name` looks like, or null. An exact duplicate is not a look-alike:
 * the form refuses it with its own error. A warning only, as in the import wizard (T17).
 */
export function lookAlikeMember(name: string, others: readonly string[]): string | null {
  const key = keyOf(name);
  if (key === '') return null;
  const skeleton = nameSkeleton(normalizeLabel(name));
  for (const other of others) {
    if (keyOf(other) === key) continue;
    if (nameSkeleton(other) === skeleton) return other;
  }
  return null;
}
