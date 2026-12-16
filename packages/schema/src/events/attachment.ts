import { z } from 'zod/mini';
import { UuidV7 } from '../ids';
import { Sha256Hex } from '../primitives';
import { EmptyPayload, eventBody } from './common';

/** Largest attachment file in bytes (02 Architecture section 9). */
export const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024;

/** Entity that owns an attachment. */
export const AttachmentOwnerType = z.enum(['expense', 'settlement']);

/** Accepted attachment MIME types (D19, 02 Architecture section 9). */
export const AttachmentMime = z.enum(['image/webp', 'image/jpeg']);

/** Payload of `attachment.added`. */
export const AttachmentAddedPayload = z.strictObject({
  owner_type: AttachmentOwnerType,
  owner_id: UuidV7,
  mime: AttachmentMime,
  bytes: z.int().check(z.gte(1), z.lte(MAX_ATTACHMENT_BYTES)),
  width: z.int().check(z.gte(1), z.lte(1600)),
  height: z.int().check(z.gte(1), z.lte(1600)),
  sha256: Sha256Hex,
});
export type AttachmentAddedPayload = z.infer<typeof AttachmentAddedPayload>;

const entity = z.literal('attachment');

/** Event bodies for the attachment entity. */
export const attachmentEventBodies = [
  eventBody('attachment.added', entity, AttachmentAddedPayload),
  eventBody('attachment.removed', entity, EmptyPayload),
] as const;
