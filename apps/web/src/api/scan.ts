import {
  ScanJobCreatedResponse,
  ScanJobResponse,
  ScanStatusResponse,
  SCAN_PHOTO_FIELD,
  type ScanImageMime,
} from '@balance/schema';
import { API_BASE_URL, API_PREFIX } from '../config';
import { ApiError, authHeaders, errorCode, send, type GroupAuth } from './client';

/** Seconds from a `Retry-After` header (the number form only), or null. */
function retryAfter(response: Response): number | null {
  const raw = response.headers.get('Retry-After');
  if (raw === null || !/^\d{1,6}$/.test(raw.trim())) return null;
  return Number(raw);
}

async function errorOf(response: Response): Promise<ApiError> {
  let json: unknown;
  try {
    json = await response.json();
  } catch {
    json = undefined;
  }
  return new ApiError('http', response.status, errorCode(json), retryAfter(response));
}

function groupPath(groupId: string): string {
  return `${API_BASE_URL}${API_PREFIX}/groups/${encodeURIComponent(groupId)}/scan`;
}

/**
 * `GET /v1/scan/status`: does this server scan, and with which limits. No token. Throws
 * `ApiError` when there is no answer or the answer is not the expected shape.
 */
export async function getScanStatus(signal?: AbortSignal): Promise<ScanStatusResponse> {
  const { status, ok, json } = await send('/scan/status', signal ? { signal } : {});
  if (!ok) throw new ApiError('http', status, errorCode(json));
  const parsed = ScanStatusResponse.safeParse(json);
  if (!parsed.success) throw new ApiError('response', status, 'invalid_response');
  return parsed.data;
}

/** The image to send: the bytes the pipeline made and their type. */
export interface ScanUpload {
  blob: Blob;
  mime: ScanImageMime;
}

/**
 * The request of one scan. One photo: the raw image with its type, as before. Several photos: one
 * multipart form with a part named `photo` for each, in receipt order (top first), each with its
 * own image type. The browser writes the multipart `Content-Type` with its boundary, so it is not
 * set here.
 */
function uploadRequest(
  uploads: readonly ScanUpload[],
): { headers: Record<string, string>; body: BodyInit } {
  const [only] = uploads;
  if (uploads.length === 1 && only !== undefined) {
    return { headers: { 'Content-Type': only.mime }, body: only.blob };
  }
  const form = new FormData();
  uploads.forEach((upload, i) => {
    const part = new Blob([upload.blob], { type: upload.mime });
    form.append(SCAN_PHOTO_FIELD, part, `photo-${i + 1}`);
  });
  return { headers: {}, body: form };
}

/**
 * `POST /v1/groups/{id}/scan`: one image as the raw body, or several photos of one receipt as a
 * multipart form. The token and the PIN grant go in headers (never in the URL). Answers with the
 * job ID. A refusal throws `ApiError` with the code and the `Retry-After` seconds (quota, busy).
 */
export async function startScan(
  groupId: string,
  auth: GroupAuth,
  upload: ScanUpload | readonly ScanUpload[],
  signal?: AbortSignal,
): Promise<ScanJobCreatedResponse> {
  const request = uploadRequest('blob' in upload ? [upload] : upload);
  const init: RequestInit = {
    method: 'POST',
    headers: { ...authHeaders(auth), Accept: 'application/json', ...request.headers },
    body: request.body,
    cache: 'no-store',
  };
  if (signal) init.signal = signal;
  let response: Response;
  try {
    response = await fetch(groupPath(groupId), init);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError('network', 0, 'network');
  }
  if (response.status !== 202) throw await errorOf(response);
  let json: unknown;
  try {
    json = await response.json();
  } catch {
    json = undefined;
  }
  const parsed = ScanJobCreatedResponse.safeParse(json);
  if (!parsed.success) throw new ApiError('response', response.status, 'invalid_response');
  return parsed.data;
}

/**
 * `GET /v1/groups/{id}/scan/{jobId}`: the state of a job. A `done` or `failed` job answers only
 * once: the server deletes it at the first read, so a second read gives 404.
 */
export async function readScanJob(
  groupId: string,
  auth: GroupAuth,
  jobId: string,
  signal?: AbortSignal,
): Promise<ScanJobResponse> {
  const init: RequestInit = {
    method: 'GET',
    headers: { ...authHeaders(auth), Accept: 'application/json' },
    cache: 'no-store',
  };
  if (signal) init.signal = signal;
  let response: Response;
  try {
    response = await fetch(`${groupPath(groupId)}/${encodeURIComponent(jobId)}`, init);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError('network', 0, 'network');
  }
  if (!response.ok) throw await errorOf(response);
  let json: unknown;
  try {
    json = await response.json();
  } catch {
    json = undefined;
  }
  const parsed = ScanJobResponse.safeParse(json);
  if (!parsed.success) throw new ApiError('response', response.status, 'invalid_response');
  return parsed.data;
}
