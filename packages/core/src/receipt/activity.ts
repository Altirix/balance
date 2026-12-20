import type { ExpenseCreatedPayload, ItemId, MemberId } from '@balance/schema';
import { compareMemberIds } from '../money/allocate';

/** Longest pause between two taps of one session, in milliseconds (activity log). */
export const ASSIGNMENT_SESSION_GAP_MS = 10 * 60 * 1000;

/** What changed for one member between two versions of a receipt. */
export interface MemberAssignmentChange {
  readonly member_id: MemberId;
  readonly added: readonly ItemId[];
  readonly removed: readonly ItemId[];
  readonly reweighted: readonly ItemId[];
}

type Lines = Extract<ExpenseCreatedPayload['split'], { method: 'item' }>['inputs']['items'];

function linesOf(data: ExpenseCreatedPayload | undefined): Lines {
  return data?.split.method === 'item' ? data.split.inputs.items : [];
}

/**
 * Who got or lost which lines between two versions of an expense, one entry for each member with a
 * change, in member ID order.
 */
export function diffItemAssignments(
  before: ExpenseCreatedPayload | undefined,
  after: ExpenseCreatedPayload,
): MemberAssignmentChange[] {
  const old = new Map(linesOf(before).map((l) => [l.item_id, l]));
  const byMember = new Map<
    MemberId,
    { added: ItemId[]; removed: ItemId[]; reweighted: ItemId[] }
  >();
  const entry = (id: MemberId) => {
    let e = byMember.get(id);
    if (e === undefined) {
      e = { added: [], removed: [], reweighted: [] };
      byMember.set(id, e);
    }
    return e;
  };
  for (const line of linesOf(after)) {
    const prev = old.get(line.item_id);
    if (prev === undefined) continue;
    const was = new Map(prev.assignees.map((a) => [a.member_id, a.weight]));
    const now = new Map(line.assignees.map((a) => [a.member_id, a.weight]));
    for (const [id, weight] of now) {
      const w = was.get(id);
      if (w === undefined) entry(id).added.push(line.item_id);
      else if (w !== weight) entry(id).reweighted.push(line.item_id);
    }
    for (const id of was.keys()) if (!now.has(id)) entry(id).removed.push(line.item_id);
  }
  return [...byMember.entries()]
    .sort(([a], [b]) => compareMemberIds(a, b))
    .map(([member_id, e]) => ({ member_id, ...e }));
}

/** Fields of a stored or pending event that `assignmentSessions` reads. */
export interface AssignmentEventLike {
  readonly type: string;
  readonly entity_id: string;
  readonly author_member_id: string | null;
  readonly server_ts?: string | null;
  readonly client_ts: string;
}

function timeOf(e: AssignmentEventLike): number {
  return new Date(e.server_ts ?? e.client_ts).getTime();
}

/**
 * Groups activity entries for the log: `expense.items_assigned` events by the same author on the
 * same expense, each at most `maxGapMs` after that author's previous one, form one session.
 */
export function assignmentSessions<T extends AssignmentEventLike>(
  events: readonly T[],
  maxGapMs: number = ASSIGNMENT_SESSION_GAP_MS,
): T[][] {
  const groups: T[][] = [];
  const open = new Map<string, Map<string | null, T[]>>();
  for (const e of events) {
    if (e.type !== 'expense.items_assigned') {
      open.delete(e.entity_id);
      groups.push([e]);
      continue;
    }
    let byAuthor = open.get(e.entity_id);
    if (byAuthor === undefined) {
      byAuthor = new Map();
      open.set(e.entity_id, byAuthor);
    }
    const session = byAuthor.get(e.author_member_id);
    const last = session?.[session.length - 1];
    if (session !== undefined && last !== undefined && timeOf(e) - timeOf(last) <= maxGapMs) {
      session.push(e);
      continue;
    }
    const fresh = [e];
    byAuthor.set(e.author_member_id, fresh);
    groups.push(fresh);
  }
  return groups;
}
