import type { CategoryRecord } from '@balance/core';
import { newId, type CategoryCreatedPayload } from '@balance/schema';
import { queueEvent, type Who } from '../../group/queue';
import { buildCategoryArchived, buildCategoryCreated, buildCategoryUpdated } from './events';

function author(who: Who, deviceId: string) {
  return { groupId: who.groupId, deviceId, authorMemberId: who.memberId };
}

/** Add a custom category: `category.created`. Returns the new category ID. Works offline. */
export async function createCategory(
  who: Who,
  payload: CategoryCreatedPayload,
  categoryId: string = newId(),
): Promise<string> {
  await queueEvent(who, (deviceId) =>
    buildCategoryCreated(author(who, deviceId), categoryId, payload),
  );
  return categoryId;
}

/** Rename a custom category or change its icon: `category.updated`. */
export async function updateCategory(
  who: Who,
  category: CategoryRecord,
  payload: CategoryCreatedPayload,
): Promise<void> {
  await queueEvent(who, (deviceId) =>
    buildCategoryUpdated(author(who, deviceId), category.id, category.version, payload),
  );
}

/** Archive a custom category: `category.archived`. Expenses that use it keep it. */
export async function archiveCategory(who: Who, category: CategoryRecord): Promise<void> {
  await queueEvent(who, (deviceId) =>
    buildCategoryArchived(author(who, deviceId), category.id, category.version),
  );
}
