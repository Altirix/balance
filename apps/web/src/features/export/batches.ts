/** The fields of an event that decide if it belongs to an import batch that never committed. */
interface BatchFields {
  readonly type: string;
  readonly entity_id: string;
  readonly batch_id: string | null;
  readonly payload: unknown;
}

/** Batch that a `batch.rolled_back` targets, or null when the payload has none. */
function targetOf(event: BatchFields): string | null {
  const target = (event.payload as { target_batch_id?: unknown } | null)?.target_batch_id;
  return typeof target === 'string' ? target : null;
}

/** IDs of the batches that have an `import.committed` in the list. */
export function committedBatchIds(events: readonly BatchFields[]): ReadonlySet<string> {
  return new Set(events.filter((e) => e.type === 'import.committed').map((e) => e.entity_id));
}

/**
 * Leaves out every event of an import batch that has no `import.committed`: its create events,
 * and a `batch.rolled_back` whose target never committed (an abandoned import). The projection
 * ignores these events anyway, so balances do not change. A file that holds them would still
 * carry hidden events that a restore must not replay (03 Data model 5b). Order is kept.
 */
export function keepCommittedBatches<T extends BatchFields>(events: readonly T[]): T[] {
  const committed = committedBatchIds(events);
  return events.filter((event) => {
    if (event.type === 'batch.rolled_back') {
      const target = targetOf(event);
      return target === null || committed.has(target);
    }
    return event.batch_id === null || committed.has(event.batch_id);
  });
}
