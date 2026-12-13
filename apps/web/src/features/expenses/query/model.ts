import type { AmountTest, DaySpan } from './values';

/** A member the search can name: `@ines`, `paid:ines`. */
export interface QueryMember {
  id: string;
  name: string;
  /** What to type after `@` or `paid:`: unique in the group (`ines`, `ines.s`). */
  handle: string;
}

/** A category the search can name: `in:groceries`. */
export interface QueryCategory {
  id: string;
  label: string;
  parentId: string | null;
  /** What to type after `in:`: the folded label with hyphens for spaces (`eating-out`). */
  handle: string;
}

/** What the search needs to read names and dates. */
export interface QueryContext {
  /** `YYYY-MM-DD` in the group's time zone. */
  today: string;
  /** The member this device is: `me`. */
  meId: string;
  members: readonly QueryMember[];
  categories: readonly QueryCategory[];
  /** Group currency, for chip labels such as "Over €50". */
  currency: string;
}

export type PersonKey = 'paid' | 'with' | 'involved' | 'owes' | 'owed';
export type SplitKind = 'equal' | 'shares' | 'exact';
export type IsKind = 'recurring' | 'pending' | 'refund';
export type HasKind = 'receipt' | 'note';

/** One finished operator, with its value read. */
export type Filter =
  | { key: PersonKey; memberId: string; me: boolean; name: string }
  | { key: 'in'; categoryIds: ReadonlySet<string>; label: string }
  | { key: 'date'; span: DaySpan; how: 'on' | 'after' | 'before' }
  | { key: 'amount'; test: AmountTest; how: 'compare' | 'exact' }
  | { key: 'has'; what: HasKind }
  | { key: 'item'; text: string }
  | { key: 'split'; kind: SplitKind }
  | { key: 'cur'; code: string }
  | { key: 'is'; what: IsKind }
  /** A value the search cannot read: a red chip that matches nothing. `op` is what came before it (`paid:`, `@`, `>`). */
  | { key: 'error'; problem: ValueProblem; value: string; op: string };

/** Why a value could not be read: no such member or category, or not a date, amount or choice. */
export type ValueProblem = 'member' | 'category' | 'date' | 'amount' | 'currency' | 'choice';

/** The parsed query. `start` and `end` are where the node's words stand in the query. */
export type QueryNode =
  | { kind: 'text'; text: string; start: number; end: number }
  | { kind: 'filter'; filter: Filter; raw: string; start: number; end: number }
  | { kind: 'not'; child: QueryNode; start: number; end: number }
  | { kind: 'or'; children: QueryNode[]; start: number; end: number }
  | { kind: 'and'; children: QueryNode[]; start: number; end: number };

/** A note under the field about something the search read in its own way. */
export type QueryHint =
  | { kind: 'unknown-key'; key: string }
  | { kind: 'closed-bracket' }
  | { kind: 'extra-bracket' }
  | { kind: 'extra-or' };

export interface ParsedQuery {
  /** The top-level terms, all of which must match. */
  terms: QueryNode[];
  hints: QueryHint[];
}
