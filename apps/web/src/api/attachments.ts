import { ATTACHMENT_SHA256_HEADER } from '@balance/schema';
import { apiFetch, ApiError, groupPath, invalidResponse, refusal, type GroupAuth } from './client';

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

/**
 * `GET /v1/groups/{id}/attachments/{attId}` with headers (never a token in the URL).
 * `cache: 'no-store'` keeps the photo out of the HTTP cache of the browser, which "Leave group"
 * cannot clear (S6). The app keeps its own copy in IndexedDB.
 */
export const downloadAttachment: DownloadFn = async (groupId, attachmentId, auth, signal) => {
  const response = await apiFetch(groupPath(groupId, 'attachments', attachmentId), {
    method: 'GET',
    auth,
    cache: 'no-store',
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) throw await refusal(response);
  return response.blob().catch(() => {
    throw new ApiError('network', 0, 'network');
  });
};
