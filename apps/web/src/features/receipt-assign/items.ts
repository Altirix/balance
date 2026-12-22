import { compareMemberIds, type ExpenseRecord } from '@balance/core';
import {
  type ExpenseCreatedPayload,
  type ItemAssignmentChange,
  ItemId,
  MemberId,
} from '@balance/schema';
import { countOf, draftFromSplit, type ItemLineDraft, type ItemsDraft } from '../expenses/split';
import type { ItemInputs } from './model';

/* A saved receipt's items as the drafts Assign items edits, and what a change of them means. */

/** The saved items with the taps so far. A fee is named by its place, so its row keeps its key. */
export function receiptItems(record: ExpenseRecord, inputs: ItemInputs): ItemsDraft {
  const { currency, items } = record.data;
  const labels = Object.fromEntries(items.map((i) => [i.id, i.label]));
  const draft = draftFromSplit({ method: 'item', inputs }, currency, labels).items;
  // One order on every phone (G5), whoever tapped first.
  const lines = draft.lines.map((line) => ({
    ...line,
    assignees: line.assignees.toSorted(compareMemberIds),
  }));
  return { ...draft, lines, fees: draft.fees?.map((fee, i) => ({ ...fee, id: `saved-${i}` })) };
}

/** `items` with the people of `live` on every line both have. */
export function withPeopleOf(items: ItemsDraft, live: ItemsDraft): ItemsDraft {
  const people = new Map(live.lines.map((l) => [l.id, l]));
  return {
    ...items,
    lines: items.lines.map((line) => {
      const now = people.get(line.id);
      return now === undefined
        ? line
        : { ...line, assignees: now.assignees, weights: now.weights ?? {} };
    }),
  };
}

const weightOn = (line: ItemLineDraft, id: string) =>
  line.assignees.includes(id) ? countOf(line, id) : 0;

/** The taps from one draft to the next, on the lines the saved receipt has. */
export function tapsBetween(
  before: ItemsDraft,
  after: ItemsDraft,
  saved: ItemsDraft,
): ItemAssignmentChange[] {
  const known = new Set(saved.lines.map((l) => l.id));
  const old = new Map(before.lines.map((l) => [l.id, l]));
  return after.lines.flatMap((line) => {
    const was = old.get(line.id);
    if (was === undefined || !known.has(line.id)) return [];
    return [...new Set([...was.assignees, ...line.assignees])]
      .filter((id) => weightOn(was, id) !== weightOn(line, id))
      .map((id) => ({
        item_id: ItemId.parse(line.id),
        member_id: MemberId.parse(id),
        weight: weightOn(line, id),
      }));
  });
}

const nobodyOn = <L extends object>(line: L) => ({ ...line, assignees: [], weights: undefined });

/** Everything of a draft but who had what, to compare. */
export function draftContentOf(items: ItemsDraft): string {
  return JSON.stringify({ ...items, lines: items.lines.map(nobodyOn) });
}

/** Everything of a saved receipt but who had what, to compare. */
export function contentOf({ split, items }: ExpenseCreatedPayload): string {
  if (split.method !== 'item') return '';
  return JSON.stringify([
    { ...split.inputs, items: split.inputs.items.map(nobodyOn) },
    items.filter((i) => i.kind === 'item').map((i) => i.label),
  ]);
}
