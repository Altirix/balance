import {
  budgetReport,
  compareMemberIds,
  summarize,
  type MemberRecord,
  type ProjectionState,
  type SummaryRange,
} from '@balance/core';
import { wholeMonthOf } from '../summary/dates';
import { budgetLineName } from '../budget';

/** Joins the names of several payers in one cell. */
const PAYER_SEPARATOR = '; ';

export function memberName(state: ProjectionState, id: string): string {
  return state.members[id]?.data.name ?? '?';
}

export function payerNames(
  state: ProjectionState,
  payers: readonly { readonly member_id: string }[],
): string {
  return payers.map((p) => memberName(state, p.member_id)).join(PAYER_SEPARATOR);
}

export function balanceDirection(amount: number): 'owed' | 'owes' | 'settled' {
  if (amount > 0) return 'owed';
  return amount < 0 ? 'owes' : 'settled';
}

/**
 * The members that get a column, in join order and then ID order: everyone who has not been
 * archived, and an archived member who has a balance or is in `involved`. A repeated name gets a
 * number, so two columns never share a header.
 */
export function columnMembers(
  state: ProjectionState,
  balances: ReadonlyMap<string, number>,
  involved: Iterable<string> = [],
): { readonly id: string; readonly header: string }[] {
  const keep = new Set(involved);
  for (const [id, amount] of balances) if (amount !== 0) keep.add(id);
  const joined = (m: MemberRecord) => m.data.periods[0]?.join_date ?? '';
  const seen = new Map<string, number>();
  return Object.values(state.members)
    .sort((a, b) => joined(a).localeCompare(joined(b)) || compareMemberIds(a.id, b.id))
    .filter((member) => !member.archived || keep.has(member.id))
    .map((member) => {
      const name = member.data.name;
      const count = (seen.get(name) ?? 0) + 1;
      seen.set(name, count);
      return { id: member.id, header: count === 1 ? name : `${name} (${count})` };
    });
}

/**
 * The budgets of the Summaries screen as rows, in minor units of the group currency. A budget is
 * monthly, so spending is compared only when `range` is one whole calendar month (`month` is then
 * `YYYY-MM`); else `spent` and `remaining` are null.
 */
export function budgetRows(state: ProjectionState, range: SummaryRange) {
  const month = wholeMonthOf(range);
  const report = budgetReport(
    state,
    month === null ? { total: 0, byCategory: [] } : summarize(state, range),
  );
  const lines = [...(report.group === null ? [] : [report.group]), ...report.categories];
  return {
    month,
    rows: lines.map((line) => ({
      /** The budget's ID: one row each. */
      key: line.budgetId,
      name: budgetLineName(line),
      amount: line.amount,
      spent: month === null ? null : Math.max(0, line.spent),
      remaining: month === null ? null : line.remaining,
      over: month !== null && line.over,
    })),
  };
}
