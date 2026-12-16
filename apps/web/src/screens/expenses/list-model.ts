import type { ExpenseRow } from '../../features/expenses/view';

/** The filters need more rows than this before they show. */
export const FILTER_MIN_ROWS = 30;
/** Rows drawn first, and added by each "Show more". */
export const PAGE_SIZE = 50;
/** Wait after the last key press before the search runs, in milliseconds. */
export const SEARCH_DELAY_MS = 150;

export interface ListFilters {
  query: string;
  /** Only expenses the member paid or shares in. */
  mine: boolean;
  /** Category ID, or '' for all. A top-level ID also matches its sub-categories. */
  category: string;
  /** Payer member ID, or '' for any. */
  payer: string;
}

export const NO_FILTERS: ListFilters = { query: '', mine: false, category: '', payer: '' };

export function filtersActive(f: ListFilters): boolean {
  return f.query.trim() !== '' || f.mine || f.category !== '' || f.payer !== '';
}

/**
 * Rows that pass every active filter. `matches` is the search (`features/expenses/search`): the
 * typed `query` is read there, so the filters and the search combine.
 */
export function filterRows(
  rows: readonly ExpenseRow[],
  f: ListFilters,
  memberId: string,
  matches: (row: ExpenseRow) => boolean = () => true,
): ExpenseRow[] {
  return rows.filter((r) => {
    if (f.mine && r.yourShare === null && !r.payerIds.includes(memberId)) return false;
    // A top-level category also finds its sub-categories (D37).
    if (f.category !== '' && r.categoryId !== f.category && r.categoryParentId !== f.category) {
      return false;
    }
    if (f.payer !== '' && !r.payerIds.includes(f.payer)) return false;
    return matches(r);
  });
}

/** Sum of the group-currency amounts of the rows: refunds count as negative. Integer minor units. */
export function rowsTotal(rows: readonly ExpenseRow[]): number {
  let total = 0;
  for (const r of rows) total += r.baseAmount;
  return total;
}

export interface MonthGroup {
  /** "2026-12". */
  key: string;
  rows: ExpenseRow[];
  /** Sum of the group-currency amounts of every row of the month in the source list. */
  total: number;
  /** Count of every row of the month in the source list. */
  count: number;
}

/**
 * Splits `shown` (already newest first) into month groups. Totals and counts cover every row of
 * that month in `all`, so a month cut by "Show more" still shows its full total. Integer sums.
 */
export function groupByMonth(
  shown: readonly ExpenseRow[],
  all: readonly ExpenseRow[],
): MonthGroup[] {
  const totals = new Map<string, { total: number; count: number }>();
  for (const r of all) {
    const key = r.date.slice(0, 7);
    const t = totals.get(key) ?? { total: 0, count: 0 };
    t.total += r.baseAmount;
    t.count += 1;
    totals.set(key, t);
  }
  const groups: MonthGroup[] = [];
  for (const r of shown) {
    const key = r.date.slice(0, 7);
    let g = groups[groups.length - 1];
    if (g?.key !== key) {
      const t = totals.get(key) ?? { total: 0, count: 0 };
      g = { key, rows: [], total: t.total, count: t.count };
      groups.push(g);
    }
    g.rows.push(r);
  }
  return groups;
}

/** "December 2026" for "2026-12". The month has no zone, so it is formatted as UTC. */
export function monthLabel(key: string): string {
  const [y, m] = key.split('-').map(Number);
  if (y === undefined || m === undefined) return key;
  return new Intl.DateTimeFormat('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, 1)));
}

/** What the list remembers while another screen is open, so Back finds it as it was. */
export interface ListMemory {
  groupId: string;
  y: number;
  limit: number;
  filters: ListFilters;
}

let memory: ListMemory | null = null;

export function rememberList(m: ListMemory | null): void {
  memory = m;
}

export function recalledList(groupId: string): ListMemory | null {
  return memory !== null && memory.groupId === groupId ? memory : null;
}

/** Router state that a screen sets on its link back to the list, so the list restores its place. */
export const RESTORE_LIST = { restoreList: true } as const;
