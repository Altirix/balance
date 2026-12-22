import { newId, type StoredEvent } from '@balance/schema';
import {
  emptyState,
  ProjectionBuilder,
  ProjectionError,
  stampEvent,
  type ProjectionState,
} from '../../src/index';
import { toClientEvent } from './builders';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const SERVER_TS = '2026-01-02T00:00:00.000Z';

/** Adds an event as the server does. Null when the fold refuses it. */
export function append(builder: ProjectionBuilder, event: StoredEvent): StoredEvent | null {
  const seq = builder.state.lastSeq + 1;
  try {
    const stored = stampEvent(builder.state, toClientEvent(event), { seq, serverTs: SERVER_TS });
    builder.apply(stored);
    return stored;
  } catch (error) {
    if (error instanceof ProjectionError) return null;
    throw error;
  }
}

/** What a group has one of, or few: the server caps members and categories. Batches grow instead. */
const FEW: readonly string[] = ['group', 'member', 'category', 'batch'];
const isShared = (event: StoredEvent) => FEW.includes(event.entity_type);

/**
 * A log with everything in `log` that a group can have many of, `times` over: each expense,
 * payment, preset, comment and so on, with the edits, refunds and undos of each copy, and each
 * import batch with `times` as many entries. What only fits once (a second budget for one
 * category) is left out. `onEvent` gets the state after each event of `log` and its copies.
 */
export function scaledLog(
  log: readonly StoredEvent[],
  times: number,
  onEvent: (event: StoredEvent, state: ProjectionState) => void = () => {},
): StoredEvent[] {
  const builder = new ProjectionBuilder(emptyState(log[0]?.group_id ?? null));
  const events: StoredEvent[] = [];
  const copies = Array.from({ length: times }, () => new Map<string, string>());
  for (const event of log) {
    for (const ids of isShared(event) ? copies.slice(0, 1) : copies) {
      let copy = event;
      if (ids !== copies[0]) {
        if (!ids.has(event.entity_id)) ids.set(event.entity_id, newId());
        ids.set(event.id, newId());
        const text = JSON.stringify(event).replace(UUID, (id) => ids.get(id) ?? id);
        copy = JSON.parse(text) as StoredEvent;
      }
      if (copy.type === 'import.committed') {
        const staged = events.filter((e) => String(e.batch_id) === copy.entity_id).length;
        copy = { ...copy, payload: { ...copy.payload, event_count: staged } };
      }
      const stored = append(builder, copy);
      if (stored !== null) events.push(stored);
    }
    onEvent(event, builder.finish());
  }
  return events;
}
