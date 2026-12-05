import type { ExpenseCreatedPayload, ItemId, MemberId } from '@balance/schema';
import { compareMemberIds } from '../money/allocate';

/** Longest pause between two taps of one session, in milliseconds (activity log, M5-05). */
export const ASSIGNMENT_SESSION_GAP_MS = 10 * 60 * 1000;

/** What changed for one member between two versions of a receipt. */
export interface MemberAssignmentChange {
  readonly member_id: MemberId;
  /** Lines the member is now on and was not on before, in receipt order. */
  readonly added: readonly ItemId[];
  /** Lines the member was on and is not on now, in receipt order. */
  readonly removed: readonly ItemId[];
  /** Lines where the member stays with another weight, in receipt order. */
  readonly reweighted: readonly ItemId[];
}

type Lines = Extract<ExpenseCreatedPayload['split'], { method: 'item' }>['inputs']['items'];

function linesOf(data: ExpenseCreatedPayload | undefined): Lines {
  return data?.split.method === 'item' ? data.split.inputs.items : [];
}

/**
 * Who got or lost which lines between two versions of an expense (M5-05), one entry for each
 * member with a change, in member ID order. Use the record before the first and after the last
 * event of a session (`assignmentSessions`) for one activity line per session, or the records
 * around one event for one line per event. Lines that exist in only one version are ignored: the
 * edit that added or removed them has its own entry.
 */
export function diffItemAssignments(
  before: ExpenseCreatedPayload | undefined,
  after: ExpenseCreatedPayload,
): MemberAssignmentChange[] {
  const old = new Map(linesOf(before).map((l) => [l.item_id, l]));
  const byMember = new Map<string, { added: ItemId[]; removed: ItemId[]; reweighted: ItemId[] }>();
  const entry = (id: string) => {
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
    .map(([member_id, e]) => ({ member_id: member_id as MemberId, ...e }));
}

/** Fields of a stored or pending event that `assignmentSessions` reads. */
export interface AssignmentEventLike {
  readonly type: string;
  readonly entity_id: string;
  readonly author_member_id: string | null;
  /** Server time when stored, else the client time. ISO 8601. */
  readonly server_ts?: string | null;
  readonly client_ts: string;
}

function timeOf(e: AssignmentEventLike): number {
  return new Date(e.server_ts ?? e.client_ts).getTime();
}

/**
 * Groups activity entries for the log (M5-05): `expense.items_assigned` events by the same author
 * on the same expense, each at most `maxGapMs` after that author's previous one, form one session.
 * Any other event on that expense ends every session on it. Events on other entities and taps by
 * other members do not, because several members tap at the same time. Every other event is a
 * group of one. Groups come in the order of their first event; events keep their order.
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
