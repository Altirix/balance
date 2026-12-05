import { sha256 } from '../recurrence/sha256';
import type { ProjectionState } from '../projection/state';

/** Version label of the derivation. Change it only together with a data migration. */
const DERIVATION_LABEL = 'balance/budget/v1';

/** Scope key of the group budget in the derivation. Category IDs are UUIDs, so they never match. */
const GROUP_SCOPE = 'group';

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Entity ID of the budget of one scope in one group (F15-A4, I22): the group budget when
 * `categoryId` is null, else the budget of that category. Same inputs give the same ID on every
 * device, so two members who set the same budget offline change one entity and the later change
 * wins (D07). A valid UUIDv7 with a zero time: the version and variant bits are fixed, the other
 * 74 bits come from SHA-256 over a versioned label, the group ID and the scope.
 */
export function budgetEntityId(groupId: string, categoryId: string | null): string {
  const digest = sha256([DERIVATION_LABEL, groupId, categoryId ?? GROUP_SCOPE].join('\u0000'));
  const bytes = new Uint8Array(16);
  bytes[6] = 0x70 | ((digest[0] as number) & 0x0f);
  bytes[7] = digest[1] as number;
  bytes[8] = 0x80 | ((digest[2] as number) & 0x3f);
  bytes.set(digest.subarray(3, 10), 9);
  const h = hex(bytes);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * Entity ID to use for a `budget.set` of one scope: the budget that the state already has for
 * the scope (also a cleared one), else the derived ID. A group restored from a JSON export keeps
 * its budgets under mapped IDs, so the state wins over the derivation.
 */
export function budgetIdFor(
  state: Pick<ProjectionState, 'groupId' | 'group' | 'budgets'>,
  categoryId: string | null,
): string {
  const existing = Object.values(state.budgets).find((b) => b.data.category_id === categoryId);
  if (existing !== undefined) return existing.id;
  return budgetEntityId(state.groupId ?? state.group?.id ?? '', categoryId);
}
