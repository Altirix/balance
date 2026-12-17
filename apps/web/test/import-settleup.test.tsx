import { computeBalances, detectImportSource } from '@balance/core';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import {
  canLeaveRates,
  columnIsEmpty,
  parseBytes,
  planFrom,
  planInputFor,
  ratesAreOptional,
  reducer,
  sourceFor,
  START,
  stepNumber,
  stepsFor,
  usableRates,
  type LoadedFile,
} from '../src/features/import';
import { loadState } from '../src/group/local';
import { en } from '../src/i18n/en';
import { openEntry } from './activity-support';
import { resetAll, expectHeading } from './helpers';
import { getDb } from '../src/db/schema';
import {
  fixtureBytes,
  fixtureText,
  planOf,
  seedWorld,
  settleUpBytes,
  settleUpFile,
  settleUpText,
} from './import-support';

const s = en.splitwise;

function renderAt(path: string) {
  render(<App router={createMemoryRouter(routes, { initialEntries: [path] })} />);
}

beforeEach(resetAll);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('source detection and parse', () => {
  it('detects both apps from the header and says unknown for anything else', () => {
    expect(detectImportSource(settleUpBytes('transfers'))).toBe('settleup');
    expect(detectImportSource(fixtureBytes('payments'))).toBe('splitwise');
    expect(detectImportSource(new TextEncoder().encode('a,b,c\n1,2,3\n'))).toBe('unknown');
  });

  it('parses a Settle Up file with the detected source and gives its SHA-256', async () => {
    const out = await parseBytes(settleUpBytes('transfers'));
    expect(out).toMatchObject({ ok: true, source: 'settleup' });
    if (!out.ok) return;
    expect(out.file.members.map((m) => m.name)).toEqual(['Ana', 'Ben', 'Cleo']);
    expect(out.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('marks an unknown header so the member can choose, and honours a chosen source', async () => {
    const odd = new TextEncoder().encode('a,b,c\n1,2,3\n');
    expect(await parseBytes(odd)).toMatchObject({ ok: false, unknownSource: true });
    const forced = await parseBytes(odd, 'settleup');
    expect(forced).toMatchObject({ ok: false, error: { code: 'HEADER_INVALID' } });
    expect('unknownSource' in forced).toBe(false);
  });

  it('keeps the exact CSV problem of a broken file instead of "unknown"', async () => {
    const broken = await parseBytes(fixtureBytes('broken-quote'));
    expect(broken).toMatchObject({ ok: false, error: { code: 'UNTERMINATED_QUOTE' } });
  });
});

describe('Settle Up rates and steps', () => {
  async function multi() {
    const out = await parseBytes(settleUpBytes('multi-currency'));
    if (!out.ok) throw new Error('cannot parse');
    return out.file;
  }

  it('asks only for the currencies the file has no usable rate for', async () => {
    const file = await multi();
    const settle = sourceFor('settleup');
    expect(settle.requiredRates(file, 'GBP', true)).toEqual(['KWD']);
    expect(settle.requiredRates(file, 'GBP', false)).toEqual(['EUR', 'JPY', 'KWD', 'USD']);
  });

  it('keeps the rate step for a Settle Up file with other currencies, so the toggle is reachable', async () => {
    const file = await multi();
    const entry: LoadedFile = {
      name: 'm.csv',
      size: 1,
      sha256: 'a'.repeat(64),
      file,
      source: 'settleup',
    };
    const base = reducer(START, {
      type: 'loaded',
      loaded: entry,
      mapping: [],
      needed: [],
      foreign: ['EUR', 'JPY', 'KWD', 'USD'],
    });
    expect(ratesAreOptional(base)).toBe(true);
    expect(stepsFor([], true)).toEqual(['file', 'members', 'rates', 'repeats', 'preview']);
    expect(stepNumber(base)).toEqual({ n: 2, total: 5 });
    const own = reducer(base, {
      type: 'fileRates',
      use: false,
      needed: ['EUR', 'JPY', 'KWD', 'USD'],
    });
    expect(own.useFileRates).toBe(false);
    expect(canLeaveRates(own, 'GBP')).toBe(false);
    expect(
      usableRates(own.needed, { EUR: '0.85', JPY: '0.0052', KWD: '2.5', USD: '0.79' }, 'GBP'),
    ).not.toBeNull();
  });

  it('does not keep the rate step for a Splitwise file with one currency', () => {
    expect(ratesAreOptional({ loaded: null, foreign: [] })).toBe(false);
  });

  it('finds a column with no amount in a Settle Up file', async () => {
    const out = await parseBytes(settleUpBytes('transfers'));
    if (!out.ok) throw new Error('cannot parse');
    expect([0, 1, 2].map((i) => columnIsEmpty(out.file, i))).toEqual([false, false, false]);
  });
});

describe('Settle Up plan through the worker path', () => {
  it('plans a ready import with balances from the rows and no total row', async () => {
    const w = await seedWorld();
    const out = await parseBytes(settleUpBytes('transfers'));
    if (!out.ok) throw new Error('cannot parse');
    const state = await loadState(w.groupId);
    const input = planInputFor({
      groupId: w.groupId,
      baseCurrency: 'GBP',
      authorMemberId: w.ana,
      deviceId: w.deviceId,
      state,
      mapping: [
        { kind: 'existing', memberId: w.ana },
        { kind: 'existing', memberId: w.ben },
        { kind: 'existing', memberId: w.chloe },
      ],
      rates: {},
      fileSha256: out.sha256,
      source: 'settleup',
    });
    const plan = planFrom(out.file, input);
    expect(plan.ready).toBe(true);
    expect(plan.events.at(-1)).toMatchObject({
      type: 'import.committed',
      payload: { source: 'settleup' },
    });
    const gbp = plan.currencies.find((c) => c.currency === 'GBP');
    expect(gbp?.totalRowPresent).toBe(false);
    expect(gbp?.members.every((m) => m.totalRow === null && m.matches)).toBe(true);
    expect(gbp?.members.map((m) => m.columnSum)).toEqual(gbp?.members.map((m) => m.imported));
  });

  it('turns off file rates: every foreign currency then needs a manual rate', async () => {
    const w = await seedWorld();
    const out = await parseBytes(settleUpBytes('multi-currency'));
    if (!out.ok) throw new Error('cannot parse');
    const state = await loadState(w.groupId);
    const make = (useFileRates: boolean, rates: Record<string, string>) =>
      planFrom(
        out.file,
        planInputFor({
          groupId: w.groupId,
          baseCurrency: 'GBP',
          authorMemberId: w.ana,
          deviceId: w.deviceId,
          state,
          mapping: [
            { kind: 'existing', memberId: w.ana },
            { kind: 'existing', memberId: w.ben },
          ],
          rates,
          fileSha256: out.sha256,
          source: 'settleup',
          useFileRates,
        }),
      );
    expect(make(true, { KWD: '2.5' }).ready).toBe(true);
    const own = make(false, { KWD: '2.5' });
    expect(own.ready).toBe(false);
    expect(own.blockers.some((b) => b.code === 'RATE_MISSING')).toBe(true);
    const all = make(false, { EUR: '0.8', JPY: '0.005', KWD: '2.5', USD: '0.75' });
    expect(all.ready).toBe(true);
    expect(all.currencies.find((c) => c.currency === 'EUR')?.rate).toBe('0.8');
  });
});

describe('Settle Up in the wizard', () => {
  const pick = async (file: File) =>
    userEvent.upload(await screen.findByLabelText(s.file.label), file);
  const next = () => userEvent.click(screen.getByRole('button', { name: en.common.next }));
  /** Next, then on through the repeat bills step once it has looked at the file. */
  const nextToChecks = async () => {
    await next();
    await screen.findByRole('heading', { name: s.repeats.title });
    await waitFor(() => expect(screen.getByRole('button', { name: en.common.next })).toBeEnabled());
    await next();
  };

  it('says that the format is not checked, and which app it detected', async () => {
    await seedWorld();
    renderAt('/more/import');
    expect(await screen.findByText(s.file.settleUpNote)).toBeVisible();
    await pick(settleUpFile('transfers'));
    await screen.findByRole('heading', { name: s.members.title });
    expect(
      screen.getByText(new RegExp(` · ${s.steps.fileOf(s.file.sourceSettleUp)}$`)),
    ).toBeVisible();
  });

  it('lets the member choose the app when the header is not known', async () => {
    await seedWorld();
    renderAt('/more/import');
    await pick(new File(['a,b\n1,2\n'], 'odd.csv', { type: 'text/csv' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(s.file.unknownSource);
    await userEvent.selectOptions(screen.getByLabelText(s.file.sourceLabel), 'settleup');
    await waitFor(() =>
      expect(screen.getByRole('alert')).not.toHaveTextContent(s.file.unknownSource),
    );
  });

  it('imports a Settle Up file, shows balances from the rows, and the log can undo it', async () => {
    const w = await seedWorld();
    vi.stubGlobal('fetch', w.server.fetch);
    const before = computeBalances(w.server.state);
    renderAt('/more/import');
    await pick(settleUpFile('transfers'));
    await screen.findByRole('heading', { name: s.members.title });
    await userEvent.selectOptions(
      await screen.findByLabelText(s.members.choiceLabel('Cleo')),
      `member:${w.chloe}`,
    );
    await nextToChecks();
    await screen.findByText(s.preview.ready);
    const balances = screen.getByRole('list', { name: s.preview.balanceLabel('GBP') });
    expect(balances).toHaveTextContent(s.preview.rowsSumValue('+£ 2.00'));
    expect(within(balances).getAllByText(s.preview.matchYes)).toHaveLength(3);
    // A warning that has its own text in the strings file.
    expect(screen.getByText(/is imported as an expense/)).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: s.preview.import }));
    expect(
      await screen.findByRole('heading', { name: s.done.title }, { timeout: 8000 }),
    ).toBeVisible();
    expect(w.server.log.at(-1)).toMatchObject({
      type: 'import.committed',
      payload: { source: 'settleup' },
    });

    await userEvent.click(screen.getByRole('link', { name: en.common.openTheActivityLog }));
    const sentence = 'You imported 2 expenses from Settle Up';
    const row = await openEntry(sentence);
    await userEvent.click(within(row).getByRole('button', { name: s.undo.actionLabel(sentence) }));
    const dialog = await screen.findByRole('dialog', { name: s.undo.dialogTitle });
    await userEvent.click(within(dialog).getByRole('button', { name: en.common.undoImport }));
    expect(await screen.findByText(en.activity.undo.alreadyUndone)).toBeVisible();
    const state = await loadState(w.groupId);
    for (const id of [w.ana, w.ben, w.chloe]) {
      expect(computeBalances(state).get(id) ?? 0).toBe(before.get(id) ?? 0);
    }
  });

  it('keeps the rate step for a file with other currencies and lets the member use own rates', async () => {
    await seedWorld();
    renderAt('/more/import');
    await pick(settleUpFile('multi-currency'));
    await screen.findByRole('heading', { name: s.members.title });
    await next();
    await expectHeading({ name: s.rates.title('GBP') });
    // By default only the currency without a file rate is asked for.
    expect(screen.getByLabelText(s.rates.label('KWD', 'GBP'))).toBeVisible();
    expect(screen.queryByLabelText(s.rates.label('EUR', 'GBP'))).toBeNull();
    await userEvent.click(screen.getByLabelText(s.rates.ownRates));
    expect(await screen.findByLabelText(s.rates.label('EUR', 'GBP'))).toBeVisible();
    expect(screen.getByText(s.rates.fileIgnored)).toBeVisible();
    expect(screen.getByRole('button', { name: en.common.next })).toBeDisabled();
    cleanup();
  });

  it('shows the receipt count with its own text in the preview', async () => {
    const w = await seedWorld();
    renderAt('/more/import');
    await pick(settleUpFile('multi-currency'));
    await screen.findByRole('heading', { name: s.members.title });
    await next();
    await userEvent.type(await screen.findByLabelText(s.rates.label('KWD', 'GBP')), '2.5');
    await nextToChecks();
    expect(await screen.findByText(s.preview.receiptsNotImported(2))).toBeVisible();
    expect(w.groupId).toBeTruthy();
  });
});

describe('Settle Up repeat bills', () => {
  const next = () => userEvent.click(screen.getByRole('button', { name: en.common.next }));

  /** Made-up rows: rent on the 16th each month with one rise, and pizza on no set day. */
  function houseFile() {
    const lines = ['Who paid,Amount,Currency,For whom,Purpose,Category,Date & time'];
    for (let m = 1; m <= 12; m += 1) {
      const month = String(m).padStart(2, '0');
      lines.push(
        `Ana,${m < 9 ? '900.00' : '950.00'},GBP,Ana;Ben,Rent ${month},🏠,2025-${month}-16`,
      );
    }
    for (const d of ['2025-01-03', '2025-04-20', '2025-04-28', '2025-09-11']) {
      lines.push(`Ben,20.00,GBP,Ana;Ben,Pizza,🍕,${d}`);
    }
    return new File([lines.join('\n')], 'house.csv', { type: 'text/csv' });
  }

  async function toRepeats() {
    await seedWorld();
    renderAt('/more/import');
    await userEvent.upload(await screen.findByLabelText(s.file.label), houseFile());
    await screen.findByRole('heading', { name: s.members.title });
    await next();
    await expectHeading({ name: s.repeats.title });
  }

  it('shows each monthly name as a bill to keep, and lists the rest switched off', async () => {
    await toRepeats();
    expect(await screen.findByText(`Rent · ${s.repeats.rows(12)}`)).toBeVisible();
    expect(screen.getByText(s.repeats.everyMonth(16))).toBeVisible();
    expect(screen.getByText(/950\.00 from Sept? 2025$/)).toBeVisible();
    expect(screen.getByText(s.repeats.nextRunSub('16 Jan 2026'))).toBeVisible();
    const pizza = screen.getByRole('switch', { name: 'Pizza' });
    expect(pizza).not.toBeChecked();
    expect(screen.getByRole('switch', { name: s.repeats.keep })).toBeChecked();
    expect(await getDb().outbox.count()).toBe(0);
  });

  it('counts the bills and runs on the check step, and leaves a switched-off name as expenses', async () => {
    await toRepeats();
    await screen.findByText(`Rent · ${s.repeats.rows(12)}`);
    await next();
    await screen.findByText(s.preview.ready);
    const counts = screen.getByRole('list', { name: s.preview.countsLabel });
    const value = (label: string) => within(counts).getByText(label).closest('li');
    expect(value(s.preview.recurringBills)).toHaveTextContent('1');
    expect(value(s.preview.runs)).toHaveTextContent('12');
    expect(screen.getByText(s.repeats.checkAbout(16))).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: en.common.back }));
    await userEvent.click(await screen.findByRole('switch', { name: s.repeats.keep }));
    await next();
    await screen.findByText(s.preview.ready);
    expect(screen.queryByText(s.preview.recurringBills)).toBeNull();
  });
});

describe('logic helpers keep working for Splitwise text', () => {
  it('still plans a Splitwise file with no source in the input', async () => {
    const w = await seedWorld();
    const plan = await planOf(w, fixtureText('payments'));
    expect(plan.ready).toBe(true);
    expect(settleUpText('transfers')).toContain('Who paid');
  });
});
