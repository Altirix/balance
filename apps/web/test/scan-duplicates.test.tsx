import { render, screen, waitFor, within } from '@testing-library/react';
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
import { seedWithDan } from './expenses-support';
import { resetAll } from './helpers';

/*
 * The duplicate check of the review: a stretch of lines read twice from two photos of the same
 * part of a long receipt is marked, with the printed facts now and without it, and one tap
 * removes it. The photo here comes from the gallery (the server path): the check looks only at
 * the lines.
 */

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
const d = r.duplicates;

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

const item = (name: string, minor: number) => ({
  name,
  quantity: 1,
  unit_minor: minor,
  line_minor: minor,
});

function draftOf(names: readonly [string, number][], total: number): ScanDraft {
  return {
    currency: 'GBP',
    items: names.map(([n, m]) => item(n, m)),
    tax_minor: 0,
    tax_included: false,
    tip_minor: 0,
    discount_minor: 0,
    total_minor: total,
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

const A: [string, number] = ['Milk 2L', 150];
const B: [string, number] = ['Bread', 120];
const C: [string, number] = ['Eggs 12', 300];
const D: [string, number] = ['Apples', 250];
const E: [string, number] = ['Cheese', 450];

describe('duplicate check of the review', () => {
  it('marks a stretch read twice, shows the facts before and after, and removes it on a tap', async () => {
    // Printed: A B C D E = 12.70. Read: A B C D B C E.
    await openReview(draftOf([A, B, C, D, B, C, E], 1270));
    const card = await screen.findByTestId('scan-duplicate');
    expect(card).toHaveTextContent(d.message(5, 6, 2, 3));
    expect(within(card).getByTestId('duplicate-now')).toHaveTextContent(d.totalDiffers('£ 4.20'));
    expect(within(card).getByTestId('duplicate-after')).toHaveTextContent(d.totalAgrees);
    expect(card).toHaveTextContent(d.backed);
    expect(card).toHaveAttribute('data-backed', 'yes');
    // The two copies carry the mark; the lines they repeat do not.
    const marked = document.querySelectorAll('.scan-line[data-duplicate="copy"]');
    expect(marked).toHaveLength(2);
    expect(screen.getAllByLabelText(en.common.itemName)).toHaveLength(7);

    await userEvent.click(within(card).getByRole('button', { name: d.remove }));
    await waitFor(() => expect(screen.queryByTestId('scan-duplicates')).toBeNull());
    expect(screen.getAllByLabelText(en.common.itemName)).toHaveLength(5);
    expect(screen.getByText(d.removed(2))).toBeInTheDocument();
  }, 20_000);

  it('keeps the lines and says so when the printed numbers agree with them as they are', async () => {
    // Printed: A B C B C D = 12.40: the same two items were bought twice.
    await openReview(draftOf([A, B, C, B, C, D], 1240));
    const card = await screen.findByTestId('scan-duplicate');
    expect(card).toHaveTextContent(d.kept);
    expect(card).toHaveAttribute('data-backed', 'no');
    expect(screen.getAllByLabelText(en.common.itemName)).toHaveLength(6);
  }, 20_000);

  it('does not mark one item bought twice', async () => {
    await openReview(draftOf([A, B, B, C], 690));
    await screen.findAllByLabelText(en.common.itemName);
    expect(screen.queryByTestId('scan-duplicates')).toBeNull();
  }, 20_000);
});
