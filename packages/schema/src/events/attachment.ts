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

/**
 * Picture size of a stored photo (D19). An ordinary photo is scaled to at most
 * `MAX_ATTACHMENT_SIDE` on its longest side. A receipt picture joined from a scan may be taller:
 * its shorter side is at most `MAX_ATTACHMENT_SIDE`, its longer side at most
 * `MAX_ATTACHMENT_LONG_SIDE`, and it has at most `MAX_ATTACHMENT_PIXELS` pixels, so a long
 * receipt fits one picture that phones can still draw.
 */
export const MAX_ATTACHMENT_SIDE = 1600;
/** Longest side of a stored picture: a long receipt (aspect up to 20 at 600 px wide). */
export const MAX_ATTACHMENT_LONG_SIDE = 12_000;
/** Most pixels of a stored picture, well under the 16.7 MP canvas limit of iOS Safari. */
export const MAX_ATTACHMENT_PIXELS = MAX_ATTACHMENT_SIDE * 6_400;

/** True when a picture size is inside the stored picture limits above. */
export function attachmentSizeFits(width: number, height: number): boolean {
  return (
    Number.isInteger(width) &&
    Number.isInteger(height) &&
    Math.min(width, height) >= 1 &&
    Math.min(width, height) <= MAX_ATTACHMENT_SIDE &&
    Math.max(width, height) <= MAX_ATTACHMENT_LONG_SIDE &&
    width * height <= MAX_ATTACHMENT_PIXELS
  );
}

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
 * Payload of `attachment.added`. `width` and `height` are the picture size of a photo, inside the
 * stored picture limits, and the first page size of a PDF in points, capped at 1600 (display
 * only: a tile keeps its shape).
 */
export const AttachmentAddedPayload = z
  .strictObject({
    owner_type: AttachmentOwnerType,
    owner_id: UuidV7,
    mime: AttachmentMime,
    bytes: z.int().check(z.gte(1), z.lte(MAX_PDF_ATTACHMENT_BYTES)),
    width: z.int().check(z.gte(1), z.lte(MAX_ATTACHMENT_LONG_SIDE)),
    height: z.int().check(z.gte(1), z.lte(MAX_ATTACHMENT_LONG_SIDE)),
    sha256: Sha256Hex,
  })
  .check(
    z.refine((p) => attachmentSizeFits(p.width, p.height), {
      message: 'The picture is over the stored picture limits',
      path: ['height'],
    }),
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
