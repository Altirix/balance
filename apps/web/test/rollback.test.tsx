import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computeBalances, undoTarget, type ProjectionState } from '@balance/core';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { getDb } from '../src/db/schema';
import { buildActivity, type LooseEvent } from '../src/features/activity';
import { prepareRollback, prepareRestoreOther } from '../src/features/activity/rollback';
import { loadState } from '../src/group/local';
import { en } from '../src/i18n/en';
import { SyncNotices } from '../src/sync/SyncNotices';
import { LogBuilder } from './activity-seed';
import { entriesOf, entryOf as rowOf } from './activity-support';
import { resetAll } from './helpers';

const a = en.activity;
const u = a.undo;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2025-12-02T12:00:00.000Z'));
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await resetAll();
});

function renderActivity() {
  const router = createMemoryRouter(routes, { initialEntries: ['/activity'] });
  render(<App router={router} />);
}

/** Dinner 60.00 (Ana pays, Ana and Ben share), then Ana edits it to 64.00. */
function dinnerLog() {
  const log = new LogBuilder();
  log.createGroup();
  const dinner = log.expense('Dinner', 6000, 'Ana', ['Ana', 'Ben'], {
    ts: '2025-11-22T11:00:00.000Z',
  });
  const edit = log.add({
    type: 'expense.updated',
    entity_type: 'expense',
    entity_id: dinner.entity_id,
    payload: log.expensePayload('Dinner', 6400, 'Ana', ['Ana', 'Ben'], 3200),
    ts: '2025-11-23T09:00:00.000Z',
  });
  return { log, dinner, edit, id: dinner.entity_id };
}

const feedNow = () => screen.getByRole('list', { name: a.listLabel });
const entryOf = (sentence: string) => rowOf(feedNow(), sentence);

/** Waits for the row and opens its change panel, when it has one, so its buttons show. */
async function openRow(sentence: string): Promise<HTMLElement> {
  const row = await waitFor(() => entryOf(sentence));
  const toggle = within(row).queryByRole('button', { name: sentence, expanded: false });
  if (toggle !== null) await userEvent.click(toggle);
  return row;
}

/** The undo of a row, with its panel open, or null. */
async function undoButton(sentence: string) {
  const row = await openRow(sentence);
  return within(row).queryByRole('button', { name: u.actionLabel(sentence) });
}

/** Opens the row and finds its undo button. */
async function findUndo(sentence: string, name: string = u.actionLabel(sentence)) {
  const row = await openRow(sentence);
  return within(row).findByRole('button', { name });
}

async function outboxEvents() {
  const rows = await getDb().outbox.toArray();
  return rows.sort((x, y) => x.local_order - y.local_order).map((r) => r.event);
}

async function confirmUndo(sentence: string) {
  await userEvent.click(await findUndo(sentence));
  const dialog = await screen.findByRole('dialog', { name: u.dialogTitle });
  await userEvent.click(within(dialog).getByRole('button', { name: en.common.undoThisChange }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}

describe('restore before an older change', () => {
  it('uses a clearer label and warns that later changes are removed', async () => {
    const { log, dinner } = dinnerLog();
    log.add({
      type: 'expense.updated',
      entity_type: 'expense',
      entity_id: dinner.entity_id,
      payload: log.expensePayload('Dinner', 7000, 'Ana', ['Ana', 'Ben'], 3500),
      ts: '2025-11-24T09:00:00.000Z',
    });
    await log.save();
    renderActivity();

    const sentence = 'You edited Dinner';
    await waitFor(() => expect(entriesOf(feedNow(), sentence)).toHaveLength(2));
    const [, older] = entriesOf(feedNow(), sentence) as [HTMLElement, HTMLElement];
    for (const toggle of screen.getAllByRole('button', { name: sentence, expanded: false })) {
      await userEvent.click(toggle);
    }
    const buttons = screen.getAllByRole('button', { name: new RegExp(u.restoreBefore) });
    // The older edit restores the version before it. The newest edit keeps "Undo this change".
    expect(buttons).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: u.actionLabel(sentence) })).toHaveLength(1);
    expect(buttons[0]).toHaveTextContent(a.panel.restoreBefore);
    expect(older).toHaveTextContent(a.panel.editedLater('You'));

    await userEvent.click(buttons[0] as HTMLElement);
    const dialog = await screen.findByRole('dialog', { name: u.dialogTitle });
    expect(within(dialog).getByText(u.dropsLater)).toBeVisible();
    expect(within(dialog).getByRole('button', { name: u.confirmRestoreBefore })).toBeVisible();
  });

  it('shows no extra line for the newest change of an item', async () => {
    const { log } = dinnerLog();
    await log.save();
    renderActivity();
    await userEvent.click(await findUndo('You edited Dinner'));
    const dialog = await screen.findByRole('dialog', { name: u.dialogTitle });
    expect(within(dialog).queryByText(u.dropsLater)).toBeNull();
    expect(within(dialog).getByRole('button', { name: en.common.undoThisChange })).toBeVisible();
  });
});

describe('undo in the activity log', () => {
  it('undoes an edit: confirm shows before and after, then a pending rollback entry', async () => {
    const { log, id, dinner } = dinnerLog();
    await log.save();
    renderActivity();

    const sentence = 'You edited Dinner';
    await userEvent.click(await findUndo(sentence));
    const dialog = await screen.findByRole('dialog', { name: u.dialogTitle });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    // Focus moves into the dialog, on the safe choice.
    expect(within(dialog).getByRole('button', { name: u.cancel })).toHaveFocus();
    expect(dialog).toHaveTextContent(u.dialogBody('Dinner', '22 Nov'));
    expect(dialog).toHaveTextContent(u.historyNote);

    const table = within(dialog).getByRole('table', { name: u.changesLabel });
    const rows = within(table).getAllByRole('row');
    const amount = rows.find((r) => within(r).queryByRole('rowheader', { name: 'Amount' }));
    expect(amount).toBeDefined();
    const cells = within(amount as HTMLElement).getAllByRole('cell');
    expect(cells.map((c) => c.textContent)).toEqual(['£\u202f64.00', '£\u202f60.00']);

    // Balance effect of going back from 64.00 to 60.00: Ana -2.00, Ben +2.00.
    expect(dialog).toHaveTextContent('Ana: \u2212£ 2.00');
    expect(dialog).toHaveTextContent('Ben: +£ 2.00');

    await userEvent.click(within(dialog).getByRole('button', { name: en.common.undoThisChange }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // One new event in the outbox, aimed at the created version. Nothing was erased.
    const events = await outboxEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'entity.rolled_back',
      entity_type: 'expense',
      entity_id: id,
      base_version: 2,
      payload: { target_event_id: dinner.id },
    });
    expect(await getDb().events.count()).toBe(log.events.length);

    // The log shows the new entry as pending, in plain words.
    const entry = await waitFor(() => entryOf('You restored Dinner to the version from 22 Nov'));
    expect(within(entry).getByText(a.meta.notSynced)).toBeVisible();
    expect(entriesOf(feedNow(), 'You edited Dinner')).toHaveLength(1);
    // The edit is now undone: it shows a note, not a button.
    expect(await undoButton(sentence)).toBeNull();
    expect(within(entryOf(sentence)).getByText(u.alreadyUndone)).toBeVisible();
  });

  it('shows the preview that matches the state after the undo (data and balances)', async () => {
    const { log, id } = dinnerLog();
    await log.save();
    const before = await loadState(log.groupId);
    const edit = before.history[id]?.at(-1);
    const target = undoTarget(before, id);
    expect(target).not.toBeNull();
    expect(edit?.record.version).toBe(2);
    const prepared = prepareRollback(before, target!, 'Europe/London', '2025-11-22T11:00:00.000Z');
    expect(prepared).not.toBeNull();
    const { preview } = prepared!.plan;

    renderActivity();
    await confirmUndo('You edited Dinner');
    const after = await loadState(log.groupId);
    const record = after.expenses[id]!;
    // The preview record is the real record, apart from the event metadata.
    expect(record.data).toEqual(preview.after.data as typeof record.data);
    expect(record.version).toBe(preview.after.version);
    expect(record.deleted).toBe(false);
    // The balance effect equals the change of the computed balances.
    const was = computeBalances(before);
    const now = computeBalances(after);
    for (const memberId of new Set([...was.keys(), ...now.keys()])) {
      const delta = (now.get(memberId) ?? 0) - (was.get(memberId) ?? 0);
      expect(preview.balanceEffect.get(memberId) ?? 0).toBe(delta);
    }
    expect(prepared!.rows.map((r) => r.label)).toContain('Amount');
  });

  it('undoes a delete: the item comes back and the effect shows who is owed', async () => {
    const { log, id } = dinnerLog();
    log.add({
      type: 'expense.deleted',
      entity_type: 'expense',
      entity_id: id,
      payload: {},
      ts: '2025-11-24T09:00:00.000Z',
    });
    await log.save();
    renderActivity();

    await userEvent.click(await findUndo('You deleted Dinner', u.deleteLabel));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('rowheader', { name: en.common.status })).toBeVisible();
    expect(dialog).toHaveTextContent(en.common.deleted);
    expect(dialog).toHaveTextContent(en.common.active);
    expect(dialog).toHaveTextContent('Ana: +£ 32.00');
    expect(dialog).toHaveTextContent('Ben: \u2212£ 32.00');
    await userEvent.click(within(dialog).getByRole('button', { name: en.common.undoThisChange }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const state = await loadState(log.groupId);
    expect(state.expenses[id]?.deleted).toBe(false);
    expect(state.expenses[id]?.data.amount).toBe(6400);
    await waitFor(() =>
      expect(entryOf('You restored Dinner to the version from 23 Nov')).toBeVisible(),
    );
  });

  it('undoes an undo: the rollback entry has its own undo', async () => {
    const { log, id } = dinnerLog();
    await log.save();
    renderActivity();
    await confirmUndo('You edited Dinner');
    expect((await loadState(log.groupId)).expenses[id]?.data.amount).toBe(6000);

    const restored = 'You restored Dinner to the version from 22 Nov';
    await userEvent.click(await findUndo(restored));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('£ 60.00');
    expect(dialog).toHaveTextContent('£ 64.00');
    await userEvent.click(within(dialog).getByRole('button', { name: en.common.undoThisChange }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const state = await loadState(log.groupId);
    expect(state.expenses[id]?.data.amount).toBe(6400);
    expect(state.expenses[id]?.version).toBe(4);
    const events = await outboxEvents();
    expect(events.map((e) => e.type)).toEqual(['entity.rolled_back', 'entity.rolled_back']);
    // Three entries about Dinner are not erased: create, edit, and two rollbacks stay in the log.
    expect(screen.getAllByText(/Dinner/).length).toBeGreaterThanOrEqual(4);
  });

  it('works offline: no request is made and the entry waits to sync', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const { log } = dinnerLog();
    await log.save();
    renderActivity();
    await confirmUndo('You edited Dinner');
    expect(fetchSpy).not.toHaveBeenCalled();
    const rows = await getDb().outbox.toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.state).toBe('pending');
  });

  it('keeps things as they are on Cancel and on Escape', async () => {
    const { log } = dinnerLog();
    await log.save();
    renderActivity();
    const button = await findUndo('You edited Dinner');
    await userEvent.click(button);
    await userEvent.click(await screen.findByRole('button', { name: u.cancel }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(button).toHaveFocus();
    await userEvent.click(button);
    await screen.findByRole('dialog');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await getDb().outbox.count()).toBe(0);
  });

  it('keeps Tab inside the dialog', async () => {
    const { log } = dinnerLog();
    await log.save();
    renderActivity();
    await userEvent.click(await findUndo('You edited Dinner'));
    const dialog = await screen.findByRole('dialog');
    for (let i = 0; i < 4; i++) await userEvent.tab();
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    await userEvent.tab({ shift: true });
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
  });

  it('says that undo adds an entry and never erases history', async () => {
    const { log } = dinnerLog();
    await log.save();
    renderActivity();
    await userEvent.click(await findUndo('You edited Dinner'));
    const dialog = await screen.findByRole('dialog', { name: u.dialogTitle });
    expect(within(dialog).getByText(u.historyNote)).toBeVisible();
  });
});

describe('undo a new expense, payment or recurring bill', () => {
  const r = u.remove;

  async function confirmRemove(sentence: string, title: string) {
    await userEvent.click(await findUndo(sentence));
    const dialog = await screen.findByRole('dialog', { name: title });
    await userEvent.click(within(dialog).getByRole('button', { name: r.confirm }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  }

  it('deletes an expense a recurring bill added, and shows the balances after', async () => {
    const log = new LogBuilder();
    log.createGroup();
    const water = log.expense('Water', 3000, 'Ana', ['Ana', 'Ben'], { author: null });
    await log.save();
    renderActivity();

    await userEvent.click(await findUndo('Balance added Water'));
    const dialog = await screen.findByRole('dialog', { name: r.title.expense });
    expect(dialog).toHaveTextContent(r.body('Water'));
    expect(dialog).toHaveTextContent('Ana: \u2212£ 15.00');
    expect(dialog).toHaveTextContent('Ben: +£ 15.00');
    await userEvent.click(within(dialog).getByRole('button', { name: r.confirm }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    expect((await loadState(log.groupId)).expenses[water.entity_id]?.deleted).toBe(true);
    expect((await outboxEvents()).map((e) => e.type)).toEqual(['expense.deleted']);
    // The delete has its own undo, and the add is marked as undone.
    await waitFor(() => expect(entryOf('You deleted Water')).toBeVisible());
    expect(within(entryOf('Balance added Water')).getByText(u.alreadyUndone)).toBeVisible();
  });

  it('deletes the refunds of an expense with it, refunds first', async () => {
    const { log, id } = dinnerLog();
    const refund = log.add({
      type: 'expense.created',
      entity_type: 'expense',
      entity_id: '00000000-0000-7000-8000-0000000000bb',
      payload: {
        ...log.expensePayload('Dinner refund', -1000, 'Ana', ['Ana', 'Ben'], -500),
        refund_of: id,
      },
      ts: '2025-11-24T09:00:00.000Z',
    });
    await log.save();
    renderActivity();

    await userEvent.click(await findUndo('You added Dinner'));
    const dialog = await screen.findByRole('dialog', { name: r.title.expense });
    expect(dialog).toHaveTextContent(r.refunds(1));
    await userEvent.click(within(dialog).getByRole('button', { name: r.confirm }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const events = await outboxEvents();
    expect(events.map((e) => e.entity_id)).toEqual([refund.entity_id, id]);
    const state = await loadState(log.groupId);
    expect(state.expenses[id]?.deleted).toBe(true);
    expect(state.expenses[refund.entity_id]?.deleted).toBe(true);
  });

  it('deletes a new payment', async () => {
    const log = new LogBuilder();
    log.createGroup();
    const paid = log.settlement('Ben', 'Ana', 1500);
    await log.save();
    renderActivity();
    await confirmRemove('You recorded a payment', r.title.settlement);
    expect((await loadState(log.groupId)).settlements[paid.entity_id]?.deleted).toBe(true);
  });
});

describe('blocked undo', () => {
  it('has no undo on group entries or on the items of an import batch', async () => {
    const { log } = dinnerLog();
    const batch = 'b0000000-0000-7000-8000-000000000001';
    log.add({
      type: 'expense.created',
      entity_type: 'expense',
      entity_id: '00000000-0000-7000-8000-0000000000aa',
      batch,
      payload: log.expensePayload('Old rent', 80000, 'Ana', ['Ana', 'Ben'], 40000),
      ts: '2025-11-25T09:00:00.000Z',
    });
    log.add({
      type: 'import.committed',
      entity_type: 'batch',
      entity_id: batch,
      payload: { source: 'splitwise', file_sha256: 'b'.repeat(64), event_count: 1 },
      ts: '2025-11-25T09:00:00.000Z',
    });
    await log.save();
    renderActivity();
    expect(await undoButton('You imported 1 expense from Splitwise')).toBeNull();
    expect(await undoButton('You created the group Flat 12')).toBeNull();
    expect(await undoButton('You edited Dinner')).not.toBeNull();
  });

  it('maps core block reasons to no button or a note', () => {
    const { log, id, dinner } = dinnerLog();
    const entries = buildActivity({
      groupId: log.groupId,
      events: log.events as unknown as LooseEvent[],
      outbox: [],
    }).entries;
    const bySentence = (s: string) => entries.find((e) => e.sentence === s);
    // No earlier version: the undo deletes the new item.
    expect(bySentence('Ana added Dinner')?.undo).toEqual({
      kind: 'remove',
      entityType: 'expense',
      entityId: id,
    });
    expect(bySentence('Ana edited Dinner')?.undo).toMatchObject({
      kind: 'available',
      target: { id: dinner.id, entity_id: id, entity_type: 'expense' },
    });
    // A target of another entity gives TARGET_NOT_FOUND, an unknown ID UNKNOWN_ENTITY: no plan.
    const state: ProjectionState = buildActivity({
      groupId: log.groupId,
      events: log.events as unknown as LooseEvent[],
      outbox: [],
    }).state;
    const other = { id: dinner.id, entity_type: 'expense' as const, entity_id: log.id('Ana') };
    expect(prepareRollback(state, other, 'UTC')).toBeNull();
    const unknown = { id: dinner.id, entity_type: 'expense' as const, entity_id: 'nope' };
    expect(prepareRollback(state, unknown, 'UTC')).toBeNull();
    // A batch entity type is never rolled back this way.
    const batch = { id: dinner.id, entity_type: 'batch' as const, entity_id: id };
    expect(prepareRollback(state, batch, 'UTC')).toBeNull();
    // NO_CHANGE: the edit that sets the same content as the earlier version.
    expect(
      prepareRollback(
        state,
        { ...other, entity_id: id, id: bySentence('Ana edited Dinner')!.eventIds[0]! },
        'UTC',
      ),
    ).toBeNull();
  });

  it('shows "Already undone" for an entry whose change was undone by a later entry', async () => {
    const { log, id, dinner } = dinnerLog();
    log.add({
      type: 'entity.rolled_back',
      entity_type: 'expense',
      entity_id: id,
      payload: { target_event_id: dinner.id },
      ts: '2025-11-24T09:00:00.000Z',
    });
    await log.save();
    renderActivity();
    await waitFor(() => entryOf('You restored Dinner to the version from 22 Nov'));
    expect(within(entryOf('You edited Dinner')).getByText(u.alreadyUndone)).toBeVisible();
    expect(await undoButton('You edited Dinner')).toBeNull();
  });
});

describe('Restore other version in the conflict notice', () => {
  async function conflictLog() {
    const { log, id } = dinnerLog();
    // Ben edited from version 1 while Ana's version 2 was on the server: a conflict (D07).
    const ben = log.add({
      type: 'expense.updated',
      entity_type: 'expense',
      entity_id: id,
      payload: log.expensePayload('Dinner', 5000, 'Ben', ['Ana', 'Ben'], 2500),
      base_version: 1,
      author: log.id('Ben'),
      device: 'device-of-ben',
      ts: '2025-11-23T10:00:00.000Z',
    });
    expect(ben.conflict).toBe(true);
    await log.save();
    // This device made Ana's replaced version, so it gets the notice with the restore (D07).
    await getDb().meta.put({ key: 'device_id', value: 'device-of-ana' });
    await getDb().conflicts.add({
      event_id: ben.id,
      group_id: log.groupId,
      seen: 0,
      data: null,
    });
    return { log, id, ben };
  }

  it('restores the replaced version after a confirm step', async () => {
    const { log, id, ben } = await conflictLog();
    render(<SyncNotices />);
    await userEvent.click(await screen.findByRole('button', { name: en.syncNotices.seeBoth }));
    const button = await screen.findByRole('button', {
      name: en.syncNotices.useMineLabel('Dinner'),
    });
    expect(button).toHaveTextContent(en.syncNotices.useMine);
    await userEvent.click(button);
    const dialog = await screen.findByRole('dialog', { name: u.dialogTitle });
    expect(dialog).toHaveTextContent('£ 50.00');
    expect(dialog).toHaveTextContent('£ 64.00');
    await userEvent.click(within(dialog).getByRole('button', { name: u.confirmOther }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const state = await loadState(log.groupId);
    expect(state.expenses[id]?.data.amount).toBe(6400);
    const events = await outboxEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'entity.rolled_back', entity_id: id });
    // The notice is done once the member chose.
    await waitFor(async () => expect((await getDb().conflicts.get(ben.id))?.seen).toBe(1));
  });

  it('uses the one-step undo target of the entity', async () => {
    const { log, id } = await conflictLog();
    const state = await loadState(log.groupId);
    const prepared = prepareRestoreOther(state, id, 'Europe/London');
    expect(prepared?.plan.event.payload.target_event_id).toBe(undoTarget(state, id)?.id);
  });
});
