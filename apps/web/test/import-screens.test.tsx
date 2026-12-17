import { computeBalances } from '@balance/core';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { getDb } from '../src/db/schema';
import { en } from '../src/i18n/en';
import { loadState } from '../src/group/local';
import { openEntry } from './activity-support';
import { resetAll, expectHeading } from './helpers';
import { fixtureFile, seedWorld } from './import-support';
import { richLog, seedLog } from './export-support';

const s = en.splitwise;

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} />);
  return router;
}

async function pick(name: string, file: File = fixtureFile(name)) {
  await userEvent.upload(await screen.findByLabelText(s.file.label), file);
}

const next = () => userEvent.click(screen.getByRole('button', { name: en.common.next }));

/** Next, then on through the repeat bills step once it has looked at the file. */
async function nextToChecks() {
  await next();
  await screen.findByRole('heading', { name: s.repeats.title });
  await waitFor(() => expect(screen.getByRole('button', { name: en.common.next })).toBeEnabled());
  await next();
}

beforeEach(resetAll);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('entry points', () => {
  it('has a section in settings and a link in the export screen', async () => {
    await seedWorld();
    renderAt('/more/settings');
    await userEvent.click(
      await screen.findByRole('link', { name: new RegExp(`^${en.common.importFromAnotherApp}`) }),
    );
    await expectHeading({ level: 1, name: en.common.importFromAnotherApp });
  });

  it('links from the export screen', async () => {
    await seedWorld();
    renderAt('/more/export');
    const link = await screen.findByRole('link', {
      name: new RegExp(`^${en.common.importFromAnotherApp}`),
    });
    expect(link).toHaveAttribute('href', '/more/import');
  });

  it('puts "Restore from a file" on the landing page', async () => {
    renderAt('/');
    const link = await screen.findByRole('link', { name: en.common.restoreFromAFile });
    expect(link).toHaveAttribute('href', '/import');
  });
});

describe('step 1, the file', () => {
  it('refuses a file over the size limit before it reads it', async () => {
    await seedWorld();
    renderAt('/more/import');
    const file = fixtureFile('simple-3-members');
    const read = vi.spyOn(file, 'arrayBuffer');
    Object.defineProperty(file, 'size', { value: 6 * 1024 * 1024 });
    await pick('x', file);
    expect(await screen.findByRole('alert')).toHaveTextContent(s.file.tooLarge(5));
    expect(read).not.toHaveBeenCalled();
  });

  it('shows the fixed message of the parser and the line for a broken file', async () => {
    await seedWorld();
    renderAt('/more/import');
    await pick('broken-quote');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/Line \d+/);
    expect(alert.textContent).not.toContain('Dinner');
    expect(screen.queryByRole('button', { name: en.common.next })).toBeNull();
  });
});

describe('step 2, the members', () => {
  it('starts from the suggestion and changes a choice', async () => {
    const w = await seedWorld();
    renderAt('/more/import');
    await pick('payments');
    await expectHeading({ name: s.members.title });
    expect(screen.getByText(new RegExp(`^${s.steps.progress(2, 4)} · `))).toBeVisible();
    const ana = screen.getByLabelText(s.members.choiceLabel('Ana')) as HTMLSelectElement;
    const cleo = screen.getByLabelText(s.members.choiceLabel('Cleo')) as HTMLSelectElement;
    expect(ana.value).toBe(`member:${w.ana}`);
    expect(cleo.value).toBe('new');
    await userEvent.selectOptions(cleo, `member:${w.chloe}`);
    expect(cleo.value).toBe(`member:${w.chloe}`);
  });

  it('blocks two columns on one member, and a skip of a column with amounts', async () => {
    const w = await seedWorld();
    renderAt('/more/import');
    await pick('payments');
    const cleo = (await screen.findByLabelText(s.members.choiceLabel('Cleo'))) as HTMLSelectElement;
    await userEvent.selectOptions(cleo, `member:${w.ana}`);
    expect(screen.getByRole('alert')).toHaveTextContent(s.members.twice);
    expect(screen.getByRole('button', { name: en.common.next })).toBeDisabled();
    const skip = within(cleo).getByRole('option', { name: s.members.optionSkip });
    expect(skip).toBeDisabled();
  });
});

describe('step 3, the rates', () => {
  it('appears for a foreign currency and gates the next step on valid rates', async () => {
    await seedWorld();
    renderAt('/more/import');
    await pick('multi-currency');
    await screen.findByRole('heading', { name: s.members.title });
    await next();
    await expectHeading({ name: s.rates.title('GBP') });
    expect(screen.getByText(new RegExp(`^${s.steps.progress(3, 5)} · `))).toBeVisible();
    const nextButton = screen.getByRole('button', { name: en.common.next });
    expect(nextButton).toBeDisabled();
    await userEvent.type(screen.getByLabelText(s.rates.label('EUR', 'GBP')), '0');
    expect(screen.getByText(en.currency.rate.errors.RATE_INVALID ?? '')).toBeVisible();
    await userEvent.clear(screen.getByLabelText(s.rates.label('EUR', 'GBP')));
    await userEvent.type(screen.getByLabelText(s.rates.label('EUR', 'GBP')), '0,85');
    await userEvent.type(screen.getByLabelText(s.rates.label('JPY', 'GBP')), '0.0052');
    await userEvent.type(screen.getByLabelText(s.rates.label('KWD', 'GBP')), '2.5');
    expect(nextButton).toBeEnabled();
  });

  it('is skipped when the file has only the group currency', async () => {
    await seedWorld();
    renderAt('/more/import');
    await pick('simple-3-members');
    await screen.findByRole('heading', { name: s.members.title });
    await nextToChecks();
    await expectHeading({ name: s.preview.countsTitle });
  });
});

describe('step 4, the preview', () => {
  it('shows counts, dates, a balance card with a text mark, and writes nothing', async () => {
    const w = await seedWorld();
    renderAt('/more/import');
    await pick('payments');
    await userEvent.selectOptions(
      await screen.findByLabelText(s.members.choiceLabel('Cleo')),
      `member:${w.chloe}`,
    );
    await nextToChecks();
    expect(await screen.findByText(s.preview.ready)).toBeVisible();
    const counts = screen.getByRole('list', { name: s.preview.countsLabel });
    const value = (label: string) => within(counts).getByText(label).closest('li');
    expect(value(en.common.expenses)).toHaveTextContent('3');
    expect(value(en.common.payments)).toHaveTextContent('2');
    expect(
      within(counts).getByText(s.preview.dateRangeValue('2026-04-01', '2026-04-05')),
    ).toBeVisible();
    const balances = screen.getByRole('list', { name: s.preview.balanceLabel('GBP') });
    const rows = within(balances).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(row).toHaveTextContent(s.preview.matchYes);
    const ana = within(balances).getByText('Ana').closest('li');
    expect(ana).toHaveTextContent('+£ 130.00');
    expect(ana).toHaveTextContent(s.preview.fileValue('+£ 130.00'));
    expect(screen.getByRole('button', { name: s.preview.import })).toBeEnabled();
    expect(await getDb().outbox.count()).toBe(0);
  });

  it('lists blockers with their line numbers and disables Import', async () => {
    await seedWorld();
    renderAt('/more/import');
    await pick('malformed-rows');
    await screen.findByRole('heading', { name: s.members.title });
    await nextToChecks();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/Line \d+/);
    expect(screen.getByText(s.preview.notReady)).toBeVisible();
    expect(screen.getByRole('button', { name: s.preview.import })).toBeDisabled();
  });

  it('shows hostile text as text only', async () => {
    await seedWorld();
    renderAt('/more/import');
    await pick('names-and-formulas');
    await screen.findByRole('heading', { name: s.members.title });
    await nextToChecks();
    await screen.findByRole('heading', { name: s.preview.countsTitle });
    await screen
      .findByText(/Matches|Differs|No total/, undefined, { timeout: 3000 })
      .catch(() => {});
    expect(document.querySelector('img, script, iframe')).toBeNull();
    expect(document.querySelector('[style]')).toBeNull();
  });
});

describe('steps 5 and 6, import and done', () => {
  async function toPreview(w: Awaited<ReturnType<typeof seedWorld>>) {
    renderAt('/more/import');
    await pick('payments');
    await userEvent.selectOptions(
      await screen.findByLabelText(s.members.choiceLabel('Cleo')),
      `member:${w.chloe}`,
    );
    await nextToChecks();
    await screen.findByText(s.preview.ready);
  }

  it('imports, shows done only after the commit, and the log can undo the import', async () => {
    const w = await seedWorld();
    vi.stubGlobal('fetch', w.server.fetch);
    const before = computeBalances(w.server.state);
    await toPreview(w);
    await userEvent.click(screen.getByRole('button', { name: s.preview.import }));
    expect(
      await screen.findByRole('heading', { name: s.done.title }, { timeout: 8000 }),
    ).toBeVisible();
    expect(w.server.log.at(-1)?.type).toBe('import.committed');
    expect(screen.getByText(s.done.body(3, 2, 0))).toBeVisible();

    await userEvent.click(screen.getByRole('link', { name: en.common.openTheActivityLog }));
    const sentence = 'You imported 3 expenses from Splitwise';
    const row = await openEntry(sentence);
    expect(row).toBeVisible();
    await userEvent.click(within(row).getByRole('button', { name: s.undo.actionLabel(sentence) }));
    const dialog = await screen.findByRole('dialog', { name: s.undo.dialogTitle });
    expect(within(dialog).getByRole('row', { name: /Expenses/ })).toHaveTextContent('3');
    await userEvent.click(within(dialog).getByRole('button', { name: en.common.undoImport }));
    await waitFor(async () => {
      const state = await loadState(w.groupId);
      expect(state.batches[Object.keys(state.batches)[0] as string]?.rolledBack).toBe(true);
    });
    expect(await screen.findByText(en.activity.undo.alreadyUndone)).toBeVisible();
    const state = await loadState(w.groupId);
    for (const id of [w.ana, w.ben, w.chloe]) {
      expect(computeBalances(state).get(id) ?? 0).toBe(before.get(id) ?? 0);
    }
  });

  it('says the import stopped, never done, when the connection fails; then continues', async () => {
    const w = await seedWorld();
    let online = false;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!online && (init?.method ?? 'GET') === 'POST') throw new TypeError('offline');
      return w.server.fetch(input, init);
    });
    await toPreview(w);
    await userEvent.click(screen.getByRole('button', { name: s.preview.import }));
    expect(await screen.findByRole('alert', undefined, { timeout: 8000 })).toHaveTextContent(
      s.run.stalled,
    );
    expect(screen.queryByRole('heading', { name: s.done.title })).toBeNull();
    expect(w.server.log.some((e) => e.type === 'import.committed')).toBe(false);
    online = true;
    await userEvent.click(screen.getByRole('button', { name: en.common.tryAgain }));
    expect(
      await screen.findByRole('heading', { name: s.done.title }, { timeout: 8000 }),
    ).toBeVisible();
  });

  it('shows a refused batch and cancels it', async () => {
    const w = await seedWorld();
    vi.stubGlobal('fetch', w.server.fetch);
    await toPreview(w);
    // Make the server refuse one event: it cannot store it.
    const original = w.server.fetch;
    let armed = true;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      if (armed && (init?.method ?? 'GET') === 'POST') {
        const body = JSON.parse(String(init?.body)) as { events: { id: string; type: string }[] };
        const bad = body.events.find((e) => e.type === 'expense.created');
        if (bad !== undefined) w.server.unstorableIds.add(bad.id);
        armed = false;
      }
      return original(input, init);
    });
    await userEvent.click(screen.getByRole('button', { name: s.preview.import }));
    expect(await screen.findByRole('alert', undefined, { timeout: 8000 })).toHaveTextContent(
      s.run.refused(1),
    );
    expect(w.server.log.some((e) => e.type === 'import.committed')).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: s.run.discard }));
    await expectHeading({ name: s.file.title });
  });

  it('goes on with an unfinished import when the wizard opens', async () => {
    const w = await seedWorld();
    let online = false;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!online && (init?.method ?? 'GET') === 'POST') throw new TypeError('offline');
      return w.server.fetch(input, init);
    });
    await toPreview(w);
    await userEvent.click(screen.getByRole('button', { name: s.preview.import }));
    await screen.findByRole('alert', undefined, { timeout: 8000 });
    // A reload: new screen, same device data.
    cleanup();
    online = true;
    renderAt('/more/settings');
    expect(await screen.findByText(s.entry.unfinished)).toBeVisible();
    await userEvent.click(screen.getByRole('link', { name: new RegExp(`^${s.entry.continue}`) }));
    expect(
      await screen.findByRole('heading', { name: s.done.title }, { timeout: 8000 }),
    ).toBeVisible();
    expect(w.server.log.at(-1)?.type).toBe('import.committed');
  });
});

describe('leave group', () => {
  it('forgets the last currency of the group', async () => {
    const { log, ana } = richLog();
    await seedLog(log, ana);
    window.localStorage.setItem(`balance:last-currency:${log.groupId}`, 'EUR');
    renderAt('/more/settings');
    await userEvent.click(
      await screen.findByRole('button', { name: /^Leave group on this device/ }),
    );
    await userEvent.click(await screen.findByRole('button', { name: en.security.leave.confirm }));
    await waitFor(() =>
      expect(window.localStorage.getItem(`balance:last-currency:${log.groupId}`)).toBeNull(),
    );
  });
});
