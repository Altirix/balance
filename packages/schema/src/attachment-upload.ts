import { z } from 'zod/mini';
import { AttachmentMime, MAX_ATTACHMENT_LONG_SIDE, attachmentSizeFits } from './events/attachment';
import { UuidV7 } from './ids';
import { Sha256Hex } from './primitives';

/**
 * Wire contract of the attachment upload API (D19, 02 Architecture section 5.6). The web client and
 * the API share these names. The upload is a raw body: `PUT /v1/groups/{id}/attachments/{attId}`.
 */

/** Request header that carries the lower-case hex SHA-256 the client computed of the body. */
export const ATTACHMENT_SHA256_HEADER = 'X-Attachment-Sha256';

/** Error code (415): the `Content-Type` is not `image/webp`, `image/jpeg` or `application/pdf`. */
export const UNSUPPORTED_MEDIA_TYPE_CODE = 'unsupported_media_type';
/** Error code (413): the body is over the limit of its type (`maxAttachmentBytes`). */
export const ATTACHMENT_TOO_LARGE_CODE = 'attachment_too_large';
/** Error code (422): the bytes are not a well formed file of the declared type. */
export const ATTACHMENT_INVALID_CODE = 'attachment_invalid';
/** Error code (422): the SHA-256 of the body is not the declared one. Upload again. */
export const ATTACHMENT_HASH_MISMATCH_CODE = 'attachment_hash_mismatch';
/** Error code (422): the file has EXIF, XMP, ICC, a comment, or other non-picture data. */
export const ATTACHMENT_METADATA_CODE = 'attachment_has_metadata';
/** Error code (422): the picture size is zero or over the limits of `attachmentSizeFits`. */
export const ATTACHMENT_DIMENSIONS_CODE = 'attachment_dimensions';
/**
 * Error code (422): a PDF holds active content: a script, an action that runs on open, a launch
 * or form action, an embedded file, rich media or an XFA form (`readPdfFile`).
 */
export const ATTACHMENT_ACTIVE_CONTENT_CODE = 'attachment_active_content';
/** Error code (409): the attachment ID holds a file with another hash. IDs are never reused. */
export const ATTACHMENT_CONFLICT_CODE = 'attachment_conflict';
/** Error code (503): the object store did not take or give the file. Try again later. */
export const STORAGE_UNAVAILABLE_CODE = 'storage_unavailable';
/**
 * Error code (408): the body did not arrive within `upload.bodyDeadlineSeconds` (security review
 * M3 review, S1). Nothing was stored. Try again.
 */
export const ATTACHMENT_TIMEOUT_CODE = 'attachment_timeout';
/**
 * Push error code (S5) of an `attachment.added` event whose file the server does not hold: no
 * ledger row of the group has the attachment ID with the same SHA-256 (never uploaded, or the
 * orphan clean up deleted it). The push is refused like any invalid event (422
 * `events_rejected`, result `invalid`). The client puts the photo back in its upload queue.
 */
export const ATTACHMENT_MISSING_CODE = 'ATTACHMENT_MISSING';

/** Body of a successful upload: 201 for a new file, 200 for a repeat of the same file. */
export const AttachmentUploadResponse = z
  .strictObject({
    attachment_id: UuidV7,
    mime: AttachmentMime,
    bytes: z.int().check(z.gte(1)),
    /** The picture size of a photo. Null for a PDF: the server does not draw it. */
    width: z.nullable(z.int().check(z.gte(1), z.lte(MAX_ATTACHMENT_LONG_SIDE))),
    height: z.nullable(z.int().check(z.gte(1), z.lte(MAX_ATTACHMENT_LONG_SIDE))),
    sha256: Sha256Hex,
  })
  .check(
    z.refine(
      (r) => r.width === null || r.height === null || attachmentSizeFits(r.width, r.height),
      {
        message: 'The picture is over the stored picture limits',
        path: ['height'],
      },
    ),
  );
export type AttachmentUploadResponse = z.infer<typeof AttachmentUploadResponse>;
