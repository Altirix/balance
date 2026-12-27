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

/**
 * Keeps the names that a person typed or the LLM gave, for the next receipts. The app works its
 * own out again.
 */
export function learnItemNames(
  who: Who,
  lines: readonly ItemLineDraft[],
  db: BalanceDb = getDb(),
): Promise<void> {
  const learned = lines.flatMap((line) => {
    const { label, printed_name } = savedNames(line);
    return line.namedBy !== undefined &&
      line.namedBy !== 'app' &&
      printed_name !== undefined &&
      label !== ''
      ? [{ printed_name, name: label }]
      : [];
  });
  return setItemNames(who, learned, db);
}

/** Saves an edit of the list. A changed receipt name is another entry, so the old one goes. */
export async function saveItemName(
  who: Who,
  opened: ItemNameRecord | undefined,
  names: ItemNameSetPayload,
): Promise<void> {
  if (
    opened === undefined ||
    printedKey(opened.data.printed_name) === printedKey(names.printed_name)
  ) {
    return setItemNames(who, [names]);
  }
  await queueEvents(who, (state) => {
    const id = itemNameIdFor(state, names.printed_name);
    return [
      changeOf('item_name', 'cleared', opened),
      changeOf('item_name', 'set', { id, version: state.itemNames[id]?.version ?? 0 }, names),
    ];
  });
}

export const clearItemName = (who: Who, record: ItemNameRecord): Promise<void> =>
  queueChange(who, 'item_name', 'cleared', record);
