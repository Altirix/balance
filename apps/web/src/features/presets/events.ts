import { ClientEvent, type PresetCreatedPayload } from '@balance/schema';
import { buildEnvelope, type EventAuthor } from '../../group/envelope';

/** `preset.created`: a new saved split with a new entity ID. Base version is 0. */
export function buildPresetCreated(
  author: EventAuthor,
  presetId: string,
  payload: PresetCreatedPayload,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, presetId, 0),
    type: 'preset.created',
    entity_type: 'preset',
    payload,
  });
}

/** `preset.updated`: full new state. `baseVersion` is the version the edit started from. */
export function buildPresetUpdated(
  author: EventAuthor,
  presetId: string,
  baseVersion: number,
  payload: PresetCreatedPayload,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, presetId, baseVersion),
    type: 'preset.updated',
    entity_type: 'preset',
    payload,
  });
}

/** `preset.deleted`: the tombstone. Rollback can restore it. */
export function buildPresetDeleted(
  author: EventAuthor,
  presetId: string,
  baseVersion: number,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, presetId, baseVersion),
    type: 'preset.deleted',
    entity_type: 'preset',
    payload: {},
  });
}
