import type { PresetRecord } from '@balance/core';
import type { ItemLineDraft } from './split-draft';

/*
 * Who had an item (the item sheet's "Who had it" card, board ScanItemsWho): the people on a line,
 * and how many of it each had. A count is the person's weight on the line; no entry is 1.
 */

type Patch = Pick<ItemLineDraft, 'assignees' | 'weights'>;

/** How many of the line a person had: their weight, 1 when none is kept. */
export function countOf(line: ItemLineDraft, memberId: string): number {
  return line.weights?.[memberId] ?? 1;
}

/** The line with these people added, each with a count of 1, in group order. */
export function withPeople(
  line: ItemLineDraft,
  ids: readonly string[],
  order: readonly string[],
): Patch {
  const on = new Set([...line.assignees, ...ids]);
  return { assignees: order.filter((id) => on.has(id)), weights: { ...line.weights } };
}

/** The line without this person. Their count goes with them. */
export function withoutPerson(line: ItemLineDraft, memberId: string): Patch {
  const weights = { ...line.weights };
  delete weights[memberId];
  return { assignees: line.assignees.filter((a) => a !== memberId), weights };
}

/** The line with this person's count set; a count under 1 takes them off the line. */
export function withCount(line: ItemLineDraft, memberId: string, count: number): Patch {
  if (count < 1) return withoutPerson(line, memberId);
  const weights = { ...line.weights };
  if (count === 1) delete weights[memberId];
  else weights[memberId] = count;
  return { assignees: line.assignees, weights };
}

/**
 * Give a line to a member or take it back (Assign items' tap on a row). A saved receipt's counts
 * stay with their members.
 */
export function toggleAssignee(line: ItemLineDraft, memberId: string, order: readonly string[]) {
  return line.assignees.includes(memberId)
    ? withoutPerson(line, memberId)
    : withPeople(line, [memberId], order);
}

/** A preset's parts as the smallest whole counts: 50% / 25% / 25% is 2, 1, 1. */
function presetCounts(preset: PresetRecord, members: readonly string[]): Map<string, number> {
  const { split } = preset.data;
  const parts = (
    split.method === 'percent'
      ? split.inputs.participants.map((p) => [p.member_id, p.basis_points] as const)
      : split.inputs.participants.map((p) => [p.member_id, p.thousandths] as const)
  ).filter(([id, part]) => part > 0 && members.includes(id));
  const divisor = parts.reduce((d, [, part]) => gcd(d, part), 0);
  return new Map(parts.map(([id, part]) => [id, part / divisor]));
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/** The line shared as the preset splits, among the members who can have it. Null: no one can. */
export function withPreset(
  line: ItemLineDraft,
  preset: PresetRecord,
  order: readonly string[],
): Patch | null {
  const counts = presetCounts(preset, order);
  if (counts.size === 0) return null;
  const weights: Record<string, number> = {};
  for (const [id, count] of counts) if (count !== 1) weights[id] = count;
  return { assignees: order.filter((id) => counts.has(id)), weights };
}

/** The preset the line is shared by now (same people, same counts), if any. */
export function presetOnLine(
  line: ItemLineDraft,
  presets: readonly PresetRecord[],
  order: readonly string[],
): PresetRecord | undefined {
  if (line.assignees.length < 2) return undefined;
  const mine = new Map(line.assignees.map((id) => [id, countOf(line, id)]));
  const divisor = [...mine.values()].reduce(gcd, 0);
  return presets.find((preset) => {
    const counts = presetCounts(preset, order);
    return (
      counts.size === mine.size &&
      [...mine].every(([id, count]) => counts.get(id) === count / divisor)
    );
  });
}
