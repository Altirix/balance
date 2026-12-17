import { newId } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import { buildActivity, entriesIn, type LooseEvent } from '../src/features/activity/build';
import type { OutboxRow } from '../src/db/schema';
import { LogBuilder } from './activity-seed';

/** A group, and a batch with one member and one expense. The commit is not added. */
function openBatch() {
  const log = new LogBuilder();
  log.createGroup();
  const batch = newId();
  const eve = newId();
  log.add({
    type: 'member.added',
    entity_type: 'member',
    entity_id: eve,
    batch,
    payload: {
      name: 'Eve',
      periods: [{ join_date: '2025-11-01', leave_date: null }],
      payment_handles: [],
    },
  });
  log.ids.Eve = eve;
  log.add({
    type: 'expense.created',
    entity_type: 'expense',
    entity_id: newId(),
    batch,
    payload: log.expensePayload('Old rent', 80000, 'Eve', ['Ana', 'Eve'], 40000),
  });
  return { log, batch };
}

function commit(log: LogBuilder, batch: string) {
  return log.add({
    type: 'import.committed',
    entity_type: 'batch',
    entity_id: batch,
    base_version: 0,
    payload: { source: 'splitwise', file_sha256: 'b'.repeat(64), event_count: 2 },
  });
}

function feed(log: LogBuilder, outbox: OutboxRow[] = []): string[] {
  const model = buildActivity({
    groupId: log.groupId,
    events: log.events as unknown as LooseEvent[],
    outbox,
  });
  return entriesIn(model, 'all').map((e) => e.sentence);
}

describe('activity feed and import batches', () => {
  it('shows nothing for a batch whose commit is not in the state', () => {
    const { log } = openBatch();
    const sentences = feed(log);
    expect(sentences).toEqual(['Ana created the group Flat 12']);
  });

  it('shows the import once the commit is in the log, as one row', () => {
    const { log, batch } = openBatch();
    commit(log, batch);
    const sentences = feed(log);
    expect(sentences.filter((s) => s === 'Ana imported 1 expense from Splitwise')).toHaveLength(1);
    expect(sentences).toHaveLength(2);
  });

  it('shows the import when the commit waits in the outbox and applies', () => {
    const { log, batch } = openBatch();
    const stored = commit(log, batch);
    log.events.pop();
    const row: OutboxRow = {
      id: stored.id,
      group_id: log.groupId,
      local_order: 1,
      state: 'pending',
      error: null,
      event: stored as never,
    };
    expect(feed(log, [row])).toContain('Ana imported 1 expense from Splitwise');
  });

  it('shows a rolled back open batch as one cancelled import, not as an undone import', () => {
    const { log, batch } = openBatch();
    log.add({
      type: 'batch.rolled_back',
      entity_type: 'batch',
      entity_id: batch,
      base_version: 0,
      payload: { target_batch_id: batch },
    });
    const sentences = feed(log);
    expect(sentences).toEqual(['Ana cancelled an import', 'Ana created the group Flat 12']);
  });

  it('still shows a committed batch that was rolled back as an undone import', () => {
    const { log, batch } = openBatch();
    commit(log, batch);
    log.add({
      type: 'batch.rolled_back',
      entity_type: 'batch',
      entity_id: batch,
      payload: { target_batch_id: batch },
    });
    const sentences = feed(log);
    expect(sentences).toContain('Ana imported 1 expense from Splitwise');
    expect(sentences).toContain('Ana rolled back an import');
    expect(sentences).not.toContain('Ana cancelled an import');
  });

  it('offers no undo for a batch that is not committed', () => {
    const { log, batch } = openBatch();
    log.add({
      type: 'batch.rolled_back',
      entity_type: 'batch',
      entity_id: batch,
      base_version: 0,
      payload: { target_batch_id: batch },
    });
    const model = buildActivity({
      groupId: log.groupId,
      events: log.events as unknown as LooseEvent[],
      outbox: [],
    });
    expect(model.entries.every((e) => e.undo === null)).toBe(true);
  });
});
