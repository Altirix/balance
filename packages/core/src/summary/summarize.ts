import { allocate, compareMemberIds } from '../money/allocate';
import { isOpenReceipt } from '../projection/invariants';
import { resolveCategory, type CategoryInfo } from './category';
import type { ProjectionState } from '../projection/state';
import { PERCENT_TOTAL } from './constants';
import type {
  CategorySpend,
  DaySpend,
  SubcategorySpend,
  MemberSpend,
  MonthSpend,
  Summary,
  SummaryOptions,
  SummaryRange,
} from './types';

/** The parts of the projection that a summary reads. */
export type SummarySource = Pick<ProjectionState, 'group' | 'members' | 'expenses' | 'categories'>;

function inRange(date: string, range: SummaryRange): boolean {
  return (range.from === null || date >= range.from) && (range.to === null || date <= range.to);
}

function nextMonth(month: string): string {
  const year = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  return m === 12
    ? `${String(year + 1).padStart(4, '0')}-01`
    : `${String(year).padStart(4, '0')}-${String(m + 1).padStart(2, '0')}`;
}

function add(map: Map<string, number>, key: string, delta: number): void {
  map.set(key, (map.get(key) ?? 0) + delta);
}

function monthList(
  totals: ReadonlyMap<string, number>,
  range: SummaryRange,
  fill: boolean,
): MonthSpend[] {
  const keys = [...totals.keys()].sort();
  const first = range.from === null ? keys[0] : range.from.slice(0, 7);
  const last = range.to === null ? keys[keys.length - 1] : range.to.slice(0, 7);
  if (!fill || first === undefined || last === undefined) {
    return keys.map((month) => ({ month, total: totals.get(month) ?? 0 }));
  }
  const months: MonthSpend[] = [];
  for (let month = first; month <= last; month = nextMonth(month)) {
    months.push({ month, total: totals.get(month) ?? 0 });
  }
  return months;
}

/** Totals, counts, and display data of the categories of one list, by key. */
interface Bucket {
  readonly totals: Map<string, number>;
  readonly counts: Map<string, number>;
  readonly info: Map<string, CategoryInfo>;
}

function bucket(): Bucket {
  return { totals: new Map(), counts: new Map(), info: new Map() };
}

function addTo(b: Bucket, info: CategoryInfo, amount: number): void {
  b.info.set(info.categoryId, info);
  add(b.totals, info.categoryId, amount);
  add(b.counts, info.categoryId, 1);
}

/** Entries of a bucket, largest total first (ties: id order), with their percent shares. */
function ranked(b: Bucket): SubcategorySpend[] {
  const ids = [...b.totals.keys()]
    .sort()
    .sort((x, y) => (b.totals.get(y) ?? 0) - (b.totals.get(x) ?? 0) || (x < y ? -1 : 1));
  const totals = ids.map((id) => b.totals.get(id) ?? 0);
  const shareOf = percents(totals, ids);
  return ids.map((id, i) => {
    const info = b.info.get(id) as CategoryInfo;
    return {
      categoryId: id,
      name: info.name,
      icon: info.icon,
      color: info.color,
      total: totals[i] as number,
      percent: shareOf[i] as number,
      count: b.counts.get(id) ?? 0,
      remainder: false,
    };
  });
}

/**
 * The breakdown of the top-level category `id` (D37): its sub-categories, then the remainder
 * filed under the category itself, which takes part in the shares but always comes last. Empty
 * when no sub-category has expenses. A sub-category never has the key of its parent.
 */
function breakdown(subs: Bucket | undefined, direct: Bucket, id: string): SubcategorySpend[] {
  if (subs === undefined) return [];
  const own = direct.info.get(id);
  if (own === undefined) return ranked(subs);
  const entries = ranked({
    totals: new Map([...subs.totals, [id, direct.totals.get(id) ?? 0]]),
    counts: new Map([...subs.counts, [id, direct.counts.get(id) ?? 0]]),
    info: new Map([...subs.info, [id, own]]),
  });
  const remainder = entries.find((e) => e.categoryId === id) as SubcategorySpend;
  return [...entries.filter((e) => e !== remainder), { ...remainder, remainder: true }];
}

/** Percent shares in hundredths. Only positive totals take part, largest remainder (D10). */
function percents(totals: readonly number[], ids: readonly string[]): number[] {
  const weights = totals.map((total) => Math.max(0, total));
  if (!weights.some((w) => w > 0)) return totals.map(() => 0);
  return allocate(PERCENT_TOTAL, ids, weights);
}

/**
 * Summary of non-deleted expenses with an expense date in `range` (F15, D23). An open receipt
 * (I21) is left out until every line has a member: it does not count yet. All amounts are
 * base-currency minor units, as stored on the expense. Refunds are negative expenses and reduce
 * the totals. Settlements are not spending and are ignored. Pure: same input, same output.
 * Expense dates are calendar dates in the group time zone (D28), so months need no conversion.
 */
export function summarize(
  state: SummarySource,
  range: SummaryRange = { from: null, to: null },
  options: SummaryOptions = {},
): Summary {
  // Top-level categories, the sub-categories of each, and expenses filed under a top level itself.
  const tops = bucket();
  const subsOf = new Map<string, Bucket>();
  const direct = bucket();
  const shares = new Map<string, number>();
  const paid = new Map<string, number>();
  const months = new Map<string, number>();
  const days = new Map<string, number>();
  const dayCounts = new Map<string, number>();
  let total = 0;
  let count = 0;

  for (const expense of Object.values(state.expenses)) {
    if (expense.deleted) continue;
    const data = expense.data;
    if (!inRange(data.expense_date, range)) continue;
    if (isOpenReceipt(data.split)) continue;
    count += 1;
    total += data.base_amount;
    const info = resolveCategory(state, data.category_id);
    const top = info.parent ?? info;
    addTo(tops, top, data.base_amount);
    if (info.parent === null) addTo(direct, info, data.base_amount);
    else {
      const subs = subsOf.get(top.categoryId) ?? bucket();
      subsOf.set(top.categoryId, subs);
      addTo(subs, info, data.base_amount);
    }
    for (const share of data.shares) add(shares, share.member_id, share.base_amount);
    for (const payer of data.payers) add(paid, payer.member_id, payer.base_amount);
    add(months, data.expense_date.slice(0, 7), data.base_amount);
    add(days, data.expense_date, data.base_amount);
    add(dayCounts, data.expense_date, 1);
  }

  const byCategory: CategorySpend[] = ranked(tops).map((e) => ({
    categoryId: e.categoryId,
    name: e.name,
    icon: e.icon,
    color: e.color,
    total: e.total,
    percent: e.percent,
    count: e.count,
    subcategories: breakdown(subsOf.get(e.categoryId), direct, e.categoryId),
  }));

  const memberIds = new Set([...Object.keys(state.members), ...shares.keys(), ...paid.keys()]);
  const byMember: MemberSpend[] = [...memberIds]
    .sort(compareMemberIds)
    .map((memberId) => ({
      memberId,
      name: state.members[memberId]?.data.name ?? '',
      share: shares.get(memberId) ?? 0,
      paid: paid.get(memberId) ?? 0,
    }))
    .filter((m) => {
      const record = state.members[m.memberId];
      return record === undefined || !record.archived || m.share !== 0 || m.paid !== 0;
    });

  return {
    currency: state.group?.data.base_currency ?? '',
    total,
    count,
    byCategory,
    byMember,
    byMonth: monthList(months, range, options.fillEmptyMonths ?? true),
    byDay: [...days.keys()].sort().map((date): DaySpend => ({
      date,
      total: days.get(date) ?? 0,
      count: dayCounts.get(date) ?? 0,
    })),
  };
}
