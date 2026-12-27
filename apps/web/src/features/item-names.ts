import { itemNameIdFor, knownNames, printedKey, type ItemNameRecord } from '@balance/core';
import { ItemNameSetPayload } from '@balance/schema';
import { getDb, type BalanceDb } from '../db/store';
import { changeOf } from '../group/events';
import { loadState } from '../group/local';
import { queueChange, queueEvents, type Who } from '../group/queue';
import { type ItemLineDraft, savedNames } from './expenses/split';

/* The group's own list of readable names for what its receipts print. */

/** Names, or renames, what receipts print. Nothing is sent for a name the group has already. */
export async function setItemNames(
  who: Who,
  names: readonly { printed_name: string; name: string }[],
  db: BalanceDb = getDb(),
): Promise<void> {
  const state = await loadState(who.groupId, db);
  const known = knownNames(state);
  // The last one wins when a receipt has one print twice.
  const wanted = new Map(names.map((n) => [printedKey(n.printed_name), n]));
  const changes = [...wanted]
    .filter(([key, { name }]) => known.get(key) !== name)
    .map(([, names]) => {
      const id = itemNameIdFor(state, names.printed_name);
      const version = state.itemNames[id]?.version ?? 0;
      return changeOf('item_name', 'set', { id, version }, ItemNameSetPayload.parse(names));
    });
  if (changes.length > 0) await queueEvents(who, changes, db);
}

/** Keeps the names a person typed over those of a receipt, for the next receipts. */
export function learnItemNames(
  who: Who,
  lines: readonly ItemLineDraft[],
  db: BalanceDb = getDb(),
): Promise<void> {
  const typed = lines.flatMap((line) => {
    const { label, printed_name } = savedNames(line);
    return line.namedBy === 'person' && printed_name !== undefined && label !== ''
      ? [{ printed_name, name: label }]
      : [];
  });
  return setItemNames(who, typed, db);
}

export const clearItemName = (who: Who, record: ItemNameRecord): Promise<void> =>
  queueChange(who, 'item_name', 'cleared', record);
