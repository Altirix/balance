import type { ItemNameRecord, ProjectionState } from '../projection/state';
import { derivedUuid } from '../sha256';
import { type KnownNames, needsName, printedKey } from './readable';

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

/** A shorthand name on the group's receipts that has no readable one, and the last expense with it. */
export interface UnnamedPrint {
  printed: string;
  expense: { title: string; date: string };
}

/** The shorthand names of the group's saved receipts that nobody has named yet, newest first. */
export function unnamedPrints(state: ProjectionState): UnnamedPrint[] {
  const known = knownNames(state);
  const found = new Map<string, UnnamedPrint>();
  const newestFirst = Object.values(state.expenses)
    .filter((e) => !e.deleted)
    .sort(
      (a, b) => b.data.expense_date.localeCompare(a.data.expense_date) || (a.id < b.id ? -1 : 1),
    );
  for (const { data } of newestFirst) {
    for (const { kind, label, printed_name } of data.items) {
      const key = printedKey(label);
      if (kind !== 'item' || printed_name !== undefined || found.has(key) || known.has(key))
        continue;
      if (!needsName(label)) continue;
      found.set(key, { printed: label, expense: { title: data.title, date: data.expense_date } });
    }
  }
  return [...found.values()];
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
