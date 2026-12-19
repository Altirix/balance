import {
  ATTACHMENT_SHA256_HEADER,
  MAX_ATTACHMENT_BYTES,
  MAX_PDF_ATTACHMENT_BYTES,
} from '@balance/schema';
import {
  API_FILE_TIMEOUT_MS,
  apiFetch,
  ApiError,
  call,
  groupPath,
  invalidResponse,
  refusal,
  type GroupAuth,
} from './client';

/** The bytes the pipeline made (`image/webp` or `image/jpeg`) and their hash. */
export interface UploadInput {
  groupId: string;
  attachmentId: string;
  auth: GroupAuth;
  blob: Blob;
  mime: string;
  sha256: string;
}

/** Resolves for 200 and 201, throws `ApiError` for anything else. */
export type UploadFn = (input: UploadInput, signal?: AbortSignal) => Promise<void>;

/**
 * `PUT /v1/groups/{id}/attachments/{attId}`: the raw file, its hash in a header. The same file
 * again is a no-op on the server (200), so a retry is safe. The reply is not needed, but a broken
 * one is no success.
 */
export const uploadAttachment: UploadFn = async (input, signal) => {
  await call(
    groupPath(input.groupId, 'attachments', input.attachmentId),
    (json) => (json === undefined ? undefined : true),
    {
      method: 'PUT',
      auth: input.auth,
      headers: { 'Content-Type': input.mime, [ATTACHMENT_SHA256_HEADER]: input.sha256 },
      raw: input.blob,
      cache: 'default',
      timeoutMs: API_FILE_TIMEOUT_MS,
      signal,
      ok: (status) => status === 200 || status === 201,
    },
  );
};

/** Throws `ApiError` (404 when the file is not there). */
export type DownloadFn = (
  groupId: string,
  attachmentId: string,
  auth: GroupAuth,
  signal?: AbortSignal,
) => Promise<Blob>;

const MAX_DOWNLOAD_BYTES = Math.max(MAX_ATTACHMENT_BYTES, MAX_PDF_ATTACHMENT_BYTES);

/** Reads at most `max` bytes, so a broken or hostile server cannot fill the memory. */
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
 * `no-store` keeps the photo out of the browser HTTP cache, which "Leave group" cannot clear (S6).
 * The caller checks the type, size and hash against the event.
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
