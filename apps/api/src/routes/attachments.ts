import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import {
  ATTACHMENT_CONFLICT_CODE,
  ATTACHMENT_DIMENSIONS_CODE,
  ATTACHMENT_HASH_MISMATCH_CODE,
  ATTACHMENT_INVALID_CODE,
  ATTACHMENT_METADATA_CODE,
  ATTACHMENT_SHA256_HEADER,
  ATTACHMENT_TOO_LARGE_CODE,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_SIDE,
  STORAGE_UNAVAILABLE_CODE,
  Sha256Hex,
  UNSUPPORTED_MEDIA_TYPE_CODE,
  UuidV7,
  type AttachmentUploadResponse,
} from '@balance/schema';
import { groupAuth, pinRequired, unauthorized, type GroupAuthEnv } from '../auth/group-auth';
import {
  AttachmentConflictError,
  attachmentRowExists,
  findAttachment,
  releaseAttachment,
  reserveAttachment,
} from '../attachments/store';
import {
  formatOfMime,
  inspectImage,
  mimeOf,
  sniffImage,
  type ImageFormat,
} from '../attachments/image';
import type { Database } from '../db/client';
import { GroupNotFoundError } from '../db/event-store';
import { CredentialsChangedError, GrantRevokedError } from '../db/group-security';
import { errorBody } from '../http/errors';
import { InstanceFullError, instanceFullResponse, type InstanceGuard } from '../security/instance';
import type { RateLimits } from '../security/rate-limit';
import { QuotaExceededError, quotaResponse, type GroupQuota } from '../security/quota';
import { objectKey } from '../storage/keys';
import { StorageError, type ObjectStorage } from '../storage/types';

/** Path of one attachment of one group, under the API prefix. */
export const ATTACHMENT_PATH = '/groups/:id/attachments/:attachmentId';

/**
 * Content-Security-Policy of a downloaded file: nothing may load and the document is sandboxed, so
 * a file that a browser opened as a page could run nothing and reach nothing.
 */
export const ATTACHMENT_CSP = "default-src 'none'; sandbox";

/** Fixed file name of a download. The name never comes from a request. */
const FILE_NAME: Record<ImageFormat, string> = { webp: 'attachment.webp', jpeg: 'attachment.jpg' };

/** Dependencies of the attachment routes that are not limits. */
export interface AttachmentRoutesOptions {
  storage: ObjectStorage;
  instance: InstanceGuard;
}

const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

const hexToBytes = (hex: string): Uint8Array => new Uint8Array(Buffer.from(hex, 'hex'));

/**
 * Reads a request body up to `max` bytes, chunk by chunk. It stops and cancels the stream at the
 * first byte over the limit, so memory use is bounded by `max` plus one chunk, whatever the
 * `Content-Length` says or whether there is one. Returns null when the body is over the limit.
 */
async function readCapped(body: ReadableStream<Uint8Array> | null, max: number) {
  if (body === null) return new Uint8Array(0);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

/**
 * Attachment routes under the API prefix, behind `groupAuth` (D19, F09):
 * `PUT /groups/:id/attachments/:attachmentId` uploads one file as the raw body;
 * `GET` of the same path streams it back.
 *
 * Upload rules, in order: group (auth, PIN grant, path ID), attachment ID, `Content-Type`
 * (`image/webp` or `image/jpeg`), `X-Attachment-Sha256` header, size (while streaming, never
 * trusting `Content-Length`), magic bytes equal to the type, SHA-256 equal to the header, only
 * picture data in the file (no EXIF, XMP, ICC, comment), declared size at most 1600 on a side.
 * Only then one short transaction (`reserveAttachment`) and the object put. The credentials are
 * checked again inside that transaction, because the body can arrive after a rotation or a PIN
 * change (M2-14 R2).
 */
export function attachmentRoutes(
  db: Database,
  quota: GroupQuota,
  limits: Pick<RateLimits, 'upload' | 'download' | 'chargeAuthFailure'>,
  options: AttachmentRoutesOptions,
): Hono<GroupAuthEnv> {
  const { storage, instance } = options;
  const routes = new Hono<GroupAuthEnv>();
  routes.use(ATTACHMENT_PATH, groupAuth(db, limits));
  // Uploads of one key in this process run one after the other, so a retry that arrives while the
  // first request still puts the object waits for it, and then finds the stored row.
  const inflight = new Map<string, Promise<unknown>>();

  const reject = (
    c: Parameters<typeof unauthorized>[0],
    code: string,
    text: string,
    status: 400 | 404 | 409 | 413 | 415 | 422 | 503,
  ) => c.json(errorBody(code, text), status);

  routes.put(ATTACHMENT_PATH, limits.upload, async (c) => {
    const group = c.get('group');
    if (c.req.param('id') !== group.id) return unauthorized(c);
    const attachmentId = c.req.param('attachmentId');
    if (!UuidV7.safeParse(attachmentId).success) {
      return reject(c, 'invalid_request', 'Attachment ID is not a UUID.', 400);
    }

    // The type from the header. It is checked again against the magic bytes below.
    const type = (c.req.header('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    const declared = formatOfMime(type);
    if (declared === null) {
      return reject(
        c,
        UNSUPPORTED_MEDIA_TYPE_CODE,
        'Only image/webp and image/jpeg are accepted.',
        415,
      );
    }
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
    const announced = Number(c.req.header('content-length'));
    if (Number.isFinite(announced) && announced > MAX_ATTACHMENT_BYTES) {
      return reject(c, ATTACHMENT_TOO_LARGE_CODE, 'The file is too large.', 413);
    }
    const bytes = await readCapped(c.req.raw.body, MAX_ATTACHMENT_BYTES);
    if (bytes === null) return reject(c, ATTACHMENT_TOO_LARGE_CODE, 'The file is too large.', 413);

    const format = sniffImage(bytes);
    if (format === null || format !== declared) {
      return reject(
        c,
        ATTACHMENT_INVALID_CODE,
        'The file is not a valid image of the declared type.',
        422,
      );
    }
    if (sha256Of(bytes) !== sha.data) {
      return reject(
        c,
        ATTACHMENT_HASH_MISMATCH_CODE,
        'The SHA-256 of the file is not the declared one.',
        422,
      );
    }
    const report = inspectImage(bytes, format);
    if (report.metadata.length > 0) {
      return reject(
        c,
        ATTACHMENT_METADATA_CODE,
        'The file holds more than picture data (for example EXIF, XMP, or an ICC profile).',
        422,
      );
    }
    if (report.malformed || report.width < 1 || report.height < 1) {
      return reject(
        c,
        ATTACHMENT_INVALID_CODE,
        'The file is not a valid image of the declared type.',
        422,
      );
    }
    if (report.width > MAX_ATTACHMENT_SIDE || report.height > MAX_ATTACHMENT_SIDE) {
      return reject(
        c,
        ATTACHMENT_DIMENSIONS_CODE,
        `A side of the image is over ${MAX_ATTACHMENT_SIDE} pixels.`,
        422,
      );
    }

    const key = objectKey(group.id, attachmentId);
    const mime = mimeOf(format);
    const { tokenHash, grantHash } = c.get('credentials');
    const file = {
      groupId: group.id,
      attachmentId,
      bytes: bytes.length,
      sha256: hexToBytes(sha.data),
      mime,
      width: report.width,
      height: report.height,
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
        if ((await storage.head(key)) === null) await storage.put(key, bytes, mime);
        return 200;
      }
      try {
        await storage.put(key, bytes, mime);
      } catch (err) {
        await releaseAttachment(db, group.id, attachmentId);
        throw err;
      }
      // The group or the row may be gone now (a group delete, the garbage collector). Do not leave
      // an object that nothing owns.
      if (!(await attachmentRowExists(db, group.id, attachmentId))) {
        await storage.delete(key).catch(() => undefined);
        throw new GroupNotFoundError();
      }
      return 201;
    })();
    inflight.set(key, work);
    let status: 201 | 200;
    try {
      status = await work;
    } catch (err) {
      if (err instanceof QuotaExceededError) return quotaResponse(c, err);
      if (err instanceof InstanceFullError) return instanceFullResponse(c);
      if (err instanceof AttachmentConflictError) {
        return reject(
          c,
          ATTACHMENT_CONFLICT_CODE,
          'This attachment ID holds a different file.',
          409,
        );
      }
      if (err instanceof GroupNotFoundError || err instanceof CredentialsChangedError) {
        return unauthorized(c);
      }
      if (err instanceof GrantRevokedError) return pinRequired(c);
      if (err instanceof StorageError) {
        return reject(
          c,
          STORAGE_UNAVAILABLE_CODE,
          'File storage is not available. Try again later.',
          503,
        );
      }
      throw err;
    } finally {
      if (inflight.get(key) === work) inflight.delete(key);
    }
    const body: AttachmentUploadResponse = {
      attachment_id: attachmentId,
      mime,
      bytes: bytes.length,
      width: report.width,
      height: report.height,
      sha256: sha.data,
    };
    return c.json(body, status);
  });

  routes.get(ATTACHMENT_PATH, limits.download, async (c) => {
    const group = c.get('group');
    if (c.req.param('id') !== group.id) return unauthorized(c);
    const attachmentId = c.req.param('attachmentId');
    if (!UuidV7.safeParse(attachmentId).success) {
      return reject(c, 'not_found', 'Attachment not found.', 404);
    }
    // The lookup uses the group of the token, never a group from the URL. A file of another
    // group has another key and another row, so it cannot be reached by guessing.
    const meta = await findAttachment(db, group.id, attachmentId);
    const format = meta === null ? null : formatOfMime(meta.mime);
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
      'Content-Type': mimeOf(format),
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': `inline; filename="${FILE_NAME[format]}"`,
      'Cache-Control': 'private, immutable',
      'Content-Security-Policy': ATTACHMENT_CSP,
    });
    if (stored.bytes > 0) headers.set('Content-Length', String(stored.bytes));
    return new Response(stored.body, { status: 200, headers });
  });

  return routes;
}
