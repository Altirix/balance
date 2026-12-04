import { StoredEvent, type ClientEvent } from '@balance/schema';
import type { ServerFacts } from '../api/client';

/**
 * The stored form of an event that the server confirmed in a create reply. Uses the seq, entity
 * version, and server time that the server sent. Without them (an older server) it falls back to
 * the first version and the client time.
 */
export function confirmedEvent(event: ClientEvent, seq: number, facts?: ServerFacts): StoredEvent {
  return StoredEvent.parse({
    ...event,
    seq: facts?.seq ?? seq,
    entity_version: facts?.entityVersion ?? 1,
    conflict: false,
    server_ts: facts?.serverTs ?? event.client_ts,
  });
}
