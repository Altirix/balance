import { computeBalances } from '@balance/core';
import { ExportFile, StoredEvent } from '@balance/schema';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { strToU8, zipSync } from 'fflate';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { getDb } from '../src/db/schema';
import { buildExportFile } from '../src/features/export';
import { en } from '../src/i18n/en';
import { ImportServer } from './export-server';
import { blobText, LogMaker, richLog, seedLog } from './export-support';
import { resetAll, TOKEN, expectHeading } from './helpers';

const s = en.exportData;

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} />);
  return router;
}

/** Collects what the screen hands to the browser as a download. */
function captureDownloads() {
  const files: { name: string; blob: Blob }[] = [];
  let last: Blob | undefined;
  vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => {
    last = b as Blob;
    return 'blob:test';
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    files.push({ name: this.download, blob: last as Blob });
  });
  return files;
}

beforeEach(resetAll);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('settings entry point', () => {
  it('has an Export and import row that opens the export screen', async () => {
    const { log, ana } = richLog();
    await seedLog(log, ana);
    renderAt('/more/settings');
    await userEvent.click(await screen.findByRole('link', { name: en.common.exportAndImport }));
    await expectHeading({ level: 1, name: en.common.exportAndImport });
  });
});

describe('export screen', () => {
  it('downloads the expenses CSV with a BOM and the right name', async () => {
    const { log, ana } = richLog();
    await seedLog(log, ana);
    const files = captureDownloads();
    renderAt('/more/export');
    await userEvent.click(await screen.findByRole('button', { name: s.screen.csvExpensesName }));
    expect(files).toHaveLength(1);
    expect(files[0]?.name).toMatch(/^rich-flat-2026-expenses-\d{4}-\d\d-\d\d\.csv$/);
    const text = await blobText(files[0]?.blob as Blob);
    expect(text.startsWith('﻿Date,Type,Description,Category,Sub-category,Original amount,')).toBe(
      true,
    );
    expect(text).toContain('\r\n');
    expect(text).toContain('Sushi');
    expect(text).not.toContain('Deleted,');
    expect(files[0]?.blob.type).toBe('text/csv;charset=utf-8');
  });

  it('downloads the balances CSV', async () => {
    const { log, ana } = richLog();
    await seedLog(log, ana);
    const files = captureDownloads();
    renderAt('/more/export');
    await userEvent.click(await screen.findByRole('button', { name: s.screen.csvBalancesName }));
    expect(files[0]?.name).toMatch(/-balances-\d{4}-\d\d-\d\d\.csv$/);
    const text = await blobText(files[0]?.blob as Blob);
    expect(text).toContain('Member,Balance (GBP),Currency,Status');
    expect(text.split('\r\n')).toHaveLength(5);
  });

  it('downloads the JSON copy with no token, and says that photos are not in it', async () => {
    const { log, ana } = richLog();
    await seedLog(log, ana);
    const files = captureDownloads();
    renderAt('/more/export');
    expect(await screen.findByText(s.screen.jsonPhotos)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: s.screen.jsonDownload }));
    await waitFor(() => expect(files).toHaveLength(1));
    expect(files[0]?.name).toMatch(/^rich-flat-2026-copy-\d{4}-\d\d-\d\d\.json$/);
    const text = await blobText(files[0]?.blob as Blob);
    expect(text).not.toContain(TOKEN);
    const file = ExportFile.parse(JSON.parse(text));
    expect(file.events).toHaveLength(log.events.length);
    const balances = computeBalances(log.state);
    for (const row of file.balances) expect(balances.get(row.member_id)).toBe(row.amount);
  });

  it('says how many waiting changes are in the JSON file', async () => {
    const { log, ana, ben } = richLog();
    await seedLog(log, ana);
    const db = getDb();
    await db.outbox.add({
      id: 'e1',
      group_id: log.groupId,
      local_order: 1,
      state: 'pending',
      error: null,
      event: {
        id: '0190aaaa-0000-7000-8000-0000000000e1',
        group_id: log.groupId,
        entity_id: '0190aaaa-0000-7000-8000-0000000000e2',
        base_version: 0,
        author_kind: 'member',
        author_member_id: ana,
        device_id: 'device-of-ana',
        batch_id: null,
        client_ts: '2026-02-01T00:00:00.000Z',
        schema_version: 1,
        type: 'settlement.created',
        entity_type: 'settlement',
        payload: {
          from_member_id: ben,
          to_member_id: ana,
          amount: 100,
          currency: 'GBP',
          rate: '1',
          base_amount: 100,
          settled_date: '2026-02-01',
          method: 'manual',
          note: null,
        },
      } as never,
    });
    const files = captureDownloads();
    renderAt('/more/export');
    expect(await screen.findByText(s.screen.jsonWaiting(1))).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: s.screen.jsonDownload }));
    await waitFor(() => expect(files).toHaveLength(1));
    const file = ExportFile.parse(JSON.parse(await blobText(files[0]?.blob as Blob)));
    expect(file.events).toHaveLength(log.events.length + 1);
  });

  it('links to the print view with the chosen range', async () => {
    const { log, ana } = richLog();
    await seedLog(log, ana);
    renderAt('/more/export');
    const open = await screen.findByRole('link', { name: new RegExp(`^${s.screen.pdfOpen}`) });
    expect(open).toHaveAttribute('href', '/more/export/print');
    await userEvent.selectOptions(screen.getByLabelText(s.screen.period), 'custom');
    await userEvent.type(screen.getByLabelText(en.common.from), '2026-01-05');
    await userEvent.type(screen.getByLabelText(en.common.to), '2026-01-31');
    expect(screen.getByRole('link', { name: new RegExp(`^${s.screen.pdfOpen}`) })).toHaveAttribute(
      'href',
      '/more/export/print?from=2026-01-05&to=2026-01-31',
    );
    await userEvent.clear(screen.getByLabelText(en.common.from));
    await userEvent.type(screen.getByLabelText(en.common.from), '2026-03-01');
    expect(screen.queryByRole('link', { name: new RegExp(`^${s.screen.pdfOpen}`) })).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(en.summary.customBackwards);
  });
});

describe('print view', () => {
  it('shows the summary document and prints on the button', async () => {
    const { log, ana } = richLog();
    await seedLog(log, ana);
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    renderAt('/more/export/print');
    await expectHeading({ level: 1, name: 'Rich flat 2026' });
    for (const name of [
      en.common.balances,
      s.print.transfersTitle,
      en.common.expenses,
      s.print.categoriesTitle,
    ]) {
      expect(screen.getByRole('heading', { level: 2, name })).toBeVisible();
    }
    const expenses = screen.getByRole('region', { name: en.common.expenses });
    expect(within(expenses).getByText('Sushi')).toBeVisible();
    expect(within(expenses).queryByText('Deleted')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: s.print.printButton }));
    expect(print).toHaveBeenCalledTimes(1);
  });

  it('follows the range in the address and ignores a bad range', async () => {
    const { log, ana } = richLog();
    await seedLog(log, ana);
    renderAt('/more/export/print?from=2026-01-05&to=2026-01-05');
    const expenses = await screen.findByRole('region', { name: en.common.expenses });
    expect(within(expenses).getByText('Dinner with ' + ana)).toBeVisible();
    expect(within(expenses).queryByText('Rent')).toBeNull();
    expect(screen.getByText(/Period: 2026-01-05 to 2026-01-05/)).toBeVisible();
  });

  it('keeps hostile text as plain text', async () => {
    const log = new LogMaker();
    log.group('<script>x</script>');
    const a = log.member('=Ana');
    const b = log.member('<b>Ben</b>');
    log.expense({
      title: '<img src=x onerror=alert(1)>',
      amount: 1000,
      payers: { [a]: 1000 },
      shares: { [a]: 500, [b]: 500 },
    });
    await seedLog(log, a);
    renderAt('/more/export/print');
    // The group name is the title in the header pill and the printed title.
    expect((await screen.findAllByText('<script>x</script>'))[0]).toBeVisible();
    expect(await screen.findByText('<img src=x onerror=alert(1)>')).toBeVisible();
    expect(document.querySelector('img, script')).toBeNull();
    expect(document.querySelector('[style]')).toBeNull();
  });
});

describe('restore screen', () => {
  function fileOf(log: LogMaker, name = 'copy.json'): File {
    const text = JSON.stringify(
      buildExportFile({
        confirmed: log.events,
        pending: [],
        now: new Date('2026-12-05T00:00:00Z'),
      }),
    );
    return new File([text], name, { type: 'application/json' });
  }

  it('checks a file, shows what it holds, and writes nothing before the button', async () => {
    const { log } = richLog();
    renderAt('/import');
    expect(await screen.findByText(en.exportData.import.photosNote)).toBeVisible();
    await userEvent.upload(screen.getByLabelText(s.import.fileLabel, { exact: true }), fileOf(log));
    await expectHeading({ name: s.import.previewTitle });
    const facts = screen.getByRole('region', { name: s.import.previewTitle });
    expect(within(facts).getByText('Rich flat 2026')).toBeVisible();
    expect(within(facts).getByText(en.common.members).closest('li')).toHaveTextContent('3');
    expect(screen.getByText(s.import.previewPhotos(1))).toBeVisible();
    expect(screen.getByText(s.import.previewSystem(1))).toBeVisible();
    expect(screen.getByText(s.import.confirmHint)).toBeVisible();
    expect(await getDb().groups.count()).toBe(0);
    expect(await getDb().outbox.count()).toBe(0);
  });

  it('reads a backup ZIP and says which photos are not in it', async () => {
    const { log } = richLog();
    const json = await fileOf(log).text();
    const zip = zipSync({ 'balance.json': strToU8(json), 'notes.txt': strToU8('skipped') });
    renderAt('/import');
    await userEvent.upload(
      await screen.findByLabelText(s.import.fileLabel, { exact: true }),
      new File([zip], 'backup.zip', { type: 'application/zip' }),
    );
    await expectHeading({ name: s.import.previewTitle });
    // The one photo the group shows has no file in this ZIP.
    expect(screen.getByText(s.import.previewPhotosMissing(1))).toBeVisible();
    expect(screen.queryByText(s.import.previewPhotos(1))).toBeNull();
    expect(await getDb().groups.count()).toBe(0);
  });

  it('refuses a broken ZIP', async () => {
    const zip = zipSync({ 'balance.json': strToU8('{}') }).slice(0, 40);
    renderAt('/import');
    await userEvent.upload(
      await screen.findByLabelText(s.import.fileLabel, { exact: true }),
      new File([zip], 'backup.zip', { type: 'application/zip' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(s.import.errors.notZip);
  });

  it('refuses a file that is not an export and a file that was changed', async () => {
    const { log } = richLog();
    renderAt('/import');
    const input = await screen.findByLabelText(s.import.fileLabel, { exact: true });
    await userEvent.upload(input, new File(['hello'], 'x.json', { type: 'application/json' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(s.import.errors.notJson);

    const changed = JSON.parse(await fileOf(log).text()) as {
      balances: { amount: number }[];
    };
    (changed.balances[0] as { amount: number }).amount += 1;
    await userEvent.upload(
      input,
      new File([JSON.stringify(changed)], 'y.json', { type: 'application/json' }),
    );
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(s.import.errors.balances),
    );
    expect(await getDb().groups.count()).toBe(0);
  });

  it('refuses a file over the size limit before it reads it', async () => {
    renderAt('/import');
    const file = new File(['{}'], 'big.json', { type: 'application/json' });
    const read = vi.spyOn(file, 'text');
    Object.defineProperty(file, 'size', { value: 64 * 1024 * 1024 + 1 });
    await userEvent.upload(await screen.findByLabelText(s.import.fileLabel, { exact: true }), file);
    expect(await screen.findByRole('alert')).toHaveTextContent(s.import.errors.tooLarge(64));
    expect(read).not.toHaveBeenCalled();
  });

  it('says that the server has no rate history when replayed events get RATE_UNAVAILABLE', async () => {
    const { log } = richLog();
    const server = new ImportServer();
    server.rejectWhen = (e) => (e.type === 'expense.created' ? 'RATE_UNAVAILABLE' : null);
    vi.stubGlobal('fetch', server.fetch);
    renderAt('/import');
    await userEvent.upload(
      await screen.findByLabelText(s.import.fileLabel, { exact: true }),
      fileOf(log),
    );
    await userEvent.click(await screen.findByRole('button', { name: s.import.confirm }));
    expect(await screen.findByRole('alert')).toHaveTextContent(s.import.refusedRates);
    expect(screen.queryByText(/The server refused/)).toBeNull();
  });

  it('makes a new group on the button and shows its link', async () => {
    const { log } = richLog();
    const server = new ImportServer();
    vi.stubGlobal('fetch', server.fetch);
    renderAt('/import');
    await userEvent.upload(
      await screen.findByLabelText(s.import.fileLabel, { exact: true }),
      fileOf(log),
    );
    await userEvent.click(await screen.findByRole('button', { name: s.import.confirm }));
    await expectHeading({ name: 'Group created' });

    expect(server.groups.size).toBe(1);
    const [remote] = [...server.groups.values()];
    expect(remote?.groupId).not.toBe(log.groupId);
    expect(remote?.log.length).toBe(log.events.length - 3);
    const link =
      screen.getByRole('button', { name: en.screens.createGroup.shareCopy }).textContent ?? '';
    expect(link).toContain(remote?.groupId);
    const row = await getDb().groups.get(remote?.groupId as string);
    expect(row?.name).toBe('Rich flat');
    expect(link).toContain(row?.token as string);
    const stored = await getDb()
      .events.filter((e) => e.group_id === remote?.groupId)
      .toArray();
    expect(stored.every((e) => StoredEvent.safeParse(e).success)).toBe(true);
    expect(await getDb().outbox.count()).toBe(0);
  });

  it('shows an error and keeps the file when the group cannot be made, then tries again', async () => {
    const { log } = richLog();
    const server = new ImportServer();
    server.failCreate = 500;
    vi.stubGlobal('fetch', server.fetch);
    renderAt('/import');
    await userEvent.upload(
      await screen.findByLabelText(s.import.fileLabel, { exact: true }),
      fileOf(log),
    );
    await userEvent.click(await screen.findByRole('button', { name: s.import.confirm }));
    expect(await screen.findByRole('alert')).toHaveTextContent(s.import.failedCreate);
    expect(await getDb().groups.count()).toBe(0);
    await userEvent.click(screen.getByRole('button', { name: en.common.tryAgain }));
    await expectHeading({ name: 'Group created' });
    expect(server.groups.size).toBe(1);
  });
});
