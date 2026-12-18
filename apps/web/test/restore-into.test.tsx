import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { createMemoryRouter } from '../src/app/router';
import { routes } from '../src/app/routes';
import { getDb } from '../src/db/schema';
import { buildExportFile } from '../src/features/export';
import { en } from '../src/i18n/en';
import { LogMaker, richLog, seedLog } from './export-support';
import { expectHeading, resetAll, TOKEN, chooseOption } from './helpers';
import { fixtureFile } from './import-support';
import { FakeServer } from './sync/fake-server';

const s = en.exportData.into;

function renderAt(path: string) {
  render(<App router={createMemoryRouter(routes, { initialEntries: [path] })} />);
}

/** A backup file of the rich test group, as Balance downloads it. */
function backupFile(): File {
  const { log } = richLog();
  const text = JSON.stringify(
    buildExportFile({ confirmed: log.events, pending: [], now: new Date('2026-12-05T00:00:00Z') }),
  );
  return new File([text], 'backup.json', { type: 'application/json' });
}

/** "Flat 12" on this device and on the server: Ana and Ben, one expense and one payment. */
async function flat12(currency = 'GBP'): Promise<{ log: LogMaker; server: FakeServer }> {
  const log = new LogMaker();
  log.group('Flat 12', currency);
  const ana = log.member('Ana');
  const ben = log.member('Ben');
  log.expense({
    title: 'Old shop',
    amount: 4000,
    payers: { [ana]: 4000 },
    shares: { [ana]: 2000, [ben]: 2000 },
  });
  log.settlement({ from: ben, to: ana, amount: 1000 });
  await seedLog(log, ana);
  const server = new FakeServer(log.groupId, TOKEN, log.events);
  vi.stubGlobal('fetch', server.fetch);
  return { log, server };
}

const liveTitles = (server: FakeServer) =>
  Object.values(server.state.expenses)
    .filter((e) => !e.deleted)
    .map((e) => e.data.title);

beforeEach(resetAll);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('restore a backup into this group', () => {
  it('opens the file picker on Your data and goes straight to matching the members', async () => {
    await flat12();
    renderAt('/more/export');
    await userEvent.upload(await screen.findByLabelText(en.common.restoreABackup), backupFile());

    await expectHeading({ level: 1, name: en.common.restoreABackup });
    expect(await screen.findByText(s.step(1))).toBeVisible();
    expect(screen.getByRole('combobox', { name: s.choiceLabel('Ana') })).toBeVisible();
    expect(screen.queryByLabelText(en.exportData.import.fileLabel, { exact: true })).toBeNull();
  });

  it('sends a CSV picked as a backup to the import from another app', async () => {
    await flat12();
    renderAt('/more/export');
    await userEvent.upload(
      await screen.findByLabelText(en.common.restoreABackup),
      fixtureFile('payments'),
    );

    await expectHeading({ level: 1, name: en.common.importFromAnotherApp });
  });

  it('shows the picker again with the reason when the handed file is refused', async () => {
    await flat12();
    renderAt('/more/export');
    await userEvent.upload(
      await screen.findByLabelText(en.common.restoreABackup),
      new File(['{"not":"a backup"}'], 'other.json', { type: 'application/json' }),
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(
      en.exportData.import.errors.notExport,
    );
    expect(screen.getByLabelText(en.exportData.import.fileLabel, { exact: true })).toBeVisible();
    expect(screen.getByText(s.intro)).toBeVisible();
  });

  it('says a JSON backup brings photo details only, on the check', async () => {
    await flat12();
    renderAt('/more/restore');
    await userEvent.upload(
      await screen.findByLabelText(en.exportData.import.fileLabel, { exact: true }),
      backupFile(),
    );
    await userEvent.click(await screen.findByRole('button', { name: s.next }));

    expect(screen.getByText(en.exportData.import.photosNote)).toBeVisible();
  });

  it('asks for the members first, matched by name, and sends nothing yet', async () => {
    await flat12();
    renderAt('/more/restore');
    await userEvent.upload(
      await screen.findByLabelText(en.exportData.import.fileLabel, { exact: true }),
      backupFile(),
    );

    expect(await screen.findByText(s.step(1))).toBeVisible();
    expect(screen.getByRole('combobox', { name: s.choiceLabel('Ana') })).toHaveTextContent(/^Ana$/);
    expect(screen.getByRole('combobox', { name: s.choiceLabel('Chloe') })).toHaveTextContent(
      s.optionNew('Chloe'),
    );
    expect(screen.queryByRole('region', { name: s.replacedTitle('Flat 12') })).toBeNull();
    expect(await getDb().outbox.count()).toBe(0);
  });

  it('then shows what the file holds and what it replaces here', async () => {
    await flat12();
    renderAt('/more/restore');
    await userEvent.upload(
      await screen.findByLabelText(en.exportData.import.fileLabel, { exact: true }),
      backupFile(),
    );
    await userEvent.click(await screen.findByRole('button', { name: s.next }));

    expect(screen.getByText(s.step(2))).toBeVisible();
    const replaced = screen.getByRole('region', { name: s.replacedTitle('Flat 12') });
    expect(within(replaced).getByText(en.common.expenses).closest('li')).toHaveTextContent('1');
    expect(within(replaced).getByText(en.common.payments).closest('li')).toHaveTextContent('1');
    expect(screen.getByRole('region', { name: en.exportData.import.previewTitle })).toBeVisible();
    expect(await getDb().outbox.count()).toBe(0);
  });

  it('shows the balances after under the members picked in step 1', async () => {
    await flat12();
    renderAt('/more/restore');
    await userEvent.upload(
      await screen.findByLabelText(en.exportData.import.fileLabel, { exact: true }),
      backupFile(),
    );
    await chooseOption(await screen.findByRole('combobox', { name: s.choiceLabel('Ana') }), /^New/);
    await userEvent.click(screen.getByRole('button', { name: s.next }));

    const balances = screen.getByRole('list', { name: en.exportData.import.previewBalances });
    const names = within(balances)
      .getAllByRole('listitem')
      .map((row) => row.firstChild?.textContent);
    expect(names).toContain('Ana');
    expect(names.filter((name) => name === 'Ana')).toHaveLength(2);
  });

  it('confirms, and replaces the data for everyone', async () => {
    const { server } = await flat12();
    renderAt('/more/restore');
    await userEvent.upload(
      await screen.findByLabelText(en.exportData.import.fileLabel, { exact: true }),
      backupFile(),
    );
    await userEvent.click(await screen.findByRole('button', { name: s.next }));
    expect(liveTitles(server)).toEqual(['Old shop']);

    await userEvent.click(screen.getByRole('button', { name: s.replace('Flat 12') }));
    const sheet = await screen.findByRole('alertdialog', { name: s.confirmTitle('Flat 12') });
    expect(sheet).toHaveTextContent(s.confirmKeep);
    await userEvent.click(within(sheet).getByRole('button', { name: s.confirmYes }));

    expect(await screen.findByText(s.doneBody('Flat 12'))).toBeVisible();
    expect(liveTitles(server)).not.toContain('Old shop');
    expect(liveTitles(server).length).toBeGreaterThan(0);
    expect(server.state.group?.data.name).toBe('Flat 12');
    expect(screen.getByRole('link', { name: s.openActivity })).toHaveAttribute('href', '/activity');
  });

  it('stops two backup members from taking the same member', async () => {
    await flat12();
    renderAt('/more/restore');
    await userEvent.upload(
      await screen.findByLabelText(en.exportData.import.fileLabel, { exact: true }),
      backupFile(),
    );
    const ben = await screen.findByRole('combobox', { name: s.choiceLabel('Ben') });

    await chooseOption(ben, /^Ana/);

    expect(screen.getByText(s.twice)).toBeVisible();
    expect(screen.getByRole('button', { name: s.next })).toBeDisabled();
  });

  it('refuses a backup in another currency before anything is sent', async () => {
    await flat12('EUR');
    renderAt('/more/restore');
    await userEvent.upload(
      await screen.findByLabelText(en.exportData.import.fileLabel, { exact: true }),
      backupFile(),
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(s.errors.currency('GBP', 'EUR'));
    expect(screen.getByRole('button', { name: s.next })).toBeDisabled();
    expect(await getDb().outbox.count()).toBe(0);
  });
});
