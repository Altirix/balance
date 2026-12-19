import { createHash } from 'node:crypto';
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
import {
  AttachmentConflictError,
  attachmentRowExists,
  findAttachment,
  releaseAttachment,
  reserveAttachment,
} from '../attachments/store';
import { announcedLength, readCapped } from '../http/capped-body';
import { errorBody, refuse, tooManyRequests } from '../http/errors';
import { feature, type Api, type ApiContext } from '../http/route';
import { clientIpKey } from '../security/rate-limit';
import { objectKey } from '../storage/keys';
import { StorageError } from '../storage/types';

/** A downloaded file opened as a page can run nothing and reach nothing. */
const ATTACHMENT_CSP = "default-src 'none'; sandbox";

type FileFormat = ImageFormat | 'pdf';

/** Only the exact accepted types. */
function formatOf(mime: string): FileFormat | null {
  return mime === PDF_MIME ? 'pdf' : formatOfMime(mime);
}

const mimeOfFormat = (format: FileFormat): AttachmentMime =>
  format === 'pdf' ? PDF_MIME : mimeOf(format);

/** The name never comes from a request. */
const FILE_NAME: Record<FileFormat, string> = {
  webp: 'attachment.webp',
  jpeg: 'attachment.jpg',
  pdf: 'attachment.pdf',
};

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
 * Uploads (D19, F09): a body slot before any byte (S1), size enforced while streaming, bytes
 * checked, then one short transaction that rechecks the credentials (R2).
 */

type Status = 400 | 404 | 408 | 409 | 413 | 415 | 422 | 503;
const reject = (c: ApiContext, code: string, text: string, status: Status) =>
  c.json(errorBody(code, text), status);

const storageDown = (c: ApiContext) =>
  reject(c, STORAGE_UNAVAILABLE_CODE, 'File storage is not available. Try again later.', 503);

const notFound = (c: ApiContext) => reject(c, 'not_found', 'Attachment not found.', 404);

export async function upload(c: ApiContext, api: Api): Promise<Response> {
  const group = c.get('group');
  const attachmentId = c.req.param('attachmentId') ?? '';
  if (!UuidV7.safeParse(attachmentId).success) {
    return reject(c, 'invalid_request', 'Attachment ID is not a UUID.', 400);
  }
  const type = (c.req.header('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  const declared = formatOf(type);
  if (declared === null) {
    const text = 'Only image/webp, image/jpeg and application/pdf are accepted.';
    return reject(c, UNSUPPORTED_MEDIA_TYPE_CODE, text, 415);
  }
  const maxBytes = maxAttachmentBytes(mimeOfFormat(declared));
  const sha = Sha256Hex.safeParse(c.req.header(ATTACHMENT_SHA256_HEADER));
  if (!sha.success) {
    const text = `${ATTACHMENT_SHA256_HEADER} must be a lower-case hex SHA-256.`;
    return reject(c, 'invalid_request', text, 400);
  }
  // A cheap early refusal. It is not the control: the stream below enforces the size.
  const announced = announcedLength(c.req.header('content-length'));
  if (announced !== null && announced > maxBytes) {
    return reject(c, ATTACHMENT_TOO_LARGE_CODE, 'The file is too large.', 413);
  }
  // A slot before any body byte (S1): stalled uploads cannot fill memory.
  const leave = api.uploadSlots.enter(clientIpKey(c, api.trustedProxyHops));
  if (leave === null) return tooManyRequests(c, api.limits.upload.busyRetrySeconds);
  try {
    return await store(c, api, group.id, attachmentId, declared, sha.data, announced);
  } finally {
    leave();
  }
}

async function store(
  c: ApiContext,
  api: Api,
  groupId: string,
  attachmentId: string,
  declared: FileFormat,
  declaredSha: string,
  announced: number | null,
): Promise<Response> {
  const { upload: limits } = api.limits;
  const read = await readCapped(
    c.req.raw.body,
    maxAttachmentBytes(mimeOfFormat(declared)),
    { firstByteMs: limits.firstByteSeconds * 1000, totalMs: limits.bodyDeadlineSeconds * 1000 },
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
  const key = objectKey(groupId, attachmentId);
  const mime = mimeOfFormat(checked.format);
  const file = {
    groupId,
    attachmentId,
    bytes: bytes.length,
    sha256: hexToBytes(declaredSha),
    mime,
    width: checked.width,
    height: checked.height,
  };
  // Uploads of one key run one after another, so a retry finds the stored row.
  const inflight = api.uploadsInFlight;
  const before = inflight.get(key);
  if (before !== undefined) await before.catch(() => undefined);
  const { tokenHash, grantHash } = c.get('credentials');
  const work = putFile(api, file, { tokenHash, grantHash }, bytes);
  inflight.set(key, work);
  let status: 201 | 200;
  try {
    status = await work;
  } catch (err) {
    if (err instanceof AttachmentConflictError) {
      return reject(c, ATTACHMENT_CONFLICT_CODE, 'This attachment ID holds a different file.', 409);
    }
    if (err instanceof StorageError) return storageDown(c);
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

async function putFile(
  api: Api,
  file: Parameters<typeof reserveAttachment>[1],
  credentials: Parameters<typeof reserveAttachment>[2],
  bytes: Uint8Array,
): Promise<201 | 200> {
  const { db } = api;
  const storage = feature(api.storage);
  const { groupId, attachmentId, mime } = file;
  const key = objectKey(groupId, attachmentId);
  const limits = { quota: api.limits.quota, instance: api.instance };
  const outcome = await reserveAttachment(db, file, credentials, limits);
  if (outcome === 'exists') {
    // Same file: heal a lost object.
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
  // The group or row may be gone now (S10): leave no object that nothing owns.
  if (!(await attachmentRowExists(db, groupId, attachmentId))) {
    await storage.delete(key).catch(() => undefined);
    refuse('unauthorized');
  }
  return outcome === 'exists' ? 200 : 201;
}

export async function download(c: ApiContext, api: Api): Promise<Response> {
  const group = c.get('group');
  const attachmentId = c.req.param('attachmentId') ?? '';
  if (!UuidV7.safeParse(attachmentId).success) return notFound(c);
  // The token's group, never the URL's; a removed attachment answers as unknown (S6).
  const meta = await findAttachment(api.db, group.id, attachmentId);
  const format = meta === null ? null : formatOf(meta.mime);
  if (meta === null || format === null) return notFound(c);
  let stored;
  try {
    stored = await feature(api.storage).get(objectKey(group.id, attachmentId));
  } catch (err) {
    if (err instanceof StorageError) return storageDown(c);
    throw err;
  }
  if (stored === null) return notFound(c);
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
}
