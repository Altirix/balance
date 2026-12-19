import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb } from '../src/db/schema';
import { defaultSyncRound } from '../src/features/export';
import {
  clearJob,
  closeOpenBatch,
  foreignOpenBatches,
  ImportProvider,
  loadForeignOpenBatches,
  useImportSession,
} from '../src/features/import';
import { loadOutbox, loadState } from '../src/group/local';
import { en } from '../src/i18n/en';
import { OpenBatchNotice } from '../src/screens/import/OpenBatchNotice';
import { resetAll } from './helpers';
import type { ProjectionState } from '@balance/core';
import type { ReactNode } from 'react';
import { fixtureText, planOf, seedWorld } from './import-support';

/** The import session of the screen around a notice, as the import screen gives it. */
function WithImport(props: {
  groupId: string;
  memberId: string;
  state: ProjectionState;
  children: ReactNode;
}) {
  const { groupId, memberId, state } = props;
  const value = useImportSession({ groupId, memberId, currency: 'GBP', state });
  return <ImportProvider value={value}>{props.children}</ImportProvider>;
}

const s = en.splitwise.openBatch;

beforeEach(resetAll);
afterEach(() => {
  vi.unstubAllGlobals();
});

/** The server holds the batch events of Ana's device but never gets the commit event. */
async function openBatchOnServer() {
  const w = await seedWorld();
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) =>
    w.server.fetch(input, init),
  );
  const plan = await planOf(w, fixtureText('payments'));
  const commit = plan.events[plan.events.length - 1];
  w.server.rejectWhen = (e) => (e.id === commit?.id ? 'INVARIANT_VIOLATION' : null);
  const { startImport } = await import('../src/features/import');
  await startImport(plan);
  w.server.rejectWhen = null;
  // The refused commit leaves the outbox, and the job this device, as if they never came from it.
  await getDb().outbox.clear();
  await clearJob(w.groupId);
  return { w, plan };
}

describe('open batches of other devices', () => {
  it('lists a batch without commit that this device did not start, with who and when', async () => {
    const { w, plan } = await openBatchOnServer();
    await defaultSyncRound(w.groupId, getDb());
    const state = await loadState(w.groupId);
    // The importing device itself sees nothing.
    expect(foreignOpenBatches(state, w.deviceId)).toEqual([]);
    const found = await loadForeignOpenBatches(w.groupId, state, 'another-device');
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ batchId: plan.batchId, authorMemberId: w.ana });
    expect(found[0]?.startedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(found[0]?.events).toBe(plan.events.length - 1);
  });

  it('closeOpenBatch queues batch.rolled_back with base_version 0, and the batch closes', async () => {
    const { w, plan } = await openBatchOnServer();
    await defaultSyncRound(w.groupId, getDb());
    expect(await closeOpenBatch(w.groupId, plan.batchId, w.ben)).toBe(true);
    const queued = (await loadOutbox(w.groupId)).map((r) => r.event);
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({
      type: 'batch.rolled_back',
      base_version: 0,
      entity_id: plan.batchId,
      payload: { target_batch_id: plan.batchId },
    });
    expect(foreignOpenBatches(await loadState(w.groupId), 'another-device')).toEqual([]);
    // A second close has nothing to close.
    expect(await closeOpenBatch(w.groupId, plan.batchId, w.ben)).toBe(false);
  });

  it('notice names the starter, asks to confirm, then sends the rollback', async () => {
    const { w, plan } = await openBatchOnServer();
    await defaultSyncRound(w.groupId, getDb());
    const state = await loadState(w.groupId);
    const user = userEvent.setup();
    render(
      <WithImport groupId={w.groupId} memberId={w.ben} state={state}>
        <OpenBatchNotice state={state} deviceId="another-device" timeZone="Europe/London" />
      </WithImport>,
    );
    const notice = await screen.findByTestId('open-batch');
    expect(notice).toHaveTextContent('Ana started an import');
    await user.click(screen.getByRole('button', { name: s.close }));
    // Nothing is sent before the confirm.
    expect(await loadOutbox(w.groupId)).toEqual([]);
    expect(screen.getByText(s.confirmTitle)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: en.common.keepIt }));
    expect(screen.queryByText(s.confirmTitle)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: s.close }));
    await user.click(screen.getByRole('button', { name: s.confirm }));
    await waitFor(async () => expect(await loadOutbox(w.groupId)).toHaveLength(1));
    expect((await loadOutbox(w.groupId))[0]?.event).toMatchObject({
      type: 'batch.rolled_back',
      base_version: 0,
      payload: { target_batch_id: plan.batchId },
    });
  });

  it('shows nothing when no batch is open', async () => {
    const w = await seedWorld();
    render(
      <WithImport groupId={w.groupId} memberId={w.ana} state={await loadState(w.groupId)}>
        <OpenBatchNotice
          state={await loadState(w.groupId)}
          deviceId="another-device"
          timeZone="Europe/London"
        />
      </WithImport>,
    );
    expect(screen.queryByTestId('open-batch')).not.toBeInTheDocument();
  });
});
