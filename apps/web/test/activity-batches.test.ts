import { newId } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import { buildActivity, type LooseEvent } from '../src/features/activity/build';
import { activityQueryContext, searchActivity } from '../src/features/activity/search';
import type { OutboxRow } from '../src/db/store';
import { world, type World } from './world';

/** A group, and a batch with one member and one expense. The commit is not added. */
function openBatch() {
  const log = world({ on: '2025-11-20' });
  const batch = newId();
  log.member('Eve', { joined: '2025-11-01', batchId: batch }).id('Eve');
  log.add(
    newId(),
    'expense.created',
    'expense',
    log.expensePayload({ title: 'Old rent', amount: 80000, paidBy: 'Eve', split: ['Ana', 'Eve'] }),
    { batchId: batch },
  );
  return { log, batch };
}

function commit(log: World<string>, batch: string) {
  return log.add(
    batch,
    'import.committed',
    'batch',
    { source: 'splitwise', file_sha256: 'b'.repeat(64), event_count: 2 },
    { base: 0 },
  );
}

function feed(log: World<string>, outbox: OutboxRow[] = []): string[] {
  const model = buildActivity({
    groupId: log.groupId,
    events: log.events as unknown as LooseEvent[],
    outbox,
  });
  return searchActivity(model, '', activityQueryContext(model, '')).map((e) => e.sentence);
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
    log.add(batch, 'batch.rolled_back', 'batch', { target_batch_id: batch }, { base: 0 });
    const sentences = feed(log);
    expect(sentences).toEqual(['Ana cancelled an import', 'Ana created the group Flat 12']);
  });

  it('still shows a committed batch that was rolled back as an undone import', () => {
    const { log, batch } = openBatch();
    commit(log, batch);
    log.add(batch, 'batch.rolled_back', 'batch', { target_batch_id: batch });
    const sentences = feed(log);
    expect(sentences).toContain('Ana imported 1 expense from Splitwise');
    expect(sentences).toContain('Ana rolled back an import');
    expect(sentences).not.toContain('Ana cancelled an import');
  });

  it('offers no undo for a batch that is not committed', () => {
    const { log, batch } = openBatch();
    log.add(batch, 'batch.rolled_back', 'batch', { target_batch_id: batch }, { base: 0 });
    const model = buildActivity({
      groupId: log.groupId,
      events: log.events as unknown as LooseEvent[],
      outbox: [],
    });
    expect(model.entries.every((e) => e.undo === null)).toBe(true);
  });
});
