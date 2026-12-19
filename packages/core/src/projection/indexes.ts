import type { BudgetRecord, CategoryRecord, ProjectionState } from './state';

/**
 * Counts of the custom categories of a state that the category checks read for each event: the
 * sub-categories of each parent, archived ones too (I27), and the categories that are not
 * archived (the API's custom category limit). Built once from the state, then kept in step by
 * each stored category record, so a check costs O(1), not a scan of every category (Fable review
 * S5).
 */
export class CategoryIndex {
  private readonly children = new Map<string, number>();
  private live = 0;

  constructor(categories: ProjectionState['categories']) {
    for (const record of Object.values(categories)) this.move(undefined, record);
  }

  /** True when a custom category, archived or not, names `id` as its parent. */
  hasSubcategories(id: string): boolean {
    return (this.children.get(id) ?? 0) > 0;
  }

  /** Custom categories that are not archived. */
  liveCount(): number {
    return this.live;
  }

  /** Replaces `from` (undefined for a new category) by `to` (undefined to undo a create). */
  move(from: CategoryRecord | undefined, to: CategoryRecord | undefined): void {
    if (from !== undefined) this.count(from, -1);
    if (to !== undefined) this.count(to, 1);
  }

  private count(record: CategoryRecord, step: 1 | -1): void {
    if (!record.archived) this.live += step;
    const parent = record.data.parent_id;
    if (parent === undefined) return;
    const next = (this.children.get(parent) ?? 0) + step;
    if (next === 0) this.children.delete(parent);
    else this.children.set(parent, next);
  }
}

/**
 * The budget of each scope (the group, or one category), cleared ones too (I22). Built once from
 * the state, then kept in step by each stored budget record, so the scope check of a new budget
 * costs O(1), not a scan of every budget (Fable review S5). The scope of a budget never changes,
 * so only a new budget adds an entry. With two budgets of one scope (a state I22 forbids) the
 * first one in key order is kept, as a scan would find it.
 */
export class BudgetScopeIndex {
  private readonly byScope = new Map<string | null, string>();

  constructor(budgets: ProjectionState['budgets']) {
    for (const record of Object.values(budgets)) this.add(record);
  }

  /** ID of the budget of `scope`, or undefined. */
  budgetOf(scope: string | null): string | undefined {
    return this.byScope.get(scope);
  }

  /** Adds a new budget record. */
  add(record: BudgetRecord): void {
    if (!this.byScope.has(record.data.category_id)) {
      this.byScope.set(record.data.category_id, record.id);
    }
  }

  /** Undoes `add` of a new budget record. */
  remove(record: BudgetRecord): void {
    if (this.byScope.get(record.data.category_id) === record.id) {
      this.byScope.delete(record.data.category_id);
    }
  }
}
