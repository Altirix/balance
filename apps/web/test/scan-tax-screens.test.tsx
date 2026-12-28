import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ScanDraft } from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetScanStatus } from '../src/features/scan/status';
import { en } from '../src/i18n/en';
import { costcoDraft } from './costco-support';
import { resetAll, chooseOption } from './helpers';
import { scanServer, serverAnswers, useScanClock } from './scan-edges';
import { choosePhotos, photo, readOnServerOnly } from './scan-screen-support';
import {
  closeItem,
  expectScanned,
  footerText,
  itemRowNames,
  openItem,
  sc,
  totalCheckSentence,
} from './scanned-support';
import { renderAt } from './render-at';
import { world } from './world';

/*
 * A receipt with tax codes, read by the scan server. Only the edges are fakes: the server
 * (`api/scan`) and the image pipeline.
 */

vi.mock('../src/api/scan', () => import('./scan-edges').then((m) => m.scanApi));
vi.mock('../src/features/attachments/image', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/attachments/image')>()),
  prepareImage: (await import('./scan-edges')).fakePrepare,
}));

beforeEach(async () => {
  await world().member('Dan', { joined: '2025-10-15' }).save();
  resetScanStatus();
  scanServer.reset();
  useScanClock();
  window.localStorage.clear();
  window.sessionStorage.clear();
  URL.createObjectURL = vi.fn(() => 'blob:test/1');
  URL.revokeObjectURL = vi.fn();
});
afterEach(async () => {
  vi.useRealTimers();
  await resetAll();
});

async function openReview(draft: ScanDraft) {
  scanServer.reads(draft);
  renderAt('/group/scan');
  await readOnServerOnly();
  await choosePhotos(photo());
  await serverAnswers();
  await expectScanned();
}

const item = en.sheets.item;
const charges = () => screen.getByRole('region', { name: sc.charges });

describe('Scanned receipt with tax codes (Costco UK)', () => {
  it('lists the items, the same ones combined, and the sums agree', async () => {
    await openReview(costcoDraft());
    // 45 lines on the receipt; the same item at the same price is one row with its count.
    expect(itemRowNames()).toHaveLength(39);
    expect(itemRowNames()).toContainEqual(expect.stringMatching(/^PITD MEDJOOL DATE ×2.* 8\.98$/));
    expect(footerText()).toBe(`${sc.footer} £ 454.75 · ${sc.footerTotal} £ 454.75`);
    expect(totalCheckSentence()).toBeNull();
  });

  it('shows the code of an item, its coupon, and its rate in the item sheet', async () => {
    await openReview(costcoDraft());
    const sheet = await openItem('PITD MEDJOOL DATE');
    expect(sheet.getByRole('textbox', { name: item.total })).toHaveValue('8.98');
    expect(sheet.getByRole('textbox', { name: item.discount })).toHaveValue('9.00');
    expect(sheet.getByRole('textbox', { name: item.eachLabel })).toHaveValue('8.99');
    expect(sheet.getByRole('combobox', { name: item.tax })).toHaveTextContent(item.taxRate('0'));
    await closeItem();
    expect(
      (await openItem('PURINA ONE 7.5KG')).getByRole('combobox', { name: item.tax }),
    ).toHaveTextContent(item.taxRate('20'));
  });

  it('moves an item to another tax code', async () => {
    await openReview(costcoDraft());
    const user = userEvent.setup();
    const sheet = await openItem('PURINA ONE 7.5KG', user);
    await chooseOption(sheet.getByRole('combobox', { name: item.tax }), item.taxRate('0'), user);
    expect(sheet.getByRole('combobox', { name: item.tax })).toHaveTextContent(item.taxRate('0'));
  });

  it('lists the tax of each code in the Charges card', async () => {
    await openReview(costcoDraft());
    expect(charges()).toHaveTextContent('32.74');
    expect(charges()).toHaveTextContent('20%');
  });

  it('a line with no readable code has no tax until one is chosen', async () => {
    await openReview(costcoDraft({ eggsCode: null }));
    const user = userEvent.setup();
    const sheet = await openItem('MEDIUM EGGS 5 DZN', user);
    const tax = sheet.getByRole('combobox', { name: item.tax });
    expect(tax).toHaveTextContent(item.noTax);
    await chooseOption(tax, item.taxRate('0'), user);
    expect(tax).toHaveTextContent(item.taxRate('0'));
  });
});

describe('Scanned receipt without tax codes', () => {
  it('has no Tax row on the items, and the tax in Charges', async () => {
    await openReview({
      currency: 'GBP',
      items: [{ name: 'Tea', quantity: 1, unit_minor: 500, line_minor: 500 }],
      tax_minor: 100,
      tax_included: false,
      tip_minor: 0,
      discount_minor: 0,
      total_minor: 600,
    });
    expect(charges()).toHaveTextContent('1.00');
    expect((await openItem('Tea')).queryByRole('combobox', { name: item.tax })).toBeNull();
    expect(footerText()).toBe(`${sc.footer} £ 6.00 · ${sc.footerTotal} £ 6.00`);
  });
});
