import { everyExpense, computeBalances, project } from '@balance/core';
import { ExportFile, newId, type StoredEvent } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  buildExportFile,
  buildExportResult,
  keepCommittedBatches,
  toExportEvent,
} from '../src/features/export';
import { planNewGroup, prepareFile, prepareImport } from '../src/features/import';
import { world, type World } from './world';

const NOW = new Date('2026-12-05T10:00:00.000Z');
const DEVICE = 'device-of-restore';

interface Built {
  readonly log: World<string>;
  readonly ana: string;
  readonly ben: string;
  /** Batch that committed. */
  readonly committed: string;
  /** Batch that was cancelled with `batch.rolled_back` before any commit. */
  readonly cancelled: string;
  /** Batch that is still open. */
  readonly open: string;
  /** IDs of every event of the cancelled and the open batch. */
  readonly hidden: ReadonlySet<string>;
}

/** A group with one committed batch, one cancelled open batch, and one batch that is still open. */
function build(): Built {
  const log = world({ name: 'Flat', members: ['Ana', 'Ben'] });
  const ana = log.id('Ana');
  const ben = log.id('Ben');
  log.expense({
    title: 'Rent',
    amount: 5000,
    payers: { [ana]: 5000 },
    shares: { [ana]: 2500, [ben]: 2500 },
  });

  const committed = newId();
  log.expense({
    title: 'Old trip',
    amount: 2400,
    payers: { [ben]: 2400 },
    shares: { [ana]: 1200, [ben]: 1200 },
    batchId: committed,
  });
  log.add(
    committed,
    'import.committed',
    'batch',
    { source: 'splitwise', file_sha256: 'c'.repeat(64), event_count: 1 },
    { batchId: committed },
  );

  const hidden = new Set<string>();
  const cancelled = newId();
  const first = log.expense({
    title: 'Never shown',
    amount: 900,
    payers: { [ana]: 900 },
    shares: { [ana]: 450, [ben]: 450 },
    batchId: cancelled,
  }).last.entity_id;
  hidden.add(log.events.find((e) => e.entity_id === first)?.id as string);
  hidden.add(log.add(cancelled, 'batch.rolled_back', 'batch', { target_batch_id: cancelled }).id);

  const open = newId();
  const second = log.expense({
    title: 'Still arriving',
    amount: 700,
    payers: { [ben]: 700 },
    shares: { [ana]: 350, [ben]: 350 },
    batchId: open,
  }).last.entity_id;
  hidden.add(log.events.find((e) => e.entity_id === second)?.id as string);

  log.expense({
    title: 'Lunch',
    amount: 1000,
    payers: { [ana]: 1000 },
    shares: { [ana]: 500, [ben]: 500 },
  });
  return { log, ana, ben, committed, cancelled, open, hidden };
}

describe('JSON export and batches without a commit', () => {
  it('leaves out the events of open and cancelled batches, and keeps the committed one', () => {
    const b = build();
    const file = buildExportFile({ confirmed: b.log.events, pending: [], now: NOW });
    const ids = new Set<string>(file.events.map((e) => e.id));
    for (const id of b.hidden) expect(ids.has(id)).toBe(false);
    expect(file.events.some((e) => e.type === 'batch.rolled_back')).toBe(false);
    expect(file.events.filter((e) => e.type === 'import.committed')).toHaveLength(1);
    expect(file.events.filter((e) => e.batch_id === b.committed)).toHaveLength(2);
    expect(file.events).toHaveLength(b.log.events.length - b.hidden.size);
    expect(file.attachments.count).toBe(0);
  });

  it('keeps the balances of the file equal to the balances of the log', () => {
    const b = build();
    const result = buildExportResult({ confirmed: b.log.events, pending: [], now: NOW });
    const shown = computeBalances(everyExpense(project(b.log.events, b.log.groupId)));
    expect(new Map(result.file.balances.map((x) => [x.member_id, x.amount]))).toEqual(shown);
    // The file replays to the same balances without the left out events.
    const replay = computeBalances(
      everyExpense(
        project(
          b.log.events.filter((e) => !b.hidden.has(e.id)).map((e, i) => ({ ...e, seq: i + 1 })),
          b.log.groupId,
        ),
      ),
    );
    expect(replay).toEqual(shown);
  });

  it('leaves out batch events that wait in the outbox before their commit', () => {
    const b = build();
    const waiting = b.log.events.filter((e) => b.hidden.has(e.id)).map((e) => ({ ...e }));
    const result = buildExportResult({
      confirmed: b.log.events
        .filter((e) => !b.hidden.has(e.id))
        .map((e, i) => ({ ...e, seq: i + 1 })),
      pending: waiting as never,
      now: NOW,
    });
    for (const id of b.hidden) expect(result.file.events.some((e) => e.id === id)).toBe(false);
  });

  it('gives a file that restores with the right counts', () => {
    const b = build();
    const file = buildExportFile({ confirmed: b.log.events, pending: [], now: NOW });
    const text = JSON.stringify(file);
    const prepared = prepareImport(text, DEVICE);
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(prepared.preview.eventCount).toBe(file.events.length);
    expect(prepared.preview.expenseCount).toBe(3);
    expect(prepared.replay.some((e) => e.type === 'batch.rolled_back')).toBe(false);
  });
});

describe('restore from an older file that holds such batches', () => {
  /** A file as the old builder wrote it: every event of the log, hidden ones too. */
  function oldFile(b: Built): ExportFile {
    const clean = buildExportFile({ confirmed: b.log.events, pending: [], now: NOW });
    return ExportFile.parse({ ...clean, events: b.log.events.map(toExportEvent) });
  }

  it('drops the events of batches with no commit, and counts the rest', () => {
    const b = build();
    const file = oldFile(b);
    expect(file.events).toHaveLength(b.log.events.length);
    const prepared = prepareFile(file, DEVICE);
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    const all = [...prepared.create, ...prepared.replay];
    for (const id of b.hidden) expect(all.some((e) => e.id === id)).toBe(false);
    expect(prepared.preview.eventCount).toBe(b.log.events.length - b.hidden.size);
    expect(prepared.preview.expenseCount).toBe(3);
    expect(prepared.preview.balances.map((x) => x.amount).sort()).toEqual(
      file.balances.map((x) => x.amount).sort(),
    );
  });

  it('plans a new group whose events never mention the left out batches', () => {
    const b = build();
    const prepared = prepareFile(oldFile(b), DEVICE);
    if (!prepared.ok) throw new Error('refused');
    const plan = planNewGroup(prepared, newId());
    expect(plan.replay.some((e) => e.type === 'batch.rolled_back')).toBe(false);
    expect(plan.replay.filter((e) => e.type === 'import.committed')).toHaveLength(1);
    const members = [...plan.create, ...plan.replay].filter((e) => e.type === 'member.added');
    expect(members).toHaveLength(2);
  });
});

describe('keepCommittedBatches', () => {
  it('keeps every event of a log with no batches, in order', () => {
    const log = world({ name: 'Flat', members: ['Ana'] });
    const kept = keepCommittedBatches(log.events as StoredEvent[]);
    expect(kept.map((e) => e.id)).toEqual(log.events.map((e) => e.id));
  });
});
