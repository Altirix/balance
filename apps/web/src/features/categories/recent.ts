import type { CategoryHistory } from '@balance/core';

/**
 * The categories of the group's latest expenses, newest first, each once, at most `count`. It
 * reads the suggestion's history index, so it leaves out the same expenses: deleted ones, ones
 * under Other, and ones whose category a picker would not offer now.
 */
export function recentCategories(history: CategoryHistory, count: number): string[] {
  const uses = [...history.values()].flat();
  uses.sort((a, b) =>
    a.date !== b.date ? (a.date < b.date ? 1 : -1) : a.expenseId < b.expenseId ? 1 : -1,
  );
  const out: string[] = [];
  for (const use of uses) {
    if (out.length === count) break;
    if (!out.includes(use.categoryId)) out.push(use.categoryId);
  }
  return out;
}
