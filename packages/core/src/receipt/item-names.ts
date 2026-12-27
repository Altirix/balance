import type { ItemNameRecord, ProjectionState } from '../projection/state';
import { derivedUuid } from '../sha256';
import { type KnownNames, printedKey } from './readable';

/** The group's own readable names, in name order. */
export function liveItemNames(state: Pick<ProjectionState, 'itemNames'>): ItemNameRecord[] {
  return Object.values(state.itemNames)
    .filter((r) => !r.cleared)
    .sort((a, b) => a.data.name.localeCompare(b.data.name) || (a.id < b.id ? -1 : 1));
}

/** The group's own names by printed name. */
export function knownNames(state: Pick<ProjectionState, 'itemNames'>): KnownNames {
  return new Map(liveItemNames(state).map((r) => [printedKey(r.data.printed_name), r.data.name]));
}

/**
 * The entity ID of a printed name (I31): the one the group has (a restored group keeps mapped
 * IDs), else one derived from the name, so two offline names of one item change one entity.
 * Change the label only together with a data migration.
 */
export function itemNameIdFor(
  state: Pick<ProjectionState, 'groupId' | 'group' | 'itemNames'>,
  printed: string,
): string {
  const key = printedKey(printed);
  const existing = Object.values(state.itemNames).find(
    (r) => printedKey(r.data.printed_name) === key,
  );
  const groupId = state.groupId ?? state.group?.id ?? '';
  return existing?.id ?? derivedUuid(['balance/item-name/v1', groupId, key], 0);
}
