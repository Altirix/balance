import {
  categoryParentId,
  compareMemberIds,
  type CategoryRecord,
  type ProjectionState,
} from '@balance/core';
import {
  categoryById,
  DEFAULT_CATEGORIES,
  isSeedCategory,
  MAX_CATEGORY_ICON_LENGTH,
  MAX_CATEGORY_NAME_LENGTH,
  normalizeLabel,
  SEED_CATEGORIES,
  seedSubcategories,
  type CategorySeed,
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
  /** Stored ID of the top-level category this one is filed under; null at the top level (D37). */
  readonly parentId: string | null;
}

function seedOption(c: CategorySeed): CategoryOption {
  const parentId = c.parent === undefined ? null : categoryById(c.parent).entityId;
  return { id: c.entityId, icon: c.icon, label: c.label, custom: false, archived: false, parentId };
}

function customOption(c: CategoryRecord, archived: boolean): CategoryOption {
  return {
    id: c.id,
    icon: c.data.icon,
    label: c.data.name,
    custom: true,
    archived,
    parentId: c.data.parent_id ?? null,
  };
}

const byName = (a: CategoryRecord, b: CategoryRecord) =>
  a.data.name.localeCompare(b.data.name) || compareMemberIds(a.id, b.id);

/**
 * Custom categories that are not archived, top-level and sub-categories, by name (then ID, so the
 * order is stable). They count toward `MAX_CUSTOM_CATEGORIES`.
 */
export function liveCategories(state: Pick<ProjectionState, 'categories'>): CategoryRecord[] {
  return Object.values(state.categories)
    .filter((c) => !c.archived)
    .sort(byName);
}

/** Archived custom categories, by name. */
export function archivedCategories(state: Pick<ProjectionState, 'categories'>): CategoryRecord[] {
  return Object.values(state.categories)
    .filter((c) => c.archived)
    .sort(byName);
}

/**
 * True when the stored category ID is an archived custom category, or a sub-category of one. The
 * pickers hide it (D37): archiving a parent hides its sub-categories too.
 */
export function isHiddenCategory(state: Pick<ProjectionState, 'categories'>, id: string): boolean {
  const own = state.categories[id];
  if (own?.archived === true) return true;
  const parentId = categoryParentId(state, id);
  return parentId !== null && state.categories[parentId]?.archived === true;
}

/**
 * Live custom sub-categories of a category, by name. Empty for an archived parent: archiving a
 * parent takes its sub-categories out of the pickers, though they keep their own state (D37).
 */
export function liveSubcategories(
  state: Pick<ProjectionState, 'categories'>,
  parentId: string,
): CategoryRecord[] {
  if (state.categories[parentId]?.archived === true) return [];
  return liveCategories(state).filter((c) => c.data.parent_id === parentId);
}

/**
 * Top-level categories that a new or edited custom category may be filed under (D37): the
 * top-level defaults, then the live top-level custom categories other than `ownId`.
 */
export function parentChoices(
  state: Pick<ProjectionState, 'categories'>,
  ownId: string | null,
): CategoryOption[] {
  return [
    ...DEFAULT_CATEGORIES.map(seedOption),
    ...liveCategories(state)
      .filter((c) => c.id !== ownId && c.data.parent_id === undefined)
      .map((c) => customOption(c, false)),
  ];
}

/**
 * Top-level choices of a category picker (F15-A2, D37): the top-level defaults, then the live
 * top-level custom categories. An archived category leaves the picker, but when the top level of
 * `chosenId` (the category itself, or its parent) is one, it stays as the last choice, so an edit
 * of an old expense keeps its category.
 */
export function categoryOptions(
  state: Pick<ProjectionState, 'categories'>,
  chosenId?: string | null,
): CategoryOption[] {
  const out = DEFAULT_CATEGORIES.map(seedOption);
  for (const c of liveCategories(state)) {
    if (c.data.parent_id === undefined) out.push(customOption(c, false));
  }
  const top =
    chosenId === null || chosenId === undefined
      ? undefined
      : state.categories[categoryParentId(state, chosenId) ?? chosenId];
  if (top !== undefined && top.archived) out.push(customOption(top, true));
  return out;
}

/**
 * Sub-category choices under the top-level category `parentId` (D37): its default sub-categories,
 * then its live custom ones. None for an archived parent. When `chosenId` is a sub-category of
 * this parent that the picker would hide, it stays as the last choice, marked as archived.
 */
export function subcategoryOptions(
  state: Pick<ProjectionState, 'categories'>,
  parentId: string,
  chosenId?: string | null,
): CategoryOption[] {
  const seeds = isSeedCategory(parentId) ? seedSubcategories(categoryById(parentId).id) : [];
  const out = [
    ...seeds.map(seedOption),
    ...liveSubcategories(state, parentId).map((c) => customOption(c, false)),
  ];
  const chosen =
    chosenId === null || chosenId === undefined ? undefined : state.categories[chosenId];
  if (
    chosen !== undefined &&
    chosen.data.parent_id === parentId &&
    !out.some((o) => o.id === chosen.id)
  ) {
    out.push(customOption(chosen, true));
  }
  return out;
}

/** Every choice of a picker: each top-level choice followed by its sub-categories. */
export function allCategoryOptions(
  state: Pick<ProjectionState, 'categories'>,
  chosenId?: string | null,
): CategoryOption[] {
  return categoryOptions(state, chosenId).flatMap((top) => [
    top,
    ...subcategoryOptions(state, top.id, chosenId),
  ]);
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
    SEED_CATEGORIES.some((c) => c.label.toLocaleLowerCase() === wanted) ||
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
