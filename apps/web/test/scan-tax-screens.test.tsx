import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from '../src/app/router';
import type { ScanDraft } from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { getScanStatus } from '../src/api/scan';
import { runScan } from '../src/features/scan/run';
import { resetScanStatus } from '../src/features/scan/status';
import { en } from '../src/i18n/en';
import { costcoDraft } from './costco-support';
import { seedWithDan } from './expenses-support';
import { resetAll } from './helpers';
import {
  closeItem,
  expectScanned,
  footerText,
  itemRowNames,
  openItem,
  sc,
} from './scanned-support';

vi.mock('../src/api/scan', () => ({
  getScanStatus: vi.fn(),
  startScan: vi.fn(),
  readScanJob: vi.fn(),
}));
vi.mock('../src/features/scan/run', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/scan/run')>()),
  runScan: vi.fn(),
}));

const status = vi.mocked(getScanStatus);
const scan = vi.mocked(runScan);

beforeEach(async () => {
  await seedWithDan();
  resetScanStatus();
  window.localStorage.clear();
  window.sessionStorage.clear();
  status.mockReset().mockResolvedValue({
    enabled: true,
    max_image_bytes: 2_097_152,
    max_image_side: 4096,
    scans_per_group_per_day: 20,
  });
  scan.mockReset();
  URL.createObjectURL = vi.fn(() => 'blob:test/1');
  URL.revokeObjectURL = vi.fn();
});
afterEach(resetAll);

async function openReview(draft: ScanDraft) {
  scan.mockResolvedValue({ kind: 'done', draft, warnings: [] });
  const router = createMemoryRouter(routes, { initialEntries: ['/group/scan'] });
  render(<App router={router} />);
  const input = await screen.findByTestId('scan-file-input');
  // External LLM only: turn it on, then turn on-device OCR off.
  await userEvent.click(await screen.findByRole('button', { name: 'External LLM' }));
  await userEvent.click(screen.getByRole('button', { name: 'On-device OCR' }));
  await userEvent.upload(input, new File(['x'], 'receipt.jpg', { type: 'image/jpeg' }));
  await expectScanned();
}

const item = en.sheets.item;
const charges = () => screen.getByRole('region', { name: sc.charges });

describe('Scanned receipt with tax codes (Costco UK)', () => {
  it('lists the items, the same ones combined, and the sums agree', async () => {
    await openReview(costcoDraft());
    // 45 lines on the receipt; the same item at the same price is one row with its count.
    expect(itemRowNames()).toHaveLength(39);
    expect(itemRowNames()).toContain('PITD MEDJOOL DATE ×2 8.98');
    expect(footerText()).toBe(`${sc.footer} £ 454.75 · ${sc.footerTotal} £ 454.75`);
    expect(screen.queryByRole('region', { name: en.scan.review.total })).toBeNull();
  });

  it('shows the code of an item, its coupon, and its rate in the item sheet', async () => {
    await openReview(costcoDraft());
    const sheet = await openItem('PITD MEDJOOL DATE');
    expect(sheet.getByRole('textbox', { name: item.total })).toHaveValue('8.98');
    expect(sheet.getByRole('textbox', { name: item.discount })).toHaveValue('9.00');
    expect(sheet.getByRole('textbox', { name: item.eachLabel })).toHaveValue('8.99');
    expect(sheet.getByRole('combobox', { name: item.tax })).toHaveDisplayValue(item.taxRate('0'));
    await closeItem();
    expect(
      (await openItem('PURINA ONE 7.5KG')).getByRole('combobox', { name: item.tax }),
    ).toHaveDisplayValue(item.taxRate('20'));
  });

  it('moves an item to another tax code', async () => {
    await openReview(costcoDraft());
    const user = userEvent.setup();
    const sheet = await openItem('PURINA ONE 7.5KG', user);
    await user.selectOptions(sheet.getByRole('combobox', { name: item.tax }), 'Z');
    expect(sheet.getByRole('combobox', { name: item.tax })).toHaveDisplayValue(item.taxRate('0'));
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
    expect(tax).toHaveDisplayValue(item.noTax);
    await user.selectOptions(tax, 'Z');
    expect(tax).toHaveDisplayValue(item.taxRate('0'));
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
