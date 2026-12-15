import { render, screen } from '@testing-library/react';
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
import { closeItem, itemRowNames, openItem, sc } from './scanned-support';

/*
 * Lines read twice (board ScanItemsFlags): a stretch of lines read twice from two photos of the
 * same part of a long receipt is flagged "Read twice?" on its lines, and the total card says
 * what the lines add up to against the printed total. The photo here comes from the gallery (the server path): the check looks only at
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
  await screen.findByRole('heading', { level: 1, name: en.scan.scanned.title });
}

const A: [string, number] = ['Milk 2L', 150];
const B: [string, number] = ['Bread', 120];
const C: [string, number] = ['Eggs 12', 300];
const D: [string, number] = ['Apples', 250];
const E: [string, number] = ['Cheese', 450];

describe('lines read twice', () => {
  it('flags a stretch read twice, and one fewer of each puts the total right', async () => {
    await openReview(draftOf([A, B, C, D, B, C, E], 1270));
    expect(itemRowNames()).toEqual([
      'Milk 2L 1.50',
      `Bread ×2${sc.flags.twice} 2.40`,
      `Eggs 12 ×2${sc.flags.twice} 6.00`,
      'Apples 2.50',
      'Cheese 4.50',
    ]);
    // The lines come to £ 4.20 more than the printed total: the red total card says so.
    expect(totalCard()).toHaveTextContent('£ 4.20');
    const user = userEvent.setup();
    for (const name of ['Bread', 'Eggs 12']) {
      const sheet = await openItem(name, user);
      await user.click(sheet.getByRole('button', { name: en.sheets.item.less }));
      await closeItem(user);
    }
    expect(itemRowNames()).toEqual([
      'Milk 2L 1.50',
      `Bread${sc.flags.twice} 1.20`,
      `Eggs 12${sc.flags.twice} 3.00`,
      'Apples 2.50',
      'Cheese 4.50',
    ]);
    expect(document.querySelector('.scanned__total')).toBeNull();
  }, 20_000);

  it('flags the copies even when the printed total agrees with the lines as they are', async () => {
    await openReview(draftOf([A, B, C, B, C, D], 1240));
    expect(itemRowNames()).toEqual([
      'Milk 2L 1.50',
      `Bread ×2${sc.flags.twice} 2.40`,
      `Eggs 12 ×2${sc.flags.twice} 6.00`,
      'Apples 2.50',
    ]);
    expect(document.querySelector('.scanned__total')).toBeNull();
  }, 20_000);

  it('does not flag one item bought twice', async () => {
    await openReview(draftOf([A, B, B, C], 690));
    expect(itemRowNames()).toEqual(['Milk 2L 1.50', 'Bread ×2 2.40', 'Eggs 12 3.00']);
  }, 20_000);
});

/** The red card of a printed total that the lines do not reach (board ScanItemsFlags). */
function totalCard(): HTMLElement {
  const card = document.querySelector<HTMLElement>('.scanned__total');
  if (card === null) throw new Error('no total card');
  return card;
}
