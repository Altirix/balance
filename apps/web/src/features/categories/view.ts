import { compareMemberIds, type CategoryRecord, type ProjectionState } from '@balance/core';
import {
  DEFAULT_CATEGORIES,
  MAX_CATEGORY_ICON_LENGTH,
  MAX_CATEGORY_NAME_LENGTH,
  normalizeLabel,
} from '@balance/schema';
import { nameProblem, type NameProblem } from '../../group/name-check';

/** Icon of a new custom category until the member picks another one. */
export const DEFAULT_CUSTOM_ICON = '🏷️';

/** One choice of a category picker. `id` is the stored `category_id`. */
export interface CategoryOption {
  readonly id: string;
  readonly icon: string;
  readonly label: string;
  /** True for a custom category of the group. */
  readonly custom: boolean;
  /** True for an archived custom category that the edited record still uses. */
  readonly archived: boolean;
}

/** Custom categories that are not archived, by name (then ID, so the order is stable). */
export function liveCategories(state: Pick<ProjectionState, 'categories'>): CategoryRecord[] {
  return Object.values(state.categories)
    .filter((c) => !c.archived)
    .sort((a, b) => a.data.name.localeCompare(b.data.name) || compareMemberIds(a.id, b.id));
}

/** Archived custom categories, by name. */
export function archivedCategories(state: Pick<ProjectionState, 'categories'>): CategoryRecord[] {
  return Object.values(state.categories)
    .filter((c) => c.archived)
    .sort((a, b) => a.data.name.localeCompare(b.data.name) || compareMemberIds(a.id, b.id));
}

/**
 * Choices of a category picker (F15-A2): the default list, then the live custom categories. An
 * archived category leaves the picker, but when `chosenId` is one, it stays as the last choice,
 * so an edit of an old expense keeps its category.
 */
export function categoryOptions(
  state: Pick<ProjectionState, 'categories'>,
  chosenId?: string | null,
): CategoryOption[] {
  const out: CategoryOption[] = DEFAULT_CATEGORIES.map((c) => ({
    id: c.entityId,
    icon: c.icon,
    label: c.label,
    custom: false,
    archived: false,
  }));
  for (const c of liveCategories(state)) {
    out.push({ id: c.id, icon: c.data.icon, label: c.data.name, custom: true, archived: false });
  }
  const chosen =
    chosenId === null || chosenId === undefined ? undefined : state.categories[chosenId];
  if (chosen !== undefined && chosen.archived) {
    out.push({
      id: chosen.id,
      icon: chosen.data.icon,
      label: chosen.data.name,
      custom: true,
      archived: true,
    });
  }
  return out;
}

/**
 * Why a category name is refused: the schema reasons, or a name that a default category or
 * another live custom category already has (case is ignored).
 */
export function categoryNameProblem(
  raw: string,
  state: Pick<ProjectionState, 'categories'>,
  ownId: string | null,
): NameProblem | 'duplicate' | null {
  const problem = nameProblem(raw, MAX_CATEGORY_NAME_LENGTH);
  if (problem !== null) return problem;
  const wanted = normalizeLabel(raw).toLocaleLowerCase();
  const clash =
    DEFAULT_CATEGORIES.some((c) => c.label.toLocaleLowerCase() === wanted) ||
    liveCategories(state).some((c) => c.id !== ownId && c.data.name.toLocaleLowerCase() === wanted);
  return clash ? 'duplicate' : null;
}

/** Why an icon is refused, or null. An empty field uses `DEFAULT_CUSTOM_ICON`. */
export function categoryIconProblem(raw: string): NameProblem | null {
  if (raw.trim() === '') return null;
  return nameProblem(raw, MAX_CATEGORY_ICON_LENGTH);
}

/** The icon to store for a typed icon field. */
export function categoryIconValue(raw: string): string {
  return raw.trim() === '' ? DEFAULT_CUSTOM_ICON : normalizeLabel(raw);
}

/**
 * Quick picks of the category picker: the categories this member paid for most recently in the
 * group (newest expense date first, each category once), then the first default categories to
 * fill up to `limit`. Only categories in `options` count, so an archived one never shows.
 */
export function quickCategoryIds(
  state: Pick<ProjectionState, 'expenses'>,
  memberId: string,
  options: readonly CategoryOption[],
  limit: number,
): string[] {
  const allowed = new Set(options.filter((o) => !o.archived).map((o) => o.id));
  const mine = Object.values(state.expenses)
    .filter((e) => !e.deleted && e.data.payers.some((p) => p.member_id === memberId))
    .sort(
      (a, b) =>
        b.data.expense_date.localeCompare(a.data.expense_date) ||
        (b.lastSeq ?? Number.MAX_SAFE_INTEGER) - (a.lastSeq ?? Number.MAX_SAFE_INTEGER),
    );
  const out: string[] = [];
  for (const e of mine) {
    const id = e.data.category_id;
    if (allowed.has(id) && !out.includes(id)) out.push(id);
    if (out.length >= limit) return out;
  }
  for (const o of options) {
    if (o.archived || out.includes(o.id)) continue;
    out.push(o.id);
    if (out.length >= limit) break;
  }
  return out;
}
