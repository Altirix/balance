import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { liveItemNames } from '@balance/core';
import { resetScanStatus } from '../src/features/scan/status';
import { setItemNames } from '../src/features/item-names';
import type { Who } from '../src/group/queue';
import { loadState } from '../src/group/local';
import { en } from '../src/i18n/en';
import { outboxEvents } from './expenses-support';
import { resetAll } from './helpers';
import { seedReceipt } from './receipt-support';
import { renderAt } from './render-at';
import { HOSTED, scanServer } from './scan-edges';
import { world } from './world';

vi.mock('../src/api/scan', () => import('./scan-edges').then((m) => m.scanApi));

beforeEach(() => {
  resetScanStatus();
  scanServer.reset(HOSTED);
});
afterEach(resetAll);

const s = en.itemNames;
const save = () => userEvent.click(screen.getByRole('button', { name: s.save }));

/** Names KS TWL in the group; gives a read of the group's list. */
async function nameTowels(g: { who: Who; groupId: string }) {
  await setItemNames(g.who, [{ printed_name: 'KS TWL', name: 'Paper towels' }]);
  return async () =>
    liveItemNames(await loadState(g.groupId)).map(({ data }) => [data.printed_name, data.name]);
}

async function withTowels() {
  return { names: await nameTowels(await world().save()) };
}

async function openTowels() {
  renderAt('/more/item-names');
  await userEvent.click(
    await screen.findByRole('link', { name: s.edit('Paper towels', 'KS TWL') }),
  );
  return screen.findByLabelText(s.receiptName);
}

describe("the group's item names", () => {
  it('lists each readable name with its receipt name', async () => {
    await withTowels();
    renderAt('/more/item-names');

    const list = await screen.findByRole('list', { name: s.listLabel });

    const [row] = within(list).getAllByRole('link');
    expect(row).toHaveTextContent('Paper towels');
    expect(row).toHaveTextContent('KS TWL');
  });

  it('adds a name', async () => {
    const { names } = await withTowels();
    renderAt('/more/item-names');

    await userEvent.click(await screen.findByRole('button', { name: s.add }));
    await userEvent.type(await screen.findByLabelText(s.receiptName), 'FLAMIN CHICK');
    await userEvent.type(screen.getByLabelText(s.readableName), 'Hot chicken');
    await save();

    expect(await screen.findByText(s.saved('Hot chicken'))).toBeVisible();
    expect(await names()).toContainEqual(['FLAMIN CHICK', 'Hot chicken']);
  });

  it('moves the name to a changed receipt name', async () => {
    const { names } = await withTowels();
    const printed = await openTowels();

    await userEvent.clear(printed);
    await userEvent.type(printed, 'KS TOWEL 12');
    await save();

    await screen.findByText(s.saved('Paper towels'));
    expect(await names()).toEqual([['KS TOWEL 12', 'Paper towels']]);
  });

  it('deletes a name', async () => {
    const { names } = await withTowels();
    await openTowels();

    await userEvent.click(screen.getByRole('button', { name: s.remove('Paper towels') }));
    await userEvent.click(await screen.findByRole('button', { name: s.confirmYes }));

    expect(await screen.findByText(s.deleted('Paper towels'))).toBeVisible();
    expect(await names()).toEqual([]);
  });

  it('refuses a receipt name that the list has, however it is typed', async () => {
    await withTowels();
    const before = await outboxEvents();
    renderAt('/more/item-names/new');

    await userEvent.type(await screen.findByLabelText(s.receiptName), 'ks  twl');
    await userEvent.type(screen.getByLabelText(s.readableName), 'Towels');
    await save();

    expect(screen.getByText(s.duplicate)).toBeVisible();
    expect(await outboxEvents()).toHaveLength(before.length);
  });
});

describe('receipt names that nobody has named yet', () => {
  const ask = (n: number) => new RegExp(`^${en.scan.scanned.naming.ask(n)}`);
  const seenRows = async () =>
    within(await screen.findByRole('list', { name: s.unnamedLabel }))
      .getAllByRole('button')
      .map((row) => row.textContent);

  async function withReceipt() {
    const items = ['KS TWL', 'FLAMIN CHKN', 'GRTY VEG', 'Milk'].map((name) => ({
      name,
      quantity: 1,
      line_minor: 100,
    }));
    const g = await seedReceipt({
      title: 'Shop',
      scan: { currency: 'GBP', items, tax_minor: 0, service_minor: 0, tip_minor: 0 },
    });
    return nameTowels(g);
  }

  it('lists the shorthand of saved receipts, without what is named or reads well', async () => {
    await withReceipt();
    renderAt('/more/item-names');

    const rows = await seenRows();

    expect(rows.filter((row) => row?.includes('Shop'))).toEqual([
      expect.stringContaining('FLAMIN CHKN'),
      expect.stringContaining('GRTY VEG'),
    ]);
  });

  it('opens the editor with the receipt name filled in', async () => {
    const names = await withReceipt();
    renderAt('/more/item-names');

    await userEvent.click(await screen.findByRole('button', { name: /^FLAMIN CHKN/ }));
    expect(await screen.findByLabelText(s.receiptName)).toHaveValue('FLAMIN CHKN');
    await userEvent.type(screen.getByLabelText(s.readableName), 'Hot chicken');
    await save();

    await screen.findByText(s.saved('Hot chicken'));
    expect(await names()).toContainEqual(['FLAMIN CHKN', 'Hot chicken']);
    expect(screen.queryByRole('button', { name: /^FLAMIN CHKN/ })).not.toBeInTheDocument();
  });

  it('keeps the names the LLM suggests only once they are saved, and asks once', async () => {
    const names = await withReceipt();
    scanServer.itemNames.set('FLAMIN CHKN', 'Hot chicken');
    renderAt('/more/item-names');

    await userEvent.click(await screen.findByRole('button', { name: ask(2) }));
    const accept = await screen.findByRole('button', { name: s.saveSuggested(1) });
    expect(await names()).toEqual([['KS TWL', 'Paper towels']]);
    await userEvent.click(accept);

    await waitFor(async () =>
      expect(await names()).toEqual([
        ['FLAMIN CHKN', 'Hot chicken'],
        ['KS TWL', 'Paper towels'],
      ]),
    );
    expect(scanServer.namesAsked).toEqual([['FLAMIN CHKN', 'GRTY VEG']]);
    expect(screen.queryByRole('button', { name: ask(1) })).not.toBeInTheDocument();
  });

  it('suggests a name for one typed in the editor', async () => {
    await world().save();
    scanServer.itemNames.set('GRTY VEG', 'Garden vegetables');
    renderAt('/more/item-names/new');

    await userEvent.type(await screen.findByLabelText(s.receiptName), 'GRTY VEG');
    await userEvent.click(await screen.findByRole('button', { name: ask(1) }));

    await waitFor(() =>
      expect(screen.getByLabelText(s.readableName)).toHaveValue('Garden vegetables'),
    );
  });

  it('leaves out the LLM where the server has none', async () => {
    scanServer.reset({ enabled: false });
    await withReceipt();
    renderAt('/more/item-names');

    expect(await seenRows()).toHaveLength(2);
  });
});
