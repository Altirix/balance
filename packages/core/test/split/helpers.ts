import type { MemberId, Split } from '@balance/schema';
import fc from 'fast-check';
import {
  expenseLike,
  memberIds,
  nonZeroAmount,
  percentSplit,
  shuffled,
  weightedMembers,
} from '../support/arbitraries';

/** Test member IDs are plain strings; the schema brands them. Core never checks the brand. */
export function mid(id: string): MemberId {
  return id as MemberId;
}

/** Equal split over `ids`. */
export function equalSplit(ids: readonly string[]): Split {
  return { method: 'equal', inputs: { participants: ids.map((id) => ({ member_id: mid(id) })) } };
}

/** Exact split from `[id, amount]` rows. */
export function exactSplit(rows: readonly (readonly [string, number])[]): Split {
  return {
    method: 'exact',
    inputs: { participants: rows.map(([id, amount]) => ({ member_id: mid(id), amount })) },
  };
}

/** Percent split from `[id, basis points]` rows. */
export function percentSplitOf(rows: readonly (readonly [string, number])[]): Split {
  return {
    method: 'percent',
    inputs: {
      participants: rows.map(([id, basis_points]) => ({ member_id: mid(id), basis_points })),
    },
  };
}

/** Weight split from `[id, thousandths]` rows. */
export function weightSplitOf(rows: readonly (readonly [string, number])[]): Split {
  return {
    method: 'weight',
    inputs: {
      participants: rows.map(([id, thousandths]) => ({ member_id: mid(id), thousandths })),
    },
  };
}

/** Returns the same split with its participant rows in another order. Item splits are unchanged. */
export function withParticipants<S extends Split>(split: S, order: readonly number[]): S {
  if (split.method === 'item') return split;
  const rows = split.inputs.participants as readonly unknown[];
  return {
    ...split,
    inputs: { ...split.inputs, participants: order.map((i) => rows[i]) },
  } as S;
}

/** The refund of `split` for the mirror total: exact amounts are negated, other inputs stay. */
export function mirrorSplit(split: Split): Split {
  if (split.method !== 'exact') return split;
  return {
    method: 'exact',
    inputs: {
      participants: split.inputs.participants.map((p) => ({ ...p, amount: 0 - p.amount })),
    },
  };
}

/** A valid expense total and split for one of the four methods, with the group's member IDs. */
export interface SplitCase {
  readonly total: number;
  readonly currency: string;
  readonly split: Split;
  readonly members: string[];
}

const extraMembers = memberIds(0, 3);

function withGroup(total: number, currency: string, split: Split, ids: readonly string[]) {
  return extraMembers.map((extra) => ({
    total,
    currency,
    split,
    members: [...new Set([...ids, ...extra])],
  }));
}

const equalCase: fc.Arbitrary<SplitCase> = fc
  .tuple(nonZeroAmount, memberIds())
  .chain(([total, ids]) => withGroup(total, 'GBP', equalSplit(ids), ids));

const exactCase: fc.Arbitrary<SplitCase> = expenseLike
  .filter((e) => e.shares.some((s) => s.amount !== 0))
  .chain((e) =>
    withGroup(
      e.total.amount,
      e.total.currency,
      exactSplit(e.shares.map((s) => [s.id, s.amount] as const)),
      [...e.shares, ...e.payers].map((l) => l.id),
    ),
  );

const percentCase: fc.Arbitrary<SplitCase> = fc
  .tuple(nonZeroAmount, percentSplit)
  .chain(([total, p]) =>
    withGroup(
      total,
      'EUR',
      percentSplitOf(p.ids.map((id, i) => [id, p.weights[i] as number])),
      p.ids,
    ),
  );

const weightCase: fc.Arbitrary<SplitCase> = fc
  .tuple(nonZeroAmount, weightedMembers)
  .chain(([total, w]) =>
    withGroup(
      total,
      'JPY',
      weightSplitOf(w.ids.map((id, i) => [id, w.weights[i] as number])),
      w.ids,
    ),
  );

/** Any valid split case over equal, exact, percent and weight. */
export const splitCase: fc.Arbitrary<SplitCase> = fc.oneof(
  equalCase,
  exactCase,
  percentCase,
  weightCase,
);

/** A split case plus a permutation of its participant rows. */
export const permutedSplitCase: fc.Arbitrary<[SplitCase, number[]]> = splitCase.chain((c) => {
  const n = c.split.method === 'item' ? 0 : c.split.inputs.participants.length;
  return shuffled(Array.from({ length: n }, (_, i) => i)).map(
    (order) => [c, order] as [SplitCase, number[]],
  );
});
