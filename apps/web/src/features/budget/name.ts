import type { BudgetLine } from '@balance/core';
import { t } from '../../i18n';

/** Name of a budget line: the group word, a category, or a sub-category with its parent (D37). */
export function budgetLineName(line: BudgetLine): string {
  if (line.categoryId === null) return t.common.wholeGroup;
  return line.parentName === '' ? line.name : t.categories.path(line.parentName, line.name);
}
