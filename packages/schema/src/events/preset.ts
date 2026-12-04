import { z } from 'zod';
import { MAX_PRESET_NAME_LENGTH } from '../limits';
import { PresetSplit, label } from '../primitives';
import { EmptyPayload, eventBody } from './common';

/** Full preset state. Percent or weight split only (04 Algorithms section 6.3). */
export const PresetStatePayload = z.strictObject({
  name: label(MAX_PRESET_NAME_LENGTH),
  split: PresetSplit,
});

/** Payload of `preset.created`. */
export const PresetCreatedPayload = PresetStatePayload;
/** `preset.created` payload type. */
export type PresetCreatedPayload = z.infer<typeof PresetCreatedPayload>;

/** Payload of `preset.updated`: same fields as `preset.created`. */
export const PresetUpdatedPayload = PresetStatePayload;
/** `preset.updated` payload type. */
export type PresetUpdatedPayload = z.infer<typeof PresetUpdatedPayload>;

const entity = z.literal('preset');

/** Event bodies for the preset entity. */
export const presetEventBodies = [
  eventBody('preset.created', entity, PresetCreatedPayload),
  eventBody('preset.updated', entity, PresetUpdatedPayload),
  eventBody('preset.deleted', entity, EmptyPayload),
] as const;
