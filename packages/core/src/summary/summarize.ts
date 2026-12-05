import { categoryById, CATEGORY_PALETTE, type CategoryColor } from '@balance/schema';
import { allocate, compareMemberIds } from '../money/allocate';
import { isOpenReceipt } from '../projection/invariants';
import type { ProjectionState } from '../projection/state';
import { OTHER_CATEGORY_ID, PERCENT_TOTAL } from './constants';
import type {
  CategorySpend,
  MemberSpend,
  MonthSpend,
  Summary,
  SummaryOptions,
  SummaryRange,
} from './types';

/** The parts of the projection that a summary reads. */
export type SummarySource = Pick<ProjectionState, 'group' | 'members' | 'expenses' | 'categories'>;

const COLOR_TOKENS = Object.keys(CATEGORY_PALETTE) as CategoryColor[];

/** Stable colour for a custom category, from its id. Integer hash, so every device agrees. */
function customColor(id: string): CategoryColor {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) {
    hash = (hash * 31 + id.charCodeAt(i)) % 1_000_003;
  }
  return COLOR_TOKENS[hash % COLOR_TOKENS.length] as CategoryColor;
}

interface CategoryInfo {
  readonly categoryId: string;
  readonly name: string;
  readonly icon: string;
  readonly color: CategoryColor;
}

/**
 * Resolves an expense category id. A custom category in the state wins, then a seed id, and
 * anything else becomes "other". The id is any string: expenses may carry a UUID or a seed id.
 */
function resolveCategory(
  state: SummarySource,
  rawId: string,
  aliases?: ReadonlyMap<string, string>,
): CategoryInfo {
  const id = aliases?.get(rawId) ?? rawId;
  const custom = Object.hasOwn(state.categories, id) ? state.categories[id] : undefined;
  if (custom !== undefined) {
    return {
      categoryId: id,
      name: custom.data.name,
      icon: custom.data.icon,
      color: customColor(id),
    };
  }
  const seed = categoryById(id);
  return { categoryId: seed.id, name: seed.label, icon: seed.icon, color: seed.color };
}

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
  const categoryTotals = new Map<string, number>();
  const categoryCounts = new Map<string, number>();
  const categoryInfo = new Map<string, CategoryInfo>();
  const shares = new Map<string, number>();
  const paid = new Map<string, number>();
  const months = new Map<string, number>();
  let total = 0;
  let count = 0;

  for (const expense of Object.values(state.expenses)) {
    if (expense.deleted) continue;
    const data = expense.data;
    if (!inRange(data.expense_date, range)) continue;
    if (isOpenReceipt(data.split)) continue;
    count += 1;
    total += data.base_amount;
    const info = resolveCategory(state, data.category_id, options.categoryAliases);
    categoryInfo.set(info.categoryId, info);
    add(categoryTotals, info.categoryId, data.base_amount);
    add(categoryCounts, info.categoryId, 1);
    for (const share of data.shares) add(shares, share.member_id, share.base_amount);
    for (const payer of data.payers) add(paid, payer.member_id, payer.base_amount);
    add(months, data.expense_date.slice(0, 7), data.base_amount);
  }

  const ids = [...categoryTotals.keys()].sort();
  const orderedIds = ids.sort(
    (a, b) => (categoryTotals.get(b) ?? 0) - (categoryTotals.get(a) ?? 0) || (a < b ? -1 : 1),
  );
  const orderedTotals = orderedIds.map((id) => categoryTotals.get(id) ?? 0);
  const shareOf = percents(orderedTotals, orderedIds);
  const byCategory: CategorySpend[] = orderedIds.map((id, i) => {
    const info = categoryInfo.get(id) ?? resolveCategory(state, OTHER_CATEGORY_ID);
    return {
      categoryId: id,
      name: info.name,
      icon: info.icon,
      color: info.color,
      total: orderedTotals[i] as number,
      percent: shareOf[i] as number,
      count: categoryCounts.get(id) ?? 0,
    };
  });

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
  };
}
