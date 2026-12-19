import { apiFetch, groupPath, invalidResponse, refusal, type GroupAuth } from './client';
import { readEventStream, type StreamMessage } from './sse';

export type { StreamMessage } from './sse';

const EVENT_STREAM = 'text/event-stream';

/**
 * `GET /v1/groups/{id}/stream` (D08) through `fetch`, not `EventSource`, so the token and grant go
 * in headers, never in the URL. It holds head seqs only: the caller pulls the events.
 */
export async function openGroupStream(
  groupId: string,
  auth: GroupAuth,
  signal: AbortSignal,
): Promise<AsyncIterable<StreamMessage>> {
  const response = await apiFetch(groupPath(groupId, 'stream'), {
    method: 'GET',
    auth,
    headers: { Accept: EVENT_STREAM },
    cache: 'no-store',
    signal,
    // The stream stays open; the engine's own watchdog ends a silent one.
    timeoutMs: null,
  });
  if (!response.ok) throw await refusal(response);
  const type = response.headers.get('Content-Type') ?? '';
  if (!type.startsWith(EVENT_STREAM) || response.body === null) {
    await response.body?.cancel().catch(() => {});
    invalidResponse(response.status);
  }
  return readEventStream(response.body);
}
