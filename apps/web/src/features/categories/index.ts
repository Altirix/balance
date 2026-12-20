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
  MAX_CATEGORY_NAME_LENGTH,
  newId,
  normalizeLabel,
  SEED_CATEGORIES,
  seedSubcategories,
  type CategoryCreatedPayload,
  type CategorySeed,
} from '@balance/schema';
import { useRef } from 'react';
import type { CategoryGroup } from '../../components/category-groups';
import { useOwned } from '../../state/store';
import { nameProblem, type NameProblem } from '../../group/name-check';
import { queueEvents, type Who } from '../../group/queue';

export type { Who };

type State = Pick<ProjectionState, 'categories'>;

/** Icon stored for a new custom category until the member picks another one. */
export const DEFAULT_CUSTOM_ICON = '🏷️';

type CategoryEvent = 'created' | 'updated' | 'archived';

async function queueCategory(
  who: Who,
  id: string,
  version: number,
  type: CategoryEvent,
  payload = {},
): Promise<void> {
  await queueEvents(who, {
    entity_type: 'category',
    type: `category.${type}`,
    id,
    version,
    payload,
  });
}

/** Returns the new category's ID. */
export async function createCategory(
  who: Who,
  payload: CategoryCreatedPayload,
  categoryId: string = newId(),
): Promise<string> {
  await queueCategory(who, categoryId, 0, 'created', payload);
  return categoryId;
}

/** Rename a custom category, move it, or change its icon (the full new state). */
export const updateCategory = (
  who: Who,
  category: CategoryRecord,
  payload: CategoryCreatedPayload,
) => queueCategory(who, category.id, category.version, 'updated', payload);

/** Delete a custom category. Expenses that use it keep it. */
export const archiveCategory = (who: Who, category: CategoryRecord) =>
  queueCategory(who, category.id, category.version, 'archived');

/** One choice of a category picker. `id` is the stored `category_id`. */
export interface CategoryOption {
  readonly id: string;
  readonly label: string;
  readonly custom: boolean;
  /** An archived custom category that the edited record still uses. */
  readonly archived: boolean;
  /** The top-level category this one is filed under; null at the top level (D37). */
  readonly parentId: string | null;
}

function seedOption(c: CategorySeed): CategoryOption {
  const parentId = c.parent === undefined ? null : categoryById(c.parent).entityId;
  return { id: c.entityId, label: c.label, custom: false, archived: false, parentId };
}

function customOption(c: CategoryRecord, archived = false): CategoryOption {
  return {
    id: c.id,
    label: c.data.name,
    custom: true,
    archived,
    parentId: c.data.parent_id ?? null,
  };
}

function customCategories(state: State, archived: boolean): CategoryRecord[] {
  return Object.values(state.categories)
    .filter((c) => c.archived === archived)
    .sort((a, b) => a.data.name.localeCompare(b.data.name) || compareMemberIds(a.id, b.id));
}

/** Custom categories not archived, top-level and sub, by name: they count toward the limit. */
export const liveCategories = (state: State) => customCategories(state, false);

export const archivedCategories = (state: State) => customCategories(state, true);

/** An archived custom category, or a sub-category of one: both leave the pickers (D37). */
export function isHiddenCategory(state: State, id: string): boolean {
  const parentId = categoryParentId(state, id);
  return [id, parentId].some((c) => c !== null && state.categories[c]?.archived === true);
}

/** Live custom sub-categories of a category, by name; none under an archived parent (D37). */
export function liveSubcategories(state: State, parentId: string): CategoryRecord[] {
  if (state.categories[parentId]?.archived === true) return [];
  return liveCategories(state).filter((c) => c.data.parent_id === parentId);
}

/** The defaults, then the live top-level custom categories other than `ownId` (D37). */
export function parentChoices(state: State, ownId: string | null = null): CategoryOption[] {
  const custom = liveCategories(state).filter(
    (c) => c.id !== ownId && c.data.parent_id === undefined,
  );
  return [...DEFAULT_CATEGORIES.map(seedOption), ...custom.map((c) => customOption(c))];
}

/**
 * Top-level choices of a category picker (F15-A2, D37). When the top level of `chosenId` is
 * archived it stays as the last choice, so an edit of an old expense keeps its category.
 */
export function categoryOptions(state: State, chosenId: string | null = null): CategoryOption[] {
  const top = chosenId === null ? null : (categoryParentId(state, chosenId) ?? chosenId);
  const kept = top === null ? undefined : state.categories[top];
  return [...parentChoices(state), ...(kept?.archived === true ? [customOption(kept, true)] : [])];
}

/**
 * The default sub-categories of `parentId`, then its live custom ones (D37). A hidden `chosenId`
 * under it stays as the last choice, as archived.
 */
function subcategoryOptions(state: State, parentId: string, chosenId: string | null) {
  const out = [
    ...seedsOf(parentId).map(seedOption),
    ...liveSubcategories(state, parentId).map((c) => customOption(c)),
  ];
  const chosen = chosenId === null ? undefined : state.categories[chosenId];
  const hidden = chosen?.data.parent_id === parentId && !out.some((o) => o.id === chosen.id);
  return hidden ? [...out, customOption(chosen, true)] : out;
}

const seedsOf = (id: string) => (isSeedCategory(id) ? seedSubcategories(categoryById(id).id) : []);

/** Every choice of a picker: each top-level choice followed by its sub-categories. */
export function allCategoryOptions(state: State, chosenId: string | null = null): CategoryOption[] {
  return categoryOptions(state, chosenId).flatMap((top) => [
    top,
    ...subcategoryOptions(state, top.id, chosenId),
  ]);
}

/** Built-in and custom sub-categories of a top-level category. */
export function subcategoryCount(state: State, id: string): number {
  return seedsOf(id).length + liveSubcategories(state, id).length;
}

export function categoryName(state: State, id: string): string {
  return state.categories[id]?.data.name ?? categoryById(id).label;
}

/** The schema reasons, or a name a default or another live custom category has (any case). */
export function categoryNameProblem(
  raw: string,
  state: State,
  ownId: string | null,
): NameProblem | 'duplicate' | null {
  const problem = nameProblem(raw, MAX_CATEGORY_NAME_LENGTH);
  if (problem !== null) return problem;
  const wanted = normalizeLabel(raw).toLocaleLowerCase();
  const names = [
    ...SEED_CATEGORIES.map((c) => c.label),
    ...liveCategories(state)
      .filter((c) => c.id !== ownId)
      .map((c) => c.data.name),
  ];
  return names.some((name) => name.toLocaleLowerCase() === wanted) ? 'duplicate' : null;
}

export function categoryIconValue(raw: string): string {
  return raw.trim() === '' ? DEFAULT_CUSTOM_ICON : normalizeLabel(raw);
}

/**
 * Every category a picker offers, each sub-category under its parent. The category chosen when
 * the form opened stays offered when it is archived: the record that had it may keep it.
 */
export function useCategoryGroups(state: State, chosenId: string): CategoryGroup[] {
  const initial = useRef(chosenId).current;
  return useOwned(
    () =>
      categoryOptions(state, initial).map((top) => ({
        top,
        subs: subcategoryOptions(state, top.id, initial),
      })),
    state,
  );
}
