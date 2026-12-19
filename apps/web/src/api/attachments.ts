import {
  ATTACHMENT_SHA256_HEADER,
  MAX_ATTACHMENT_BYTES,
  MAX_PDF_ATTACHMENT_BYTES,
} from '@balance/schema';
import {
  API_FILE_TIMEOUT_MS,
  apiFetch,
  ApiError,
  groupPath,
  invalidResponse,
  refusal,
  type GroupAuth,
} from './client';

/** One file to upload: the bytes the pipeline made and the hash it computed. */
export interface UploadInput {
  groupId: string;
  attachmentId: string;
  auth: GroupAuth;
  blob: Blob;
  /** `image/webp` or `image/jpeg`. */
  mime: string;
  sha256: string;
}

/** Uploads one attachment. Resolves for 200 and 201, throws `ApiError` for anything else. */
export type UploadFn = (input: UploadInput, signal?: AbortSignal) => Promise<void>;

/**
 * `PUT /v1/groups/{id}/attachments/{attId}`: the raw file as the body, the hash in a header, the
 * token in `Authorization` (never in the URL). The same file again is a no-op on the server
 * (200), so a retry is safe.
 */
export const uploadAttachment: UploadFn = async (input, signal) => {
  const response = await apiFetch(groupPath(input.groupId, 'attachments', input.attachmentId), {
    method: 'PUT',
    auth: input.auth,
    headers: {
      Accept: 'application/json',
      'Content-Type': input.mime,
      [ATTACHMENT_SHA256_HEADER]: input.sha256,
    },
    body: input.blob,
    timeoutMs: API_FILE_TIMEOUT_MS,
    ...(signal ? { signal } : {}),
  });
  if (response.status !== 200 && response.status !== 201) throw await refusal(response);
  // The body is the stored file facts. Nothing in it is needed, but a broken body is no success.
  await response.json().catch(() => invalidResponse(response.status));
};

/** Downloads one attachment as a blob. Throws `ApiError` (404 when the file is not there). */
export type DownloadFn = (
  groupId: string,
  attachmentId: string,
  auth: GroupAuth,
  signal?: AbortSignal,
) => Promise<Blob>;

/** Largest file of any attachment type: a longer download is not an attachment. */
const MAX_DOWNLOAD_BYTES = Math.max(MAX_ATTACHMENT_BYTES, MAX_PDF_ATTACHMENT_BYTES);

/**
 * The body of a download as a blob of the type the server gave, read up to `max` bytes. A longer
 * body (by its `Content-Length`, or as it streams) stops the read and throws a `response` error,
 * so a broken or hostile server cannot fill the memory with one photo.
 */
async function readCapped(response: Response, max: number): Promise<Blob> {
  const type = response.headers.get('Content-Type') ?? '';
  if (Number(response.headers.get('Content-Length') ?? 0) > max) {
    await response.body?.cancel().catch(() => undefined);
    invalidResponse(response.status);
  }
  const chunks: BlobPart[] = [];
  const reader = response.body?.getReader();
  let total = 0;
  try {
    for (let part = await reader?.read(); part?.done === false; part = await reader?.read()) {
      total += part.value.length;
      if (total > max) break;
      chunks.push(part.value);
    }
  } catch {
    throw new ApiError('network', 0, 'network');
  }
  if (total > max) {
    await reader?.cancel().catch(() => undefined);
    invalidResponse(response.status);
  }
  return new Blob(chunks, { type });
}

/**
 * `GET /v1/groups/{id}/attachments/{attId}` with headers (never a token in the URL).
 * `cache: 'no-store'` keeps the photo out of the HTTP cache of the browser, which "Leave group"
 * cannot clear (S6). The app keeps its own copy in IndexedDB. The caller checks the type, size
 * and hash against the event; a body over the largest attachment size is not read at all.
 */
export const downloadAttachment: DownloadFn = async (groupId, attachmentId, auth, signal) => {
  const response = await apiFetch(groupPath(groupId, 'attachments', attachmentId), {
    method: 'GET',
    auth,
    cache: 'no-store',
    timeoutMs: API_FILE_TIMEOUT_MS,
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) throw await refusal(response);
  return readCapped(response, MAX_DOWNLOAD_BYTES);
};
