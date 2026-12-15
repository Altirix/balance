import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from '../src/app/router';
import type { ScanDraft } from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { getScanStatus } from '../src/api/scan';
import { resetScanStatus } from '../src/features/scan/status';
import { runScan } from '../src/features/scan/run';
import { en } from '../src/i18n/en';
import { totalsBarView, lineDetailsNeeded } from '../src/screens/scan/review-lines';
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

const s = en.scan;
const r = s.review;

beforeEach(async () => {
  await seedWithDan();
  resetScanStatus();
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.mocked(getScanStatus).mockReset().mockResolvedValue({
    enabled: true,
    max_image_bytes: 2_097_152,
    max_image_side: 4096,
    scans_per_group_per_day: 20,
  });
});
afterEach(resetAll);

/** A receipt of `count` lines. Line 3 has a quantity of 4 and line 5 a coupon. */
function draftOf(count: number): ScanDraft {
  const items = Array.from({ length: count }, (_, i) => ({
    name: `Item ${i + 1}`,
    quantity: i === 2 ? 4 : 1,
    unit_minor: 100,
    line_minor: i === 2 ? 400 : 100,
    ...(i === 4 ? { coupon_minor: 20 } : {}),
  }));
  const sum = items.reduce((n, x) => n + x.line_minor, 0) - 20;
  return {
    currency: 'GBP',
    items,
    tax_minor: 0,
    tax_included: false,
    tip_minor: 0,
    discount_minor: 0,
    total_minor: sum,
  } as ScanDraft;
}

async function openReview(draft: ScanDraft) {
  vi.mocked(runScan).mockResolvedValue({ kind: 'done', draft, warnings: [] });
  render(<App router={createMemoryRouter(routes, { initialEntries: ['/group/scan'] })} />);
  // External LLM only: turn it on, then turn on-device OCR off.
  await userEvent.click(await screen.findByRole('button', { name: 'External LLM' }));
  await userEvent.click(screen.getByRole('button', { name: 'On-device OCR' }));
  await userEvent.upload(
    await screen.findByTestId('scan-file-input'),
    new File(['x'], 'r.jpg', { type: 'image/jpeg' }),
  );
  await screen.findByRole('heading', { level: 1, name: r.heading });
}

const toggle = (name: string) => screen.getByRole('button', { name: r.lineDetails(name) });

describe('scan review with many lines', () => {
  it('shows 56 lines as one row each, with the details shut unless they hold a value', async () => {
    await openReview(draftOf(56));
    expect(screen.getAllByLabelText(en.common.itemName)).toHaveLength(56);
    expect(screen.getAllByRole('button', { name: /^Quantity and coupon of / })).toHaveLength(56);
    // Line 3 has a quantity and line 5 a coupon: their details open by themselves.
    expect(toggle('Item 3')).toHaveAttribute('aria-expanded', 'true');
    expect(toggle('Item 5')).toHaveAttribute('aria-expanded', 'true');
    expect(toggle('Item 1')).toHaveAttribute('aria-expanded', 'false');
    expect(toggle('Item 2')).toHaveAttribute('aria-expanded', 'false');
    const closed = document.getElementById(toggle('Item 1').getAttribute('aria-controls') ?? '');
    expect(closed).toHaveAttribute('hidden');
    const open = document.getElementById(toggle('Item 3').getAttribute('aria-controls') ?? '');
    expect(open).not.toHaveAttribute('hidden');
    expect(within(open as HTMLElement).getByLabelText(r.itemQuantity)).toHaveValue('4');
  });

  it('opens and shuts the details of a line on tap', async () => {
    await openReview(draftOf(3));
    await userEvent.click(toggle('Item 1'));
    expect(toggle('Item 1')).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(toggle('Item 1'));
    expect(toggle('Item 1')).toHaveAttribute('aria-expanded', 'false');
  });

  it('opens the details by itself when a value there is wrong, and keeps them open while typing', async () => {
    await openReview(draftOf(3));
    await userEvent.click(toggle('Item 1'));
    const row = toggle('Item 1').closest('li') as HTMLElement;
    const coupon = within(row).getByLabelText(r.itemCoupon);
    // A coupon above the price is wrong: the details stay open until it is fixed.
    await userEvent.type(coupon, '5');
    expect(toggle('Item 1')).toHaveAttribute('aria-expanded', 'true');
    expect(toggle('Item 1')).toBeDisabled();
    await userEvent.clear(coupon);
    expect(toggle('Item 1')).toHaveAttribute('aria-expanded', 'true');
    expect(toggle('Item 1')).toBeEnabled();
    await userEvent.click(toggle('Item 1'));
    expect(toggle('Item 1')).toHaveAttribute('aria-expanded', 'false');
  });

  it('shows the lines total against the receipt total in a bar that stays in view', async () => {
    await openReview(draftOf(5));
    const bar = screen.getByTestId('scan-totals-bar');
    expect(bar).toHaveAttribute('data-state', 'ok');
    expect(bar).toHaveTextContent('Adds up to £ 7.80. Receipt total £ 7.80.');
    await userEvent.clear(screen.getByLabelText(r.total));
    await userEvent.type(screen.getByLabelText(r.total), '9.00');
    expect(screen.getByTestId('scan-totals-bar')).toHaveAttribute('data-state', 'bad');
    expect(screen.getByTestId('scan-totals-bar')).toHaveTextContent(
      'Adds up to £ 7.80. Receipt total £ 9.00, £ 1.20 more.',
    );
  });

  it('links the error summary to the first row with a problem and focuses it', async () => {
    await openReview(draftOf(56));
    const prices = screen.getAllByLabelText(en.common.price);
    await userEvent.clear(prices[40] as HTMLElement);
    await userEvent.type(prices[40] as HTMLElement, 'abc');
    await userEvent.clear(prices[50] as HTMLElement);
    await userEvent.click(screen.getByRole('button', { name: r.save }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(r.fixErrors);
    // The submit moved focus to the first bad row; the link brings it back after a scroll.
    expect(prices[40]).toHaveFocus();
    (document.activeElement as HTMLElement).blur();
    await userEvent.click(within(alert).getByRole('button', { name: r.fixErrorsGo }));
    expect(prices[40]).toHaveFocus();
    expect(prices[40]).toHaveAttribute('aria-invalid', 'true');
  });
});

describe('review line helpers', () => {
  it('takes no quantity, a quantity of 1 and no coupon as the default', () => {
    const base = { kind: 'item' as const, quantity: '', coupon: '' };
    expect(lineDetailsNeeded(base, undefined)).toBe(false);
    expect(lineDetailsNeeded({ ...base, quantity: '1' }, undefined)).toBe(false);
    expect(lineDetailsNeeded({ ...base, quantity: '2' }, undefined)).toBe(true);
    expect(lineDetailsNeeded({ ...base, coupon: '0.50' }, undefined)).toBe(true);
    expect(lineDetailsNeeded(base, { quantity: true })).toBe(true);
    expect(lineDetailsNeeded({ ...base, kind: 'discount' as const, coupon: '1' }, undefined)).toBe(
      false,
    );
  });

  it('words the totals bar for a match, a mismatch, a missing total, and a bad line', () => {
    expect(totalsBarView({ kind: 'match', computed: 1000, stated: 1000 }, 'GBP')).toEqual({
      state: 'ok',
      text: 'Adds up to £\u202f10.00. Receipt total £\u202f10.00.',
    });
    expect(
      totalsBarView({ kind: 'mismatch', computed: 1000, stated: 900, difference: -100 }, 'GBP'),
    ).toEqual({
      state: 'bad',
      text: 'Adds up to £\u202f10.00. Receipt total £\u202f9.00, £\u202f1.00 less.',
    });
    expect(totalsBarView({ kind: 'no_stated_total', computed: 1000 }, 'GBP').state).toBe('idle');
    expect(totalsBarView(null, 'GBP')).toEqual({ state: 'bad', text: r.barIncomplete });
  });
});
