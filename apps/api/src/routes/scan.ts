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
  type ScanNamesRequest,
  type ScanNamesResponse,
  type ScanStatusResponse,
} from '@balance/schema';
import type { LimitsConfig } from '../config';
import { announcedLength, readCapped } from '../http/capped-body';
import { errorBody, refusalResponse, routeNotFound, tooManyRequests } from '../http/errors';
import { feature, type Api, type ApiContext, reject } from '../http/route';
import { inspectScanImage, scanMimeOfHeader, sniffScanImage } from '../scan/image';
import type { ScanImage } from '../scan/provider';
import type { ScanJobView, ScanRefusal } from '../scan/service';
import { clientIpKey } from '../security/rate-limit';

function wire(jobId: string, view: ScanJobView): Record<string, unknown> {
  if (view.status === 'done') {
    const lines = view.itemLines === undefined ? {} : { item_lines: view.itemLines };
    return { job_id: jobId, status: 'done', draft: view.draft, warnings: view.warnings, ...lines };
  }
  if (view.status === 'failed') return { job_id: jobId, status: 'failed', reason: view.reason };
  return { job_id: jobId, status: view.status };
}

interface PhotoProblem {
  code: string;
  text: string;
  status: 413 | 422;
}

const invalidImage = (text: string): PhotoProblem => ({
  code: SCAN_IMAGE_INVALID_CODE,
  text,
  status: 422,
});

function isMultipart(header: string | undefined): boolean {
  const value = (header ?? '').toLowerCase();
  return value.split(';')[0]?.trim() === SCAN_MULTIPART_TYPE && /;\s*boundary=/.test(value);
}

/** The rules of a single raw upload. */
function checkPhoto(
  bytes: Uint8Array,
  declared: ScanImageMime,
  limits: LimitsConfig['scan'],
): ScanImage | PhotoProblem {
  const sniffed = sniffScanImage(bytes);
  if (sniffed === null || sniffed !== declared) {
    return invalidImage('The file is not a valid image of the declared type.');
  }
  const report = inspectScanImage(bytes);
  if (report === null || report.malformed || report.metadata.length > 0) {
    return invalidImage(
      'The file is not a valid image of the declared type, or it holds more than picture data.',
    );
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

function totalImageBytes(limits: LimitsConfig['scan'], maxPhotos: number): number {
  return maxPhotos > 1
    ? Math.max(limits.maxImageBytes, limits.maxTotalImageBytes)
    : limits.maxImageBytes;
}

interface ScanUpload {
  photos: ScanImage[];
  ocr: ScanOcrLines | null;
}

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
 * Photos are file parts named `SCAN_PHOTO_FIELD`, then one optional `SCAN_OCR_FIELD` text part; the
 * body was read capped.
 */
async function uploadOfForm(
  bytes: Uint8Array<ArrayBuffer>,
  header: string,
  maxPhotos: number,
  limits: LimitsConfig['scan'],
): Promise<ScanUpload | PhotoProblem> {
  const invalid = invalidImage(
    `The upload must be a multipart form of photo parts named "${SCAN_PHOTO_FIELD}".`,
  );
  let form: FormData;
  try {
    // The DOM types (e2e harness) take only plain ArrayBuffer arrays as a body.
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
    if (declared === null)
      return invalidImage('Each photo must be image/jpeg, image/png, or image/webp.');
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

/**
 * Scan (D20): with no service, or `enabled()` false, the job routes answer 404 before auth. Upload
 * rules follow the attachment order plus queue and quota; client budgets key IPv6 by /56 (U2).
 */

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

/** An upload takes its drop mark before auth reads the group (U12), keyed by the request object. */
export function scanOn(api: Api, c: ApiContext): boolean {
  if (api.scan?.enabled() !== true) return false;
  if (c.req.method === 'POST') api.scanMarks.set(c.req.raw, api.scan.dropMark());
  return true;
}

const serviceOf = (api: Api) => feature(api.scan);

function refuse(c: ApiContext, r: ScanRefusal): Response {
  // Deleted or rotated during the upload: the uniform 401.
  if (r.reason === 'dropped') return refusalResponse(c, 'unauthorized');
  if (r.reason === 'rate') return tooManyRequests(c, r.retryAfterSeconds);
  c.header('Retry-After', String(Math.max(1, Math.ceil(r.retryAfterSeconds))));
  return r.reason === 'quota'
    ? c.json(errorBody(SCAN_QUOTA_CODE, 'This group used its scans for now. Try again later.'), 429)
    : c.json(errorBody(SCAN_BUSY_CODE, 'The scan is busy. Try again later.'), 503);
}

/** A slot before any body byte: stalled uploads cannot fill memory. */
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

export async function startScan(c: ApiContext, api: Api): Promise<Response> {
  const group = c.get('group');
  const scan = serviceOf(api);
  const limits = api.limits.scan;
  // The IP budget is spent even when a later check fails, so checks cannot be probed for free.
  const ip = clientIpKey(c, api.trustedProxyHops);
  const budget = api.scanPerIp.take(ip);
  if (!budget.allowed) return tooManyRequests(c, budget.retryAfterSeconds);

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

  // Job, GPU, queue and quota limits refuse before any body byte is read.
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

/** Readable names for printed ones, from the reader's model. The names go nowhere else. */
export async function nameItems(c: ApiContext, api: Api, { names }: ScanNamesRequest) {
  const ip = clientIpKey(c, api.trustedProxyHops);
  const budget = api.scanPerIp.take(ip);
  if (!budget.allowed) return tooManyRequests(c, budget.retryAfterSeconds);
  const asked = await serviceOf(api).nameItems(c.get('group').id, ip, names);
  if (!asked.ok) return refuse(c, asked);
  if (asked.names === null) {
    return refuse(c, {
      ok: false,
      reason: 'busy',
      retryAfterSeconds: api.limits.scan.queueRetrySeconds,
    });
  }
  const body: ScanNamesResponse = { names: asked.names };
  return c.json(body);
}

/** A finished job answers once. */
export function readScan(c: ApiContext, api: Api): Response {
  const jobId = c.req.param('jobId') ?? '';
  if (jobId.length !== SCAN_JOB_ID_LENGTH) return routeNotFound(c);
  const view = serviceOf(api).read(c.get('group').id, jobId);
  if (view === null) return routeNotFound(c);
  return c.json(wire(jobId, view));
}
