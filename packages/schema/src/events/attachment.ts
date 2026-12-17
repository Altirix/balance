import { z } from 'zod/mini';
import { UuidV7 } from '../ids';
import { Sha256Hex } from '../primitives';
import { EmptyPayload, eventBody } from './common';

/** Largest photo file in bytes (02 Architecture section 9). */
export const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024;

/**
 * Largest PDF file in bytes: a bill PDF of a recurring run (D19). Bills that suppliers send run to
 * about 3.5 MB, and a PDF is not re-encoded on the device the way a photo is.
 */
export const MAX_PDF_ATTACHMENT_BYTES = 5 * 1024 * 1024;

/** The PDF attachment type. A PDF is kept as it came, with no picture size of its own. */
export const PDF_MIME = 'application/pdf';

/** Entity that owns an attachment. */
export const AttachmentOwnerType = z.enum(['expense', 'settlement']);

/** Accepted attachment MIME types (D19, 02 Architecture section 9). */
export const AttachmentMime = z.enum(['image/webp', 'image/jpeg', PDF_MIME]);
export type AttachmentMime = z.infer<typeof AttachmentMime>;

/** Largest file of an attachment type. */
export function maxAttachmentBytes(mime: AttachmentMime): number {
  return mime === PDF_MIME ? MAX_PDF_ATTACHMENT_BYTES : MAX_ATTACHMENT_BYTES;
}

/**
 * Payload of `attachment.added`. `width` and `height` are the picture size of a photo, and the
 * first page size of a PDF in points, capped at 1600 (display only: a tile keeps its shape).
 */
export const AttachmentAddedPayload = z
  .strictObject({
    owner_type: AttachmentOwnerType,
    owner_id: UuidV7,
    mime: AttachmentMime,
    bytes: z.int().check(z.gte(1), z.lte(MAX_PDF_ATTACHMENT_BYTES)),
    width: z.int().check(z.gte(1), z.lte(1600)),
    height: z.int().check(z.gte(1), z.lte(1600)),
    sha256: Sha256Hex,
  })
  .check(
    z.refine((p) => p.bytes <= maxAttachmentBytes(p.mime), {
      message: 'The file is over the limit of its type',
      path: ['bytes'],
    }),
  );
export type AttachmentAddedPayload = z.infer<typeof AttachmentAddedPayload>;

const entity = z.literal('attachment');

/** Event bodies for the attachment entity. */
export const attachmentEventBodies = [
  eventBody('attachment.added', entity, AttachmentAddedPayload),
  eventBody('attachment.removed', entity, EmptyPayload),
] as const;
