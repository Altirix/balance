import { createHash } from 'node:crypto';
import { Hono, type Context } from 'hono';
import {
  ATTACHMENT_ACTIVE_CONTENT_CODE,
  ATTACHMENT_CONFLICT_CODE,
  ATTACHMENT_DIMENSIONS_CODE,
  ATTACHMENT_HASH_MISMATCH_CODE,
  ATTACHMENT_INVALID_CODE,
  ATTACHMENT_METADATA_CODE,
  ATTACHMENT_SHA256_HEADER,
  ATTACHMENT_TIMEOUT_CODE,
  ATTACHMENT_TOO_LARGE_CODE,
  MAX_ATTACHMENT_SIDE,
  MAX_ATTACHMENT_LONG_SIDE,
  MAX_ATTACHMENT_PIXELS,
  attachmentSizeFits,
  PDF_MIME,
  STORAGE_UNAVAILABLE_CODE,
  Sha256Hex,
  UNSUPPORTED_MEDIA_TYPE_CODE,
  UuidV7,
  formatOfMime,
  mimeOf,
  maxAttachmentBytes,
  readImageFile,
  readPdfFile,
  type AttachmentMime,
  type AttachmentUploadResponse,
  type ImageFormat,
} from '@balance/schema';
import { groupAuth, unauthorized, type GroupAuthEnv } from '../auth/group-auth';
import {
  AttachmentConflictError,
  attachmentRowExists,
  findAttachment,
  releaseAttachment,
  reserveAttachment,
} from '../attachments/store';
import type { LimitsConfig } from '../config';
import type { Database } from '../db/client';
import { GroupNotFoundError } from '../db/event-store';
import { announcedLength, readCapped } from '../http/capped-body';
import { refuseInDemo } from '../demo/refuse';
import { errorBody } from '../http/errors';
import { type InstanceGuard } from '../security/instance';
import { clientIpKey, tooManyRequests, type RateLimits } from '../security/rate-limit';
import { createUploadSlots } from '../security/upload-slots';
import { type GroupQuota } from '../security/quota';
import { objectKey } from '../storage/keys';
import { StorageError, type ObjectStorage } from '../storage/types';

/** Path of one attachment of one group, under the API prefix. */
export const ATTACHMENT_PATH = '/groups/:id/attachments/:attachmentId';

/**
 * Content-Security-Policy of a downloaded file: nothing may load and the document is sandboxed, so
 * a file that a browser opened as a page could run nothing and reach nothing.
 */
const ATTACHMENT_CSP = "default-src 'none'; sandbox";

/** What an upload or a stored row is: a photo format, or a PDF. */
type FileFormat = ImageFormat | 'pdf';

/** The format that a MIME type names, or null. Only the exact accepted types. */
function formatOf(mime: string): FileFormat | null {
  return mime === PDF_MIME ? 'pdf' : formatOfMime(mime);
}

const mimeOfFormat = (format: FileFormat): AttachmentMime =>
  format === 'pdf' ? PDF_MIME : mimeOf(format);

/** Fixed file name of a download. The name never comes from a request. */
const FILE_NAME: Record<FileFormat, string> = {
  webp: 'attachment.webp',
  jpeg: 'attachment.jpg',
  pdf: 'attachment.pdf',
};

/** Dependencies of the attachment routes that are not rate budgets. */
export interface AttachmentRoutesOptions {
  storage: ObjectStorage;
  instance: InstanceGuard;
  /** The `upload` section of the limits: body slots, body deadline, and the busy retry hint. */
  upload: LimitsConfig['upload'];
  /** Proxy hops in front of the API, for the client IP key of the upload slots. */
  trustedProxyHops: number;
}

const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

const hexToBytes = (hex: string): Uint8Array => new Uint8Array(Buffer.from(hex, 'hex'));

const NOT_VALID_IMAGE = 'The file is not a valid image of the declared type.';

type Checked =
  | { ok: true; format: FileFormat; width: number | null; height: number | null }
  | { ok: false; code: string; text: string };

const SHA_MISMATCH = {
  ok: false,
  code: ATTACHMENT_HASH_MISMATCH_CODE,
  text: 'The SHA-256 of the file is not the declared one.',
} as const;

/**
 * Checks the bytes of a PDF: the header, its SHA-256, the end marker, and no active content
 * (`readPdfFile`). A PDF has no picture size.
 */
function checkPdf(bytes: Uint8Array, declaredSha: string): Checked {
  const report = readPdfFile(bytes);
  if (!report.header) {
    return { ok: false, code: ATTACHMENT_INVALID_CODE, text: 'The file is not a valid PDF.' };
  }
  if (sha256Of(bytes) !== declaredSha) return SHA_MISMATCH;
  if (!report.ended) {
    return { ok: false, code: ATTACHMENT_INVALID_CODE, text: 'The PDF is cut off.' };
  }
  if (report.active.length > 0) {
    const text = 'The PDF holds scripts, actions or embedded files.';
    return { ok: false, code: ATTACHMENT_ACTIVE_CONTENT_CODE, text };
  }
  return { ok: true, format: 'pdf', width: null, height: null };
}

/**
 * Checks the bytes of an upload: its type, its SHA-256, no metadata, a well formed picture of an
 * allowed size, or a clean PDF. The format and size of a good file, or the code and text of the
 * refusal (422).
 */
function checkUpload(bytes: Uint8Array, declared: FileFormat, declaredSha: string): Checked {
  if (declared === 'pdf') return checkPdf(bytes, declaredSha);
  const report = readImageFile(bytes);
  if (report === null || report.format !== declared) {
    return { ok: false, code: ATTACHMENT_INVALID_CODE, text: NOT_VALID_IMAGE };
  }
  if (sha256Of(bytes) !== declaredSha) return SHA_MISMATCH;
  if (report.metadata.length > 0) {
    const text =
      'The file holds more than picture data (for example EXIF, XMP, or an ICC profile).';
    return { ok: false, code: ATTACHMENT_METADATA_CODE, text };
  }
  if (report.malformed || report.width < 1 || report.height < 1) {
    return { ok: false, code: ATTACHMENT_INVALID_CODE, text: NOT_VALID_IMAGE };
  }
  if (!attachmentSizeFits(report.width, report.height)) {
    const text = `The image is over ${MAX_ATTACHMENT_SIDE} pixels on its shorter side, ${MAX_ATTACHMENT_LONG_SIDE} on its longer side, or ${MAX_ATTACHMENT_PIXELS} pixels in all.`;
    return { ok: false, code: ATTACHMENT_DIMENSIONS_CODE, text };
  }
  return { ok: true, format: report.format, width: report.width, height: report.height };
}

/**
 * Attachment routes under the API prefix, behind `groupAuth` (D19, F09):
 * `PUT /groups/:id/attachments/:attachmentId` uploads one file as the raw body;
 * `GET` of the same path streams it back, unless the attachment is removed (404, S6).
 *
 * Upload rules, in order: group (auth, PIN grant, path ID), attachment ID, `Content-Type`
 * (`image/webp`, `image/jpeg` or `application/pdf`), `X-Attachment-Sha256` header, a body slot of the process and
 * of the client IP (else 429 with no body read, S1), size and the body deadline (while
 * streaming, never trusting `Content-Length`; late gives 408), magic bytes equal to the type, SHA-256 equal to the header, only
 * picture data in the file (no EXIF, XMP, ICC, comment), declared size inside `attachmentSizeFits`.
 * Only then one short transaction (`reserveAttachment`) and the object put. The credentials are
 * checked again inside that transaction, because the body can arrive after a rotation or a PIN
 * change (PIN review, R2).
 */
export function attachmentRoutes(
  db: Database,
  quota: GroupQuota,
  limits: Pick<RateLimits, 'upload' | 'download' | 'chargeAuthFailure'>,
  options: AttachmentRoutesOptions,
): Hono<GroupAuthEnv> {
  const { storage, instance, upload } = options;
  const routes = new Hono<GroupAuthEnv>();
  // Bodies in flight, for the process and for each client IP key (S1).
  const slots = createUploadSlots(upload);
  routes.use(ATTACHMENT_PATH, groupAuth(db, limits));
  // Uploads of one key in this process run one after the other, so a retry that arrives while the
  // first request still puts the object waits for it, and then finds the stored row.
  const inflight = new Map<string, Promise<unknown>>();

  const reject = (
    c: Parameters<typeof unauthorized>[0],
    code: string,
    text: string,
    status: 400 | 404 | 408 | 409 | 413 | 415 | 422 | 503,
  ) => c.json(errorBody(code, text), status);

  // The public demo group takes no files (D36): refused before the budget and the body.
  routes.put(ATTACHMENT_PATH, refuseInDemo(), limits.upload, async (c) => {
    const group = c.get('group');
    const attachmentId = c.req.param('attachmentId');
    if (!UuidV7.safeParse(attachmentId).success) {
      return reject(c, 'invalid_request', 'Attachment ID is not a UUID.', 400);
    }

    // The type from the header. It is checked again against the magic bytes below.
    const type = (c.req.header('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    const declared = formatOf(type);
    if (declared === null) {
      return reject(
        c,
        UNSUPPORTED_MEDIA_TYPE_CODE,
        'Only image/webp, image/jpeg and application/pdf are accepted.',
        415,
      );
    }
    const maxBytes = maxAttachmentBytes(mimeOfFormat(declared));
    const sha = Sha256Hex.safeParse(c.req.header(ATTACHMENT_SHA256_HEADER));
    if (!sha.success) {
      return reject(
        c,
        'invalid_request',
        `${ATTACHMENT_SHA256_HEADER} must be a lower-case hex SHA-256.`,
        400,
      );
    }

    // A cheap early refusal. It is not the control: the stream below enforces the size.
    const announced = announcedLength(c.req.header('content-length'));
    if (announced !== null && announced > maxBytes) {
      return reject(c, ATTACHMENT_TOO_LARGE_CODE, 'The file is too large.', 413);
    }

    // A slot for the body, before any body byte is read (S1). With no slot the body stays
    // unread, so a burst of stalled uploads cannot fill the memory of the process.
    const leave = slots.enter(clientIpKey(c, options.trustedProxyHops));
    if (leave === null) return tooManyRequests(c, upload.busyRetrySeconds);
    try {
      return await store(c, group.id, attachmentId, declared, sha.data, announced);
    } finally {
      leave();
    }
  });

  /** The answer for an error of storing an upload that has one, else null. */
  function storeErrorResponse(c: Context<GroupAuthEnv>, err: unknown): Response | null {
    if (err instanceof AttachmentConflictError) {
      return reject(c, ATTACHMENT_CONFLICT_CODE, 'This attachment ID holds a different file.', 409);
    }
    // Unlike other routes, a group that is gone here reads as a bad token.
    if (err instanceof GroupNotFoundError) return unauthorized(c);
    if (err instanceof StorageError) {
      return reject(
        c,
        STORAGE_UNAVAILABLE_CODE,
        'File storage is not available. Try again later.',
        503,
      );
    }
    return null;
  }

  /** The rest of an upload, while it holds a body slot: read, check, reserve, put. */
  async function store(
    c: Context<GroupAuthEnv>,
    groupId: string,
    attachmentId: string,
    declared: FileFormat,
    declaredSha: string,
    announced: number | null,
  ): Promise<Response> {
    const read = await readCapped(
      c.req.raw.body,
      maxAttachmentBytes(mimeOfFormat(declared)),
      { firstByteMs: upload.firstByteSeconds * 1000, totalMs: upload.bodyDeadlineSeconds * 1000 },
      announced,
    );
    if (read.kind === 'too_large') {
      return reject(c, ATTACHMENT_TOO_LARGE_CODE, 'The file is too large.', 413);
    }
    if (read.kind === 'timeout') {
      return reject(c, ATTACHMENT_TIMEOUT_CODE, 'The file did not arrive in time.', 408);
    }
    const bytes = read.bytes;

    const checked = checkUpload(bytes, declared, declaredSha);
    if (!checked.ok) return reject(c, checked.code, checked.text, 422);
    const { format } = checked;

    const key = objectKey(groupId, attachmentId);
    const mime = mimeOfFormat(format);
    const { tokenHash, grantHash } = c.get('credentials');
    const file = {
      groupId,
      attachmentId,
      bytes: bytes.length,
      sha256: hexToBytes(declaredSha),
      mime,
      width: checked.width,
      height: checked.height,
    };

    const before = inflight.get(key);
    if (before !== undefined) await before.catch(() => undefined);
    const work = (async (): Promise<201 | 200> => {
      const outcome = await reserveAttachment(
        db,
        file,
        { tokenHash, grantHash },
        { quota, instance },
      );
      if (outcome === 'exists') {
        // Same file as before: a no-op. Heal a missing object (an earlier put that was lost).
        if ((await storage.head(key)) !== null) return 200;
        await storage.put(key, bytes, mime);
      } else {
        try {
          await storage.put(key, bytes, mime);
        } catch (err) {
          await releaseAttachment(db, groupId, attachmentId);
          throw err;
        }
      }
      // The group or the row may be gone now (a group delete, the orphan clean up), on both paths
      // (S10). Do not leave an object that nothing owns.
      if (!(await attachmentRowExists(db, groupId, attachmentId))) {
        await storage.delete(key).catch(() => undefined);
        throw new GroupNotFoundError();
      }
      return outcome === 'exists' ? 200 : 201;
    })();
    inflight.set(key, work);
    let status: 201 | 200;
    try {
      status = await work;
    } catch (err) {
      const answer = storeErrorResponse(c, err);
      if (answer !== null) return answer;
      throw err;
    } finally {
      if (inflight.get(key) === work) inflight.delete(key);
    }
    const body: AttachmentUploadResponse = {
      attachment_id: attachmentId,
      mime,
      bytes: bytes.length,
      width: checked.width,
      height: checked.height,
      sha256: declaredSha,
    };
    return c.json(body, status);
  }

  routes.get(ATTACHMENT_PATH, limits.download, async (c) => {
    const group = c.get('group');
    const attachmentId = c.req.param('attachmentId');
    if (!UuidV7.safeParse(attachmentId).success) {
      return reject(c, 'not_found', 'Attachment not found.', 404);
    }
    // The lookup uses the group of the token, never a group from the URL. A file of another
    // group has another key and another row, so it cannot be reached by guessing. A removed
    // attachment answers like an unknown one (S6).
    const meta = await findAttachment(db, group.id, attachmentId);
    const format = meta === null ? null : formatOf(meta.mime);
    if (meta === null || format === null)
      return reject(c, 'not_found', 'Attachment not found.', 404);
    let stored;
    try {
      stored = await storage.get(objectKey(group.id, attachmentId));
    } catch (err) {
      if (err instanceof StorageError) {
        return reject(
          c,
          STORAGE_UNAVAILABLE_CODE,
          'File storage is not available. Try again later.',
          503,
        );
      }
      throw err;
    }
    if (stored === null) return reject(c, 'not_found', 'Attachment not found.', 404);
    const headers = new Headers({
      'Content-Type': mimeOfFormat(format),
      'X-Content-Type-Options': 'nosniff',
      // A PDF is never shown by the browser from this origin: the app draws it with PDF.js.
      'Content-Disposition': `${format === 'pdf' ? 'attachment' : 'inline'}; filename="${FILE_NAME[format]}"`,
      // No HTTP cache (S6): "Leave group" cannot clear it. The app keeps its own copy.
      'Cache-Control': 'no-store',
      'Content-Security-Policy': ATTACHMENT_CSP,
    });
    if (stored.bytes > 0) headers.set('Content-Length', String(stored.bytes));
    return new Response(stored.body, { status: 200, headers });
  });

  return routes;
}
