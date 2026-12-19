import {
  categoryParentId,
  compareMemberIds,
  type CategoryRecord,
  type ProjectionState,
} from '@balance/core';
import {
  categoryById,
  ClientEvent,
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
import { buildEnvelope } from '../../group/events';
import { nameProblem, type NameProblem } from '../../group/name-check';
import { queueEvent, type Who } from '../../group/queue';

export type { Who };

type State = Pick<ProjectionState, 'categories'>;

/** Icon stored for a new custom category until the member picks another one. */
export const DEFAULT_CUSTOM_ICON = '🏷️';

/** Queue one event of the custom category `id`, offline like every other edit. */
async function queueCategory(
  who: Who,
  id: string,
  baseVersion: number,
  change: Pick<ClientEvent, 'type' | 'payload'>,
): Promise<void> {
  await queueEvent(who, (deviceId) => {
    const author = { groupId: who.groupId, deviceId, authorMemberId: who.memberId };
    return ClientEvent.parse({
      ...buildEnvelope(author, id, baseVersion),
      entity_type: 'category',
      ...change,
    });
  });
}

/** Add a custom category: `category.created`. Returns its ID. */
export async function createCategory(
  who: Who,
  payload: CategoryCreatedPayload,
  categoryId: string = newId(),
): Promise<string> {
  await queueCategory(who, categoryId, 0, { type: 'category.created', payload });
  return categoryId;
}

/** Rename a custom category, move it, or change its icon: `category.updated` (full new state). */
export function updateCategory(
  who: Who,
  category: CategoryRecord,
  payload: CategoryCreatedPayload,
): Promise<void> {
  return queueCategory(who, category.id, category.version, { type: 'category.updated', payload });
}

/** Delete (archive) a custom category: `category.archived`. Expenses that use it keep it. */
export function archiveCategory(who: Who, category: CategoryRecord): Promise<void> {
  return queueCategory(who, category.id, category.version, {
    type: 'category.archived',
    payload: {},
  });
}

/** One choice of a category picker. `id` is the stored `category_id`. */
export interface CategoryOption {
  readonly id: string;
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
  return { id: c.entityId, label: c.label, custom: false, archived: false, parentId };
}

function customOption(c: CategoryRecord, archived = false): CategoryOption {
  const parentId = c.data.parent_id ?? null;
  return { id: c.id, label: c.data.name, custom: true, archived, parentId };
}

/** The group's custom categories with `archived` as given, by name then ID. */
function customCategories(state: State, archived: boolean): CategoryRecord[] {
  return Object.values(state.categories)
    .filter((c) => c.archived === archived)
    .sort((a, b) => a.data.name.localeCompare(b.data.name) || compareMemberIds(a.id, b.id));
}

/** Custom categories not archived, top-level and sub: they count toward the limit. */
export const liveCategories = (state: State) => customCategories(state, false);

/** Archived custom categories, by name. */
export const archivedCategories = (state: State) => customCategories(state, true);

/**
 * True when the stored ID is an archived custom category or a sub-category of one: archiving a
 * parent hides its sub-categories from the pickers too (D37).
 */
export function isHiddenCategory(state: State, id: string): boolean {
  const parentId = categoryParentId(state, id);
  return [id, parentId].some((c) => c !== null && state.categories[c]?.archived === true);
}

/** Live custom sub-categories of a category, by name; none under an archived parent (D37). */
export function liveSubcategories(state: State, parentId: string): CategoryRecord[] {
  if (state.categories[parentId]?.archived === true) return [];
  return liveCategories(state).filter((c) => c.data.parent_id === parentId);
}

/** The top-level defaults, then the live top-level custom categories other than `ownId`. */
function topChoices(state: State, ownId: string | null = null): CategoryOption[] {
  const custom = liveCategories(state).filter(
    (c) => c.id !== ownId && c.data.parent_id === undefined,
  );
  return [...DEFAULT_CATEGORIES.map(seedOption), ...custom.map((c) => customOption(c))];
}

/** Top-level categories a new or edited custom category may be filed under (D37). */
export const parentChoices = (state: State, ownId: string | null) => topChoices(state, ownId);

/**
 * Top-level choices of a category picker (F15-A2, D37). An archived category leaves the picker,
 * but when the top level of `chosenId` is one, it stays as the last choice, so an edit of an old
 * expense keeps its category.
 */
export function categoryOptions(state: State, chosenId: string | null = null): CategoryOption[] {
  const top = chosenId === null ? null : (categoryParentId(state, chosenId) ?? chosenId);
  const kept = top === null ? undefined : state.categories[top];
  return [...topChoices(state), ...(kept?.archived === true ? [customOption(kept, true)] : [])];
}

/**
 * Sub-category choices under the top-level `parentId` (D37): its default sub-categories, then its
 * live custom ones. A hidden `chosenId` under this parent stays as the last choice, as archived.
 */
export function subcategoryOptions(
  state: State,
  parentId: string,
  chosenId: string | null = null,
): CategoryOption[] {
  const seeds = isSeedCategory(parentId) ? seedSubcategories(categoryById(parentId).id) : [];
  const out = [
    ...seeds.map(seedOption),
    ...liveSubcategories(state, parentId).map((c) => customOption(c)),
  ];
  const chosen = chosenId === null ? undefined : state.categories[chosenId];
  const hidden = chosen?.data.parent_id === parentId && !out.some((o) => o.id === chosen.id);
  return hidden ? [...out, customOption(chosen, true)] : out;
}

/** Every choice of a picker: each top-level choice followed by its sub-categories. */
export function allCategoryOptions(state: State, chosenId: string | null = null): CategoryOption[] {
  return categoryOptions(state, chosenId).flatMap((top) => [
    top,
    ...subcategoryOptions(state, top.id, chosenId),
  ]);
}

/** Number of sub-categories of a top-level category: built-in ones and the group's own. */
export function subcategoryCount(state: State, id: string): number {
  const seeds = isSeedCategory(id) ? seedSubcategories(categoryById(id).id).length : 0;
  return seeds + liveSubcategories(state, id).length;
}

/** The name of a stored category ID: a custom category's, else the built-in's. */
export function categoryName(state: State, id: string): string {
  return state.categories[id]?.data.name ?? categoryById(id).label;
}

/**
 * Why a category name is refused: the schema reasons, or a name that a default category or
 * another live custom category already has (case is ignored).
 */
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

/** The icon to store for a typed icon field. */
export function categoryIconValue(raw: string): string {
  return raw.trim() === '' ? DEFAULT_CUSTOM_ICON : normalizeLabel(raw);
}

/** Every category a picker offers, each sub-category under its parent. The category chosen when
 * the form opened stays offered when it is archived: the record that had it may keep it. */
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
