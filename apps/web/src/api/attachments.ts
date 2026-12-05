import { ATTACHMENT_SHA256_HEADER, type AttachmentUploadResponse } from '@balance/schema';
import { API_BASE_URL, API_PREFIX } from '../config';
import { ApiError, authHeaders, errorCode, type GroupAuth } from './client';

function pathOf(groupId: string, attachmentId: string): string {
  return `${API_BASE_URL}${API_PREFIX}/groups/${encodeURIComponent(groupId)}/attachments/${encodeURIComponent(attachmentId)}`;
}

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
 * token in `Authorization`. Same file again is a no-op on the server (200), so a retry is safe.
 * The token is never in the URL.
 */
export const uploadAttachment: UploadFn = async (input, signal) => {
  const init: RequestInit = {
    method: 'PUT',
    headers: {
      ...authHeaders(input.auth),
      Accept: 'application/json',
      'Content-Type': input.mime,
      [ATTACHMENT_SHA256_HEADER]: input.sha256,
    },
    body: input.blob,
  };
  if (signal) init.signal = signal;
  let response: Response;
  try {
    response = await fetch(pathOf(input.groupId, input.attachmentId), init);
  } catch {
    throw new ApiError('network', 0, 'network');
  }
  if (response.status !== 200 && response.status !== 201) {
    throw await errorOf(response);
  }
  // The body is the stored file facts. Nothing in it is needed, but a broken body is no success.
  try {
    (await response.json()) as AttachmentUploadResponse;
  } catch {
    throw new ApiError('response', response.status, 'invalid_response');
  }
};

/** Downloads one attachment as a blob. Throws `ApiError` (404 when the file is not there). */
export type DownloadFn = (
  groupId: string,
  attachmentId: string,
  auth: GroupAuth,
  signal?: AbortSignal,
) => Promise<Blob>;

/**
 * `GET /v1/groups/{id}/attachments/{attId}` with headers (never a token in the URL). The app
 * shows the result from a blob URL. `cache: 'no-store'` keeps the photo out of the HTTP cache of
 * the browser, which "Leave group" cannot clear (S6). The app keeps its own copy in IndexedDB.
 */
export const downloadAttachment: DownloadFn = async (groupId, attachmentId, auth, signal) => {
  const init: RequestInit = { method: 'GET', headers: authHeaders(auth), cache: 'no-store' };
  if (signal) init.signal = signal;
  let response: Response;
  try {
    response = await fetch(pathOf(groupId, attachmentId), init);
  } catch {
    throw new ApiError('network', 0, 'network');
  }
  if (!response.ok) throw await errorOf(response);
  try {
    return await response.blob();
  } catch {
    throw new ApiError('network', 0, 'network');
  }
};
