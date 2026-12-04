import { API_BASE_URL, API_PREFIX } from '../config';
import { ApiError, authHeaders, errorCode, type GroupAuth } from './client';
import { readEventStream, type StreamMessage } from './sse';

export type { StreamMessage } from './sse';

/** Content type of the group stream. */
const EVENT_STREAM = 'text/event-stream';

function retryAfter(response: Response): number | null {
  const raw = response.headers.get('Retry-After');
  return raw !== null && /^\d{1,6}$/.test(raw) ? Number(raw) : null;
}

/**
 * `GET /v1/groups/{id}/stream` (D08, M3-06). Opens the live update stream of a group and returns
 * its messages. It uses `fetch` with a stream reader, not `EventSource`, because the token and
 * the PIN grant go in headers and never in the URL. The stream holds head seqs only: the caller
 * pulls the events.
 *
 * Throws `ApiError` like the other calls: `network` when there is no answer, `http` for a refusal
 * (401, 403 `pin_required`, 429 with `retryAfterSeconds`), `response` for a reply that is not an
 * event stream. The returned messages end when the server closes the stream and throw when the
 * connection breaks or `signal` aborts.
 */
export async function openGroupStream(
  groupId: string,
  auth: GroupAuth,
  signal: AbortSignal,
): Promise<AsyncIterable<StreamMessage>> {
  let response: Response;
  try {
    response = await fetch(
      `${API_BASE_URL}${API_PREFIX}/groups/${encodeURIComponent(groupId)}/stream`,
      {
        method: 'GET',
        headers: { Accept: EVENT_STREAM, ...authHeaders(auth) },
        // The browser HTTP cache and the service worker never keep the stream.
        cache: 'no-store',
        signal,
      },
    );
  } catch {
    throw new ApiError('network', 0, 'network');
  }
  if (!response.ok) {
    let json: unknown;
    try {
      json = await response.json();
    } catch {
      json = undefined;
    }
    throw new ApiError('http', response.status, errorCode(json), retryAfter(response));
  }
  const type = response.headers.get('Content-Type') ?? '';
  if (!type.startsWith(EVENT_STREAM) || response.body === null) {
    await response.body?.cancel().catch(() => {});
    throw new ApiError('response', response.status, 'invalid_response');
  }
  return readEventStream(response.body);
}
