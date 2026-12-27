import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { liveItemNames } from '@balance/core';
import type { ScanStatusResponse } from '@balance/schema';
import { resetScanStatus } from '../src/features/scan/status';
import { loadState } from '../src/group/local';
import { en } from '../src/i18n/en';
import { resetAll } from './helpers';
import { renderAt } from './render-at';
import {
  deviceOcr,
  HOSTED,
  installBrowserPictures,
  receiptPage,
  scanServer,
  useScanClock,
} from './scan-edges';
import { choosePhotos, photo } from './scan-screen-support';
import { expectScanned, itemRowNames, openItem, saveScanned } from './scanned-support';
import { world } from './world';

/* The LLM names what the app could not work out, on a tap. Only the edges are fakes. */

vi.mock('../src/api/scan', () => import('./scan-edges').then((m) => m.scanApi));
vi.mock('../src/features/scan/ocr/paddle-engine', () =>
  import('./scan-edges').then((m) => m.paddleModule),
);
vi.mock('../src/features/attachments/image', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/attachments/image')>()),
  prepareImage: (await import('./scan-edges')).fakePrepare,
}));

const s = en.scan.scanned.naming;
const askRow = (n: number) => screen.queryByRole('button', { name: new RegExp(`^${s.ask(n)}`) });

let flat: Awaited<ReturnType<ReturnType<typeof world>['save']>>;

beforeEach(async () => {
  flat = await world().save();
  resetScanStatus();
  window.localStorage.clear();
  window.sessionStorage.clear();
  scanServer.reset(HOSTED);
  deviceOcr.reset();
  installBrowserPictures();
  useScanClock();
  URL.createObjectURL = vi.fn(() => 'blob:test/1');
  URL.revokeObjectURL = vi.fn();
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await resetAll();
});

/** A receipt read on the device: one name the app works out, two it does not. */
async function openReceipt(status: ScanStatusResponse | Error = HOSTED) {
  scanServer.status = status;
  deviceOcr.reads(
    receiptPage('CHKN BRST 3.50', 'KS TWL 12PK 8.25', 'FLAMIN CHKN 8.95', 'Total 20.70'),
  );
  renderAt('/group/scan');
  await choosePhotos(photo());
  await expectScanned();
}

async function ask(n: number) {
  const row = askRow(n);
  if (row === null) throw new Error(`no row to name ${n} items`);
  await userEvent.click(row);
}

describe('naming items with the LLM', () => {
  it('sends the names that were not worked out, and nothing before the tap', async () => {
    await openReceipt();
    expect(scanServer.namesAsked).toEqual([]);

    await ask(2);

    expect(scanServer.namesAsked).toEqual([['KS TWL 12PK', 'FLAMIN CHKN']]);
  });

  it('fills in the names and keeps the printed ones', async () => {
    scanServer.itemNames.set('KS TWL 12PK', 'Paper towels').set('FLAMIN CHKN', 'Hot chicken');
    await openReceipt();

    await ask(2);

    await vi.waitFor(() =>
      expect(itemRowNames()).toEqual([
        expect.stringMatching(/^Chicken breast CHKN BRST/),
        expect.stringMatching(/^Paper towels KS TWL 12PK/),
        expect.stringMatching(/^Hot chicken FLAMIN CHKN/),
      ]),
    );
    expect(askRow(2)).toBeNull();
  });

  it('keeps the names for the next receipts once the expense is saved', async () => {
    scanServer.itemNames.set('KS TWL 12PK', 'Paper towels');
    await openReceipt();
    await ask(2);
    await screen.findByText('Paper towels');

    await saveScanned('Shop');

    await vi.waitFor(async () =>
      expect(liveItemNames(await loadState(flat.groupId)).map((r) => r.data)).toEqual([
        { printed_name: 'KS TWL 12PK', name: 'Paper towels' },
      ]),
    );
  });

  it('says which names stay unknown, and does not offer them again', async () => {
    scanServer.itemNames.set('KS TWL 12PK', 'Paper towels');
    await openReceipt();

    await ask(2);

    expect(await screen.findByText(s.unknown(1))).toBeVisible();
    expect(askRow(1)).toBeNull();
  });

  it('can be tried again when the LLM does not answer', async () => {
    scanServer.namesFail = true;
    await openReceipt();

    await ask(2);

    expect(await screen.findByText(s.failed)).toBeVisible();
    expect(askRow(2)).toBeEnabled();
  });

  it('leaves alone a name that a person typed', async () => {
    await openReceipt();
    const sheet = await openItem('KS TWL 12PK');
    const field = sheet.getByRole('textbox', { name: en.sheets.item.name });
    await userEvent.clear(field);
    await userEvent.type(field, 'Kitchen roll');
    await userEvent.click(sheet.getByRole('button', { name: en.common.done }));

    await ask(1);

    expect(scanServer.namesAsked).toEqual([['FLAMIN CHKN']]);
  });

  it('is not offered where the server has no LLM', async () => {
    await openReceipt({ ...HOSTED, enabled: false } as ScanStatusResponse);

    expect(itemRowNames()).toHaveLength(3);
    expect(askRow(2)).toBeNull();
  });
});
