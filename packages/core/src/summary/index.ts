import {
  categoryById,
  CATEGORY_PALETTE,
  isSeedCategory,
  type CategoryColor,
} from '@balance/schema';
import { allocate, compareMemberIds } from '../money/allocate';
import { isOpenReceipt } from '../projection/invariants';
import type { ProjectionState } from '../projection/state';

/** Percentages are integers in hundredths of a percent, so 100.00% is 10000. */
export const PERCENT_TOTAL = 10_000;

type Categories = Pick<ProjectionState, 'categories'>;

/** A stored category ID as every screen shows it. A sub-category carries its parent (D37). */
export interface CategoryInfo {
  /** Seed id for a default category, entity ID for a custom one, "other" for an unknown ID. */
  readonly categoryId: string;
  readonly name: string;
  readonly icon: string;
  readonly color: CategoryColor;
  readonly custom: boolean;
  readonly parent: CategoryInfo | null;
}

const COLOR_TOKENS = Object.keys(CATEGORY_PALETTE) as CategoryColor[];

/** Colour of a custom category: FNV-1a (32 bit) of its id mod 16, so every device agrees. */
export function customColor(id: string): CategoryColor {
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i += 1) {
    hash = Math.imul(hash ^ id.charCodeAt(i), 0x01000193) >>> 0;
  }
  return COLOR_TOKENS[hash % COLOR_TOKENS.length] as CategoryColor;
}

function customOf(state: Categories, id: string) {
  return Object.hasOwn(state.categories, id) ? state.categories[id] : undefined;
}

/** Stored ID of the parent of a category, or null for a top-level or unknown one (D37). */
export function categoryParentId(state: Categories, id: string): string | null {
  if (isSeedCategory(id)) {
    const parent = categoryById(id).parent;
    return parent === undefined ? null : categoryById(parent).entityId;
  }
  return customOf(state, id)?.data.parent_id ?? null;
}

function resolveOwn(state: Categories, id: string): CategoryInfo {
  const custom = isSeedCategory(id) ? undefined : customOf(state, id);
  if (custom !== undefined) {
    const { name, icon } = custom.data;
    return { categoryId: id, name, icon, color: customColor(id), custom: true, parent: null };
  }
  const seed = categoryById(id);
  const { icon, color } = seed;
  return { categoryId: seed.id, name: seed.label, icon, color, custom: false, parent: null };
}

/**
 * The one rule for every reader: a default category's seed id or entity ID always means the
 * default (the fold refuses a custom category with such an ID, I25), then a custom category of
 * the group, archived or not, else "other".
 */
export function resolveCategory(state: Categories, id: string): CategoryInfo {
  const own = resolveOwn(state, id);
  const parentId = categoryParentId(state, id);
  return parentId === null ? own : { ...own, parent: resolveOwn(state, parentId) };
}

/** Inclusive `YYYY-MM-DD` dates in the group time zone (D28); null is open on that side. */
export interface SummaryRange {
  readonly from: string | null;
  readonly to: string | null;
}

export interface SummaryOptions {
  /** Default true: `byMonth` has every month from the first to the last, 0 when empty. */
  readonly fillEmptyMonths?: boolean;
}

/** Spending of one category. Amounts are base minor units; refunds make them smaller. */
export interface SubcategorySpend {
  readonly categoryId: string;
  readonly name: string;
  readonly icon: string;
  readonly color: CategoryColor;
  readonly total: number;
  /**
   * Hundredths of a percent among the entries of one list. Only positive totals get a share; the
   * shares sum to exactly 10000 when any entry is positive.
   */
  readonly percent: number;
  readonly count: number;
  /** The entry for expenses filed under the parent itself. It always comes last. */
  readonly remainder: boolean;
}

/** A top-level category, its sub-categories counted in. `subcategories` is empty when none has spending. */
export interface CategorySpend extends Omit<SubcategorySpend, 'remainder'> {
  readonly subcategories: readonly SubcategorySpend[];
}

export interface MemberSpend {
  readonly memberId: string;
  readonly name: string;
  readonly share: number;
  readonly paid: number;
}

export interface MonthSpend {
  readonly month: string;
  readonly total: number;
}

export interface DaySpend {
  readonly date: string;
  readonly total: number;
  readonly count: number;
}

export interface Summary {
  readonly currency: string;
  readonly total: number;
  readonly count: number;
  /** Largest total first, ties in id order. */
  readonly byCategory: readonly CategorySpend[];
  /** Member ID order (G5). */
  readonly byMember: readonly MemberSpend[];
  readonly byMonth: readonly MonthSpend[];
  /** Days with at least one counted expense, oldest first. */
  readonly byDay: readonly DaySpend[];
}

export type SummarySource = Pick<ProjectionState, 'group' | 'members' | 'expenses' | 'categories'>;

/** Totals and counts of one list of categories, by key. */
class Bucket {
  readonly entries = new Map<string, { info: CategoryInfo; total: number; count: number }>();

  add(info: CategoryInfo, total: number, count = 1): void {
    const entry = this.entries.get(info.categoryId);
    if (entry === undefined) this.entries.set(info.categoryId, { info, total, count });
    else Object.assign(entry, { total: entry.total + total, count: entry.count + count });
  }

  /** Largest total first, ties in id order, with largest-remainder percent shares (D10). */
  ranked(): Omit<SubcategorySpend, 'remainder'>[] {
    const list = [...this.entries.entries()]
      .sort(([x, a], [y, b]) => b.total - a.total || (x < y ? -1 : 1))
      .map(([, entry]) => entry);
    const weights = list.map((e) => Math.max(0, e.total));
    const ids = list.map((e) => e.info.categoryId);
    const percents = weights.some((w) => w > 0) ? allocate(PERCENT_TOTAL, ids, weights) : [];
    return list.map(({ info, total, count }, i) => ({
      categoryId: info.categoryId,
      name: info.name,
      icon: info.icon,
      color: info.color,
      total,
      percent: percents[i] ?? 0,
      count,
    }));
  }
}

function add(map: Map<string, number>, key: string, delta: number): void {
  map.set(key, (map.get(key) ?? 0) + delta);
}

function nextMonth(month: string): string {
  const [year, m] = month.split('-').map(Number) as [number, number];
  const next = m === 12 ? [year + 1, 1] : [year, m + 1];
  return `${String(next[0]).padStart(4, '0')}-${String(next[1]).padStart(2, '0')}`;
}

function monthList(totals: Map<string, number>, range: SummaryRange, fill: boolean): MonthSpend[] {
  const keys = [...totals.keys()].sort();
  const first = range.from?.slice(0, 7) ?? keys[0];
  const last = range.to?.slice(0, 7) ?? keys.at(-1);
  const months: string[] = [];
  if (!fill || first === undefined || last === undefined) months.push(...keys);
  else for (let month = first; month <= last; month = nextMonth(month)) months.push(month);
  return months.map((month) => ({ month, total: totals.get(month) ?? 0 }));
}

/**
 * Spending of non-deleted expenses dated in `range` (F15, D23). Open receipts (I21) do not count
 * yet; refunds are negative expenses; settlements are not spending. Amounts are base minor units.
 */
export function summarize(
  state: SummarySource,
  range: SummaryRange = { from: null, to: null },
  options: SummaryOptions = {},
): Summary {
  const tops = new Bucket();
  const direct = new Bucket();
  const subsOf = new Map<string, Bucket>();
  const shares = new Map<string, number>();
  const paid = new Map<string, number>();
  const months = new Map<string, number>();
  const days = new Map<string, DaySpend>();
  let total = 0;
  let count = 0;

  for (const { deleted, data } of Object.values(state.expenses)) {
    const date = data.expense_date;
    if (deleted || isOpenReceipt(data.split)) continue;
    if ((range.from !== null && date < range.from) || (range.to !== null && date > range.to)) {
      continue;
    }
    const amount = data.base_amount;
    count += 1;
    total += amount;
    const info = resolveCategory(state, data.category_id);
    tops.add(info.parent ?? info, amount);
    if (info.parent === null) direct.add(info, amount);
    else {
      const subs = subsOf.get(info.parent.categoryId) ?? new Bucket();
      subsOf.set(info.parent.categoryId, subs);
      subs.add(info, amount);
    }
    for (const share of data.shares) add(shares, share.member_id, share.base_amount);
    for (const payer of data.payers) add(paid, payer.member_id, payer.base_amount);
    add(months, date.slice(0, 7), amount);
    const day = days.get(date);
    days.set(date, { date, total: (day?.total ?? 0) + amount, count: (day?.count ?? 0) + 1 });
  }

  const byCategory = tops.ranked().map((top): CategorySpend => {
    const subs = subsOf.get(top.categoryId);
    const own = direct.entries.get(top.categoryId);
    if (subs === undefined) return { ...top, subcategories: [] };
    // Expenses filed under the category itself share the breakdown but come last.
    if (own !== undefined) subs.add(own.info, own.total, own.count);
    const entries = subs.ranked();
    const rest = entries.filter((e) => e.categoryId !== top.categoryId);
    const self = entries.find((e) => e.categoryId === top.categoryId);
    const subcategories = rest.map((e) => ({ ...e, remainder: false }));
    if (self !== undefined) subcategories.push({ ...self, remainder: true });
    return { ...top, subcategories };
  });

  const memberIds = new Set([...Object.keys(state.members), ...shares.keys(), ...paid.keys()]);
  const byMember = [...memberIds]
    .sort(compareMemberIds)
    .map((memberId) => ({
      memberId,
      name: state.members[memberId]?.data.name ?? '',
      share: shares.get(memberId) ?? 0,
      paid: paid.get(memberId) ?? 0,
    }))
    .filter((m) => !state.members[m.memberId]?.archived || m.share !== 0 || m.paid !== 0);

  return {
    currency: state.group?.data.base_currency ?? '',
    total,
    count,
    byCategory,
    byMember,
    byMonth: monthList(months, range, options.fillEmptyMonths ?? true),
    byDay: [...days.values()].sort((a, b) => (a.date < b.date ? -1 : 1)),
  };
}
