import { render, screen, within } from '@testing-library/react';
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

vi.mock('../src/api/scan', () => ({
  getScanStatus: vi.fn(),
  startScan: vi.fn(),
  readScanJob: vi.fn(),
}));
vi.mock('../src/features/scan/run', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/scan/run')>()),
  runScan: vi.fn(),
}));

const r = en.scan.review;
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
  await screen.findByRole('heading', { level: 1, name: r.heading });
}

const tax = () => screen.getByTestId('scan-tax') as HTMLDetailsElement;
const totals = () => screen.getByTestId('scan-totals');
const chip = (name: string, nth = 0) =>
  screen.getAllByRole('button', { name: new RegExp(`^Tax code of ${name}: `) })[nth] as HTMLElement;

describe('review of a receipt with tax codes (Costco UK)', () => {
  it('lists every item in one dense row with its price, coupon, and code chip', async () => {
    await openReview(costcoDraft());
    expect(screen.getAllByLabelText(en.common.itemName)).toHaveLength(45);
    // No card per item: rows are plain list items of one list.
    expect(document.querySelectorAll('.scan-line')).toHaveLength(45);
    expect(document.querySelectorAll('.scan-line.card')).toHaveLength(0);
    expect(screen.getAllByRole('button', { name: /^Tax code of / })).toHaveLength(45);
    const dates = screen
      .getAllByLabelText(en.common.itemName)
      .findIndex((el) => (el as HTMLInputElement).value === 'PITD MEDJOOL DATE');
    expect(screen.getAllByLabelText(en.common.price)[dates]).toHaveValue('8.99');
    expect(screen.getAllByLabelText(r.itemCoupon)[dates]).toHaveValue('4.50');
    expect(chip('PITD MEDJOOL DATE')).toHaveTextContent('Z');
    expect(chip('PURINA ONE 7.5KG')).toHaveTextContent('A');
  });

  it('a tap on the chip cycles A, Z, none, and the sum follows', async () => {
    await openReview(costcoDraft());
    const purina = chip('PURINA ONE 7.5KG');
    expect(purina).toHaveAccessibleName(r.taxChipLabel('PURINA ONE 7.5KG', 'A'));
    await userEvent.click(purina);
    expect(purina).toHaveTextContent('Z');
    expect(within(totals()).getByText('£ 454.75')).toBeVisible();
    await userEvent.click(purina);
    expect(purina).toHaveTextContent('-');
    expect(purina).toHaveAccessibleName(r.taxChipLabel('PURINA ONE 7.5KG', null));
    await userEvent.click(purina);
    expect(purina).toHaveTextContent('A');
  });

  it('states items, coupons, tax, and the total, and says that every check agrees', async () => {
    await openReview(costcoDraft());
    const t = within(totals());
    expect(t.getByText(r.totalsItems(45))).toBeVisible();
    expect(t.getByText('£ 472.01')).toBeVisible();
    expect(t.getByText(r.totalsCoupons).nextSibling).toHaveTextContent('-£ 50.00');
    expect(t.getByText(r.totalsTaxOnTop).nextSibling).toHaveTextContent('£ 32.74');
    expect(t.getByText(r.totalsToPay).nextSibling).toHaveTextContent('£ 454.75');
    expect(document.getElementById('scan-total-check')).toHaveTextContent(r.totalMatch('£ 454.75'));
    expect(screen.getByText(r.checksAgree)).toBeVisible();
    expect(screen.getByTestId('scan-tax-mode')).toHaveTextContent(r.taxModeOnTop);
  });

  it('collapses the tax table while every check agrees, and still opens it', async () => {
    await openReview(costcoDraft());
    expect(tax().open).toBe(false);
    expect(tax()).toHaveTextContent(r.taxTableSummary(2, true));
    await userEvent.click(within(tax()).getByText(/^Tax by code/));
    expect(tax().open).toBe(true);
    // Code, rate, and tax of each row, with its lines and net.
    expect(screen.getByLabelText(r.taxGroupCodeFor(1))).toHaveValue('A');
    expect(screen.getByLabelText(r.taxGroupRateFor(1))).toHaveValue('20');
    expect(screen.getByLabelText(r.taxGroupTaxFor(1))).toHaveValue('32.74');
    expect(screen.getByLabelText(r.taxGroupTaxFor(2))).toHaveValue('0.00');
    expect(within(tax()).getByText(r.taxGroupNet('£ 163.74', 14))).toBeVisible();
    expect(within(tax()).getByText(r.taxGroupNet('£ 258.27', 31))).toBeVisible();
    expect(screen.getByTestId('scan-untyped-tax')).toHaveTextContent(r.untypedTax('£ 0.00'));
  });

  it('opens the table and names the number that is off when a tax amount is wrong', async () => {
    await openReview(costcoDraft());
    const field = screen.getByLabelText(r.taxGroupTaxFor(1));
    await userEvent.clear(field);
    await userEvent.type(field, '30.00');
    expect(tax().open).toBe(true);
    expect(tax()).toHaveTextContent(r.taxTableSummary(2, false));
    const checks = screen.getByTestId('scan-checks');
    expect(checks).toHaveTextContent(r.checksOff);
    expect(checks).toHaveTextContent(en.scan.warnings.tax_groups_mismatch);
    expect(checks).toHaveTextContent(r.checkTaxDiffMore('£ 2.74'));
    expect(screen.queryByText(r.checksAgree)).toBeNull();
    // The total check is off too, with its own sentence.
    expect(document.getElementById('scan-total-check')).toHaveTextContent(
      r.mismatchHigher('£ 2.74'),
    );
  });

  it('a line with no readable code leaves a table check off until the chip sets it', async () => {
    await openReview(costcoDraft({ eggsCode: null }));
    expect(chip('MEDIUM EGGS 5 DZN')).toHaveTextContent('-');
    expect(tax().open).toBe(true);
    expect(screen.getByTestId('scan-checks')).toHaveTextContent(
      en.scan.warnings.tax_group_net_mismatch,
    );
    expect(screen.getByTestId('scan-checks')).toHaveTextContent(r.checkOfCode('Z'));
    await userEvent.click(chip('MEDIUM EGGS 5 DZN'));
    await userEvent.click(chip('MEDIUM EGGS 5 DZN'));
    expect(chip('MEDIUM EGGS 5 DZN')).toHaveTextContent('Z');
    expect(screen.getByText(r.checksAgree)).toBeVisible();
  });

  it('adds and removes a tax row, and a removed code leaves its lines with none', async () => {
    await openReview(costcoDraft());
    await userEvent.click(within(tax()).getByText(/^Tax by code/));
    await userEvent.click(screen.getByRole('button', { name: r.addTaxGroup }));
    expect(screen.getByLabelText(r.taxGroupCodeFor(3))).toHaveValue('B');
    await userEvent.click(screen.getByRole('button', { name: r.deleteTaxGroup('B') }));
    expect(screen.queryByLabelText(r.taxGroupCodeFor(3))).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: r.deleteTaxGroup('Z') }));
    expect(chip('PITD MEDJOOL DATE')).toHaveTextContent('-');
    expect(chip('PURINA ONE 7.5KG')).toHaveTextContent('A');
  });

  it('the switch is bound to the tax mode and says it in words', async () => {
    await openReview(costcoDraft());
    const sw = screen.getByRole('switch', { name: r.taxIncluded });
    expect(sw).not.toBeChecked();
    await userEvent.click(sw);
    expect(sw).toBeChecked();
    expect(screen.getByTestId('scan-tax-mode')).toHaveTextContent(r.taxModeIncluded);
    expect(within(totals()).getByText(r.totalsTaxIncluded)).toBeVisible();
    // The lines no longer need the tax on top: the printed total is now below them.
    expect(document.getElementById('scan-total-check')).toHaveAttribute('data-check', 'mismatch');
  });
});

describe('review of a receipt without tax codes', () => {
  it('shows no chip and an empty tax table that a row can be added to', async () => {
    await openReview({
      currency: 'GBP',
      items: [{ name: 'Tea', quantity: 1, unit_minor: 500, line_minor: 500 }],
      tax_minor: 100,
      tax_included: false,
      tip_minor: 0,
      discount_minor: 0,
      total_minor: 600,
    });
    expect(screen.queryByRole('button', { name: /^Tax code of / })).toBeNull();
    expect(tax()).toHaveTextContent(r.taxTableSummary(0, true));
    expect(within(totals()).getByText(r.totalsToPay).nextSibling).toHaveTextContent('£ 6.00');
    expect(screen.getByText(r.checksAgree)).toBeVisible();
  });
});
