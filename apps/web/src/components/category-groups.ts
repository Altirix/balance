import type { CategoryOption } from '../features/categories';
import { t } from '../i18n';

/** A top-level category and the sub-categories shown under it. */
export interface CategoryGroup {
  top: CategoryOption;
  subs: readonly CategoryOption[];
}

export function labelOf(c: CategoryOption): string {
  return c.archived ? t.categories.archivedOption(c.label) : c.label;
}

/** "Utilities › Electricity" for a sub-category, the name for a top-level one, '' when not offered. */
export function pathLabel(groups: readonly CategoryGroup[], id: string): string {
  for (const g of groups) {
    if (g.top.id === id) return labelOf(g.top);
    const sub = g.subs.find((s) => s.id === id);
    if (sub !== undefined) return t.categories.path(labelOf(g.top), labelOf(sub));
  }
  return '';
}
