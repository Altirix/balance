import { ClientEvent, type CategoryCreatedPayload } from '@balance/schema';
import { buildEnvelope, type EventAuthor } from '../../group/envelope';

/** `category.created`: a new custom category with a new entity ID. Base version is 0. */
export function buildCategoryCreated(
  author: EventAuthor,
  categoryId: string,
  payload: CategoryCreatedPayload,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, categoryId, 0),
    type: 'category.created',
    entity_type: 'category',
    payload,
  });
}

/** `category.updated`: full new state. `baseVersion` is the version the edit started from. */
export function buildCategoryUpdated(
  author: EventAuthor,
  categoryId: string,
  baseVersion: number,
  payload: CategoryCreatedPayload,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, categoryId, baseVersion),
    type: 'category.updated',
    entity_type: 'category',
    payload,
  });
}

/** `category.archived`: the category leaves the pickers. Old expenses keep it. */
export function buildCategoryArchived(
  author: EventAuthor,
  categoryId: string,
  baseVersion: number,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, categoryId, baseVersion),
    type: 'category.archived',
    entity_type: 'category',
    payload: {},
  });
}
