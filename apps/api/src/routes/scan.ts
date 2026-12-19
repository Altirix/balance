import {
  SCAN_BUSY_CODE,
  SCAN_MULTIPART_OVERHEAD_BYTES,
  SCAN_MULTIPART_TYPE,
  SCAN_OCR_FIELD,
  SCAN_OCR_MAX_BYTES,
  SCAN_PHOTO_FIELD,
  ScanOcrLines,
  SCAN_TOO_MANY_PHOTOS_CODE,
  SCAN_IMAGE_DIMENSIONS_CODE,
  SCAN_IMAGE_INVALID_CODE,
  SCAN_IMAGE_TIMEOUT_CODE,
  SCAN_IMAGE_TOO_LARGE_CODE,
  SCAN_JOB_ID_LENGTH,
  SCAN_QUOTA_CODE,
  UNSUPPORTED_MEDIA_TYPE_CODE,
  type ScanImageMime,
  type ScanJobCreatedResponse,
  type ScanStatusResponse,
} from '@balance/schema';
import { unauthorized } from '../auth/group-auth';
import type { LimitsConfig } from '../config';
import { announcedLength, readCapped } from '../http/capped-body';
import { errorBody, routeNotFound } from '../http/errors';
import { feature, type Api, type ApiContext } from '../http/route';
import { inspectScanImage, scanMimeOfHeader, sniffScanImage } from '../scan/image';
import type { ScanImage } from '../scan/provider';
import type { ScanJobView, ScanRefusal } from '../scan/service';
import { clientIpKey, tooManyRequests } from '../security/rate-limit';

/** Safe wire shape of a job view. Holds the job ID, the status, and the draft or reason. */
function wire(jobId: string, view: ScanJobView): Record<string, unknown> {
  if (view.status === 'done') {
    const lines = view.itemLines === undefined ? {} : { item_lines: view.itemLines };
    return { job_id: jobId, status: 'done', draft: view.draft, warnings: view.warnings, ...lines };
  }
  if (view.status === 'failed') return { job_id: jobId, status: 'failed', reason: view.reason };
  return { job_id: jobId, status: view.status };
}

/** A refused photo: the error code, the text, and the status. */
interface PhotoProblem {
  code: string;
  text: string;
  status: 413 | 422;
}

/** True when the `Content-Type` header names a multipart form with a boundary. */
function isMultipart(header: string | undefined): boolean {
  const value = (header ?? '').toLowerCase();
  return value.split(';')[0]?.trim() === SCAN_MULTIPART_TYPE && /;\s*boundary=/.test(value);
}

/**
 * Checks one photo: magic bytes equal to the declared type, only picture data in the file, and
 * the declared size within the side and pixel limits. The rules of a single raw upload.
 */
function checkPhoto(
  bytes: Uint8Array,
  declared: ScanImageMime,
  limits: LimitsConfig['scan'],
): ScanImage | PhotoProblem {
  const sniffed = sniffScanImage(bytes);
  if (sniffed === null || sniffed !== declared) {
    return {
      code: SCAN_IMAGE_INVALID_CODE,
      text: 'The file is not a valid image of the declared type.',
      status: 422,
    };
  }
  const report = inspectScanImage(bytes);
  if (report === null || report.malformed || report.metadata.length > 0) {
    return {
      code: SCAN_IMAGE_INVALID_CODE,
      text: 'The file is not a valid image of the declared type, or it holds more than picture data.',
      status: 422,
    };
  }
  if (
    report.width < 1 ||
    report.height < 1 ||
    report.width > limits.maxImageSide ||
    report.height > limits.maxImageSide ||
    report.width * report.height > limits.maxImagePixels
  ) {
    return {
      code: SCAN_IMAGE_DIMENSIONS_CODE,
      text: 'The image is too large in pixels, or has no size.',
      status: 422,
    };
  }
  return { bytes, mime: sniffed };
}

const isProblem = (value: ScanImage | PhotoProblem): value is PhotoProblem => 'code' in value;

/** Most image bytes of one scan: one photo when the provider takes one, else the total cap. */
function totalImageBytes(limits: LimitsConfig['scan'], maxPhotos: number): number {
  return maxPhotos > 1
    ? Math.max(limits.maxImageBytes, limits.maxTotalImageBytes)
    : limits.maxImageBytes;
}

/** The photos of a scan upload, in order, and the OCR lines the app sent with them. */
interface ScanUpload {
  photos: ScanImage[];
  ocr: ScanOcrLines | null;
}

/** The OCR part of a form: JSON of `ScanOcrLines` within `SCAN_OCR_MAX_BYTES`, else null. */
function ocrOfPart(value: string): ScanOcrLines | null | 'invalid' {
  if (new TextEncoder().encode(value).byteLength > SCAN_OCR_MAX_BYTES) return 'invalid';
  try {
    const parsed = ScanOcrLines.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : 'invalid';
  } catch {
    return 'invalid';
  }
}

/**
 * The photos of a multipart upload, in order, each checked like a single upload. Every photo must
 * be a file part named `SCAN_PHOTO_FIELD` with an accepted image type. One text part named
 * `SCAN_OCR_FIELD` may follow the photos. The body was already read under its byte cap, so the
 * parse works on bounded memory.
 */
async function uploadOfForm(
  bytes: Uint8Array<ArrayBuffer>,
  header: string,
  maxPhotos: number,
  limits: LimitsConfig['scan'],
): Promise<ScanUpload | PhotoProblem> {
  const invalid: PhotoProblem = {
    code: SCAN_IMAGE_INVALID_CODE,
    text: `The upload must be a multipart form of photo parts named "${SCAN_PHOTO_FIELD}".`,
    status: 422,
  };
  let form: FormData;
  try {
    // The capped read makes its arrays on a plain ArrayBuffer. The DOM types (used when the e2e
    // harness compiles this file) take only that kind of array as a body.
    form = await new Response(bytes, { headers: { 'content-type': header } }).formData();
  } catch {
    return invalid;
  }
  const entries = [...form.entries()];
  const last = entries[entries.length - 1];
  let ocr: ScanOcrLines | null = null;
  if (last !== undefined && last[0] === SCAN_OCR_FIELD) {
    const read = typeof last[1] === 'string' ? ocrOfPart(last[1]) : 'invalid';
    if (read === 'invalid') return invalid;
    ocr = read;
    entries.pop();
  }
  if (entries.length === 0) return invalid;
  if (entries.length > maxPhotos) {
    return {
      code: SCAN_TOO_MANY_PHOTOS_CODE,
      text: `This server reads at most ${maxPhotos} photo${maxPhotos === 1 ? '' : 's'} in one scan.`,
      status: 422,
    };
  }
  const photos: ScanImage[] = [];
  let total = 0;
  for (const [name, value] of entries) {
    if (name !== SCAN_PHOTO_FIELD || typeof value === 'string') return invalid;
    const declared = scanMimeOfHeader(value.type);
    if (declared === null) {
      return {
        code: SCAN_IMAGE_INVALID_CODE,
        text: 'Each photo must be image/jpeg, image/png, or image/webp.',
        status: 422,
      };
    }
    total += value.size;
    if (value.size > limits.maxImageBytes || total > limits.maxTotalImageBytes) {
      return { code: SCAN_IMAGE_TOO_LARGE_CODE, text: 'The photos are too large.', status: 413 };
    }
    const photo = checkPhoto(new Uint8Array(await value.arrayBuffer()), declared, limits);
    if (isProblem(photo)) return photo;
    photos.push(photo);
  }
  return { photos, ocr };
}

/** The upload of a scan body: one raw photo of the declared type, or the parts of a form. */
async function uploadOfBody(
  bytes: Uint8Array<ArrayBuffer>,
  declared: ScanImageMime | null,
  contentType: string,
  maxPhotos: number,
  limits: LimitsConfig['scan'],
): Promise<ScanUpload | PhotoProblem> {
  if (declared === null) return uploadOfForm(bytes, contentType, maxPhotos, limits);
  const photo = checkPhoto(bytes, declared, limits);
  return isProblem(photo) ? photo : { photos: [photo], ocr: null };
}

/*
 * Receipt scan routes (D20):
 * - `GET /scan/status`: no auth. Says whether this server scans, so the app can hide the button.
 * - `POST /groups/:id/scan`: one photo as the raw body, or a multipart form of 1 to `maxPhotos()`
 *   photos of one receipt in order (parts named `photo`), then optionally the app's OCR lines (a
 *   part named `ocr`). Answers 202 with a job ID. More photos
 *   than the provider takes gets 422 `scan_too_many_photos`.
 * - `GET /groups/:id/scan/:jobId`: the job state. A finished job answers once.
 *
 * With no service (the scan is off) only the status route exists, and it says `enabled: false`.
 * The other two routes then answer 404, with or without a token, so a server with no scan shows
 * nothing about it. With a service whose `enabled()` is false (the e2e switch) they answer 404 too.
 *
 * Upload rules, in order: group (token, PIN grant, path ID), the IP budget, `Content-Type` (one of
 * the three image types), `Content-Length` hint, an early refusal (no body read) for too many
 * jobs of the IP key or the group, spent GPU seconds of the IP key, a full queue, or a spent
 * group quota, a body slot of the process and of the client IP (else 429 with no
 * body read), size and the body deadline while the body streams (never trusting `Content-Length`;
 * late gives 408), magic bytes equal to the declared type, only picture data in the file, the
 * declared size within the side and pixel limits, and no group delete or link rotation since the
 * request began (the drop mark, else the uniform 401). Only then the job is queued. This is the order
 * of the attachment upload, plus the queue and the quota. The image is held in memory only.
 *
 * Every scan budget of a client (requests, body slots, active jobs, GPU seconds) uses the scan IP
 * key: IPv4 as is, IPv6 by its `/56` (`clientIpKey`, M5 review, U2).
 */

const reject = (c: ApiContext, code: string, text: string, status: 408 | 413 | 415 | 422) =>
  c.json(errorBody(code, text), status);

/** `GET /scan/status`: whether this server scans, so the app can hide the button. */
export function scanStatus(c: ApiContext, api: Api): Response {
  const { scan } = api;
  const limits = api.limits.scan;
  let body: ScanStatusResponse = { enabled: false };
  if (scan?.enabled() === true) {
    const photos = scan.maxPhotos();
    const sentTo = scan.sentTo();
    body = {
      enabled: true,
      max_image_bytes: limits.maxImageBytes,
      max_image_side: limits.maxImageSide,
      scans_per_group_per_day: limits.perGroupPerDay,
      provider: scan.provider(),
      ...(sentTo === null ? {} : { sent_to: sentTo }),
      max_photos: photos,
      max_total_image_bytes: totalImageBytes(limits, photos),
      reads_ocr: true,
    };
  }
  return c.json(body);
}

/**
 * True while the scan is on: else the job routes answer 404 before any auth, so they do not exist
 * for a stranger. An upload takes its drop mark here, before its auth reads the group (scan drop
 * race, M5 review, U12). Keyed by the request object, so it goes with the request.
 */
export function scanOn(api: Api, c: ApiContext): boolean {
  if (api.scan?.enabled() !== true) return false;
  if (c.req.method === 'POST') api.scanMarks.set(c.req.raw, api.scan.dropMark());
  return true;
}

/** The scan service of a route that `scanOn` lets through. */
const serviceOf = (api: Api) => feature(api.scan);

function refuse(c: ApiContext, r: ScanRefusal): Response {
  // The group was deleted or its link rotated during the upload: the same answer as a token
  // that no longer opens the group.
  if (r.reason === 'dropped') return unauthorized(c);
  if (r.reason === 'rate') return tooManyRequests(c, r.retryAfterSeconds);
  c.header('Retry-After', String(Math.max(1, Math.ceil(r.retryAfterSeconds))));
  return r.reason === 'quota'
    ? c.json(errorBody(SCAN_QUOTA_CODE, 'This group used its scans for now. Try again later.'), 429)
    : c.json(errorBody(SCAN_BUSY_CODE, 'The scan is busy. Try again later.'), 503);
}

/**
 * Reads the body while it holds a slot. A slot is taken before any body byte is read. With no
 * slot the body stays unread, so a burst of stalled uploads cannot fill the memory of the process.
 */
async function readScanBody(
  c: ApiContext,
  api: Api,
  ip: string,
  cap: number,
  announced: number | null,
): Promise<Uint8Array<ArrayBuffer> | Response> {
  const limits = api.limits.scan;
  const leave = api.scanSlots.enter(ip);
  if (leave === null) return tooManyRequests(c, limits.busyRetrySeconds);
  try {
    const read = await readCapped(
      c.req.raw.body,
      cap,
      { firstByteMs: limits.firstByteSeconds * 1000, totalMs: limits.bodyDeadlineSeconds * 1000 },
      announced,
    );
    if (read.kind === 'too_large') {
      return reject(c, SCAN_IMAGE_TOO_LARGE_CODE, 'The image is too large.', 413);
    }
    if (read.kind === 'timeout') {
      return reject(c, SCAN_IMAGE_TIMEOUT_CODE, 'The image did not arrive in time.', 408);
    }
    return read.bytes;
  } finally {
    leave();
  }
}

/** `POST /groups/:id/scan`: one photo, or a multipart form of photos and OCR lines. 202. */
export async function startScan(c: ApiContext, api: Api): Promise<Response> {
  const group = c.get('group');
  const scan = serviceOf(api);
  const limits = api.limits.scan;
  // The IP budget is first and is used even when the request fails a later check, so a client
  // cannot probe the checks for free.
  const ip = clientIpKey(c, api.trustedProxyHops);
  const budget = api.scanPerIp.take(ip);
  if (!budget.allowed) return tooManyRequests(c, budget.retryAfterSeconds);

  // The type from the header: one image type for a single raw photo, or a multipart form of
  // photos. Each photo type is checked again against its magic bytes below.
  const contentType = c.req.header('content-type');
  const multipart = isMultipart(contentType);
  const declared = multipart ? null : scanMimeOfHeader(contentType);
  if (!multipart && declared === null) {
    const text =
      'Only image/jpeg, image/png, image/webp, or a multipart form of photos is accepted.';
    return reject(c, UNSUPPORTED_MEDIA_TYPE_CODE, text, 415);
  }
  const maxPhotos = scan.maxPhotos();
  const cap = multipart
    ? totalImageBytes(limits, maxPhotos) + SCAN_MULTIPART_OVERHEAD_BYTES + SCAN_OCR_MAX_BYTES
    : limits.maxImageBytes;

  // A cheap early refusal. It is not the control: the stream below enforces the size.
  const announced = announcedLength(c.req.header('content-length'));
  if (announced !== null && announced > cap) {
    return reject(c, SCAN_IMAGE_TOO_LARGE_CODE, 'The image is too large.', 413);
  }

  // Too many jobs of the client or the group, spent GPU seconds or photo tokens, a full queue,
  // or a spent quota refuses before any body byte is read.
  const early = scan.admission(group.id, ip);
  if (early !== null) return refuse(c, early);

  const bytes = await readScanBody(c, api, ip, cap, announced);
  if (bytes instanceof Response) return bytes;
  const upload = await uploadOfBody(bytes, declared, contentType ?? '', maxPhotos, limits);
  if (!('photos' in upload)) return reject(c, upload.code, upload.text, upload.status);

  // No mark means the guard did not run: treat the request as older than every drop.
  const since = api.scanMarks.get(c.req.raw) ?? -1;
  const queued = scan.submit(group.id, ip, group.baseCurrency, upload.photos, since, upload.ocr);
  if (!queued.ok) return refuse(c, queued);
  const body: Omit<ScanJobCreatedResponse, 'job_id'> & { job_id: string } = {
    job_id: queued.jobId,
    status: 'queued',
  };
  return c.json(body, 202);
}

/** `GET /groups/:id/scan/:jobId`: the job state. A finished job answers once. */
export function readScan(c: ApiContext, api: Api): Response {
  const jobId = c.req.param('jobId') ?? '';
  if (jobId.length !== SCAN_JOB_ID_LENGTH) return routeNotFound(c);
  const view = serviceOf(api).read(c.get('group').id, jobId);
  if (view === null) return routeNotFound(c);
  return c.json(wire(jobId, view));
}
