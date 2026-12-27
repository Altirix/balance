import {
  ScanJobCreatedResponse,
  ScanJobResponse,
  ScanNamesResponse,
  ScanStatusResponse,
  SCAN_OCR_FIELD,
  SCAN_PHOTO_FIELD,
  type ScanImageMime,
  type ScanOcrLines,
} from '@balance/schema';
import { API_FILE_TIMEOUT_MS, call, groupPath, type GroupAuth } from './client';

/** `GET /v1/scan/status`: does this server scan, and with which limits. No token. */
export const getScanStatus = (signal?: AbortSignal) =>
  call('/scan/status', (json) => ScanStatusResponse.safeParse(json).data, { signal });

/** The image to scan: the bytes the pipeline made and their type. */
interface ScanUpload {
  blob: Blob;
  mime: ScanImageMime;
}

function scanForm(uploads: readonly ScanUpload[], ocr: ScanOcrLines | null): FormData {
  const form = new FormData();
  uploads.forEach((u, i) => {
    form.append(SCAN_PHOTO_FIELD, new Blob([u.blob], { type: u.mime }), `photo-${i + 1}`);
  });
  if (ocr !== null) form.append(SCAN_OCR_FIELD, JSON.stringify(ocr));
  return form;
}

/**
 * `POST /v1/groups/{id}/scan`, answered 202. One photo without OCR lines goes as the raw image;
 * else one multipart form: a `photo` part each, top first, then the `ocr` lines. The browser
 * writes the multipart `Content-Type` with its boundary.
 */
export function startScan(
  groupId: string,
  auth: GroupAuth,
  upload: ScanUpload | readonly ScanUpload[],
  signal?: AbortSignal,
  ocr: ScanOcrLines | null = null,
): Promise<ScanJobCreatedResponse> {
  const uploads = 'blob' in upload ? [upload] : upload;
  const single = uploads.length === 1 && ocr === null ? uploads[0] : undefined;
  return call(groupPath(groupId, 'scan'), (json) => ScanJobCreatedResponse.safeParse(json).data, {
    method: 'POST',
    auth,
    headers: single ? { 'Content-Type': single.mime } : {},
    raw: single?.blob ?? scanForm(uploads, ocr),
    timeoutMs: API_FILE_TIMEOUT_MS,
    passAbort: true,
    signal,
    ok: (status) => status === 202,
  });
}

/**
 * `POST /v1/groups/{id}/scan/names`: a readable name for each printed one, in order, or null.
 * The server's model needs a while, as for a file.
 */
export async function askItemNames(
  groupId: string,
  auth: GroupAuth,
  names: readonly string[],
): Promise<(string | null)[]> {
  const answer = await call(
    groupPath(groupId, 'scan', 'names'),
    (json) => ScanNamesResponse.safeParse(json).data,
    { method: 'POST', auth, body: { names }, timeoutMs: API_FILE_TIMEOUT_MS },
  );
  return answer.names;
}

/** A `done` or `failed` job answers once: the server deletes it at the first read (then 404). */
export function readScanJob(
  groupId: string,
  auth: GroupAuth,
  jobId: string,
  signal?: AbortSignal,
): Promise<ScanJobResponse> {
  return call(groupPath(groupId, 'scan', jobId), (json) => ScanJobResponse.safeParse(json).data, {
    auth,
    passAbort: true,
    signal,
  });
}
