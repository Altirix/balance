import { z } from 'zod/mini';
import { MAX_PRESET_NAME_LENGTH } from '../limits';
import { PresetSplit, label } from '../primitives';
import { EmptyPayload, eventBody } from './common';

/** Full preset state. Percent or weight split only (04 Algorithms section 6.3). */
export const PresetStatePayload = z.strictObject({
  name: label(MAX_PRESET_NAME_LENGTH),
  split: PresetSplit,
});

/** Payload of `preset.created` and `preset.updated`. */
export const PresetCreatedPayload = PresetStatePayload;
export type PresetCreatedPayload = z.infer<typeof PresetCreatedPayload>;

const entity = z.literal('preset');

/** Event bodies for the preset entity. */
export const presetEventBodies = [
  eventBody('preset.created', entity, PresetCreatedPayload),
  eventBody('preset.updated', entity, PresetCreatedPayload),
  eventBody('preset.deleted', entity, EmptyPayload),
] as const;
