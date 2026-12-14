import {
  ScanJobCreatedResponse,
  ScanJobResponse,
  ScanStatusResponse,
  SCAN_PHOTO_FIELD,
  type ScanImageMime,
} from '@balance/schema';
import {
  apiFetch,
  call,
  groupPath,
  invalidResponse,
  readJson,
  refusal,
  type CallInit,
  type GroupAuth,
} from './client';

/** `GET /v1/scan/status`: does this server scan, and with which limits. No token. */
export const getScanStatus = (signal?: AbortSignal) =>
  call('/scan/status', (json) => ScanStatusResponse.safeParse(json).data, { signal });

/** The image to send: the bytes the pipeline made and their type. */
export interface ScanUpload {
  blob: Blob;
  mime: ScanImageMime;
}

/**
 * The body of one scan. One photo: the raw image with its type. Several photos: one multipart
 * form with a part named `photo` for each, in receipt order (top first). The browser writes the
 * multipart `Content-Type` with its boundary, so it is not set here.
 */
function uploadBody(uploads: readonly ScanUpload[]): Pick<CallInit, 'headers' | 'body'> {
  const [only] = uploads;
  if (uploads.length === 1 && only !== undefined) {
    return { headers: { 'Content-Type': only.mime }, body: only.blob };
  }
  const form = new FormData();
  uploads.forEach((upload, i) => {
    form.append(SCAN_PHOTO_FIELD, new Blob([upload.blob], { type: upload.mime }), `photo-${i + 1}`);
  });
  return { body: form };
}

/**
 * One scan call with the token and PIN grant in headers (never in the URL). An abort rejects with
 * the `AbortError`. A refusal throws `ApiError` with the code and the `Retry-After` seconds.
 */
async function scanCall<T>(
  path: string,
  init: CallInit,
  expect: (status: number) => boolean,
  parse: (json: unknown) => T | undefined,
): Promise<T> {
  const response = await apiFetch(path, { ...init, cache: 'no-store', passAbort: true });
  if (!expect(response.status)) throw await refusal(response);
  return parse(await readJson(response)) ?? invalidResponse(response.status);
}

/**
 * `POST /v1/groups/{id}/scan`: one image as the raw body, or several photos of one receipt as a
 * multipart form. Answers 202 with the job ID.
 */
export function startScan(
  groupId: string,
  auth: GroupAuth,
  upload: ScanUpload | readonly ScanUpload[],
  signal?: AbortSignal,
): Promise<ScanJobCreatedResponse> {
  const { headers, body } = uploadBody('blob' in upload ? [upload] : upload);
  return scanCall(
    groupPath(groupId, 'scan'),
    {
      method: 'POST',
      auth,
      headers: { Accept: 'application/json', ...headers },
      body,
      ...(signal ? { signal } : {}),
    },
    (status) => status === 202,
    (json) => ScanJobCreatedResponse.safeParse(json).data,
  );
}

/**
 * `GET /v1/groups/{id}/scan/{jobId}`: the state of a job. A `done` or `failed` job answers only
 * once: the server deletes it at the first read, so a second read gives 404.
 */
export function readScanJob(
  groupId: string,
  auth: GroupAuth,
  jobId: string,
  signal?: AbortSignal,
): Promise<ScanJobResponse> {
  return scanCall(
    groupPath(groupId, 'scan', jobId),
    { method: 'GET', auth, headers: { Accept: 'application/json' }, ...(signal ? { signal } : {}) },
    (status) => status >= 200 && status < 300,
    (json) => ScanJobResponse.safeParse(json).data,
  );
}
