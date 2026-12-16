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
    expect(document.querySelector('.total-check')).toBeNull();
  }, 20_000);

  it('flags the copies even when the printed total agrees with the lines as they are', async () => {
    await openReview(draftOf([A, B, C, B, C, D], 1240));
    expect(itemRowNames()).toEqual([
      'Milk 2L 1.50',
      `Bread ×2${sc.flags.twice} 2.40`,
      `Eggs 12 ×2${sc.flags.twice} 6.00`,
      'Apples 2.50',
    ]);
    expect(document.querySelector('.total-check')).toBeNull();
  }, 20_000);

  it('does not flag one item bought twice', async () => {
    await openReview(draftOf([A, B, B, C], 690));
    expect(itemRowNames()).toEqual(['Milk 2L 1.50', 'Bread ×2 2.40', 'Eggs 12 3.00']);
  }, 20_000);
});

describe('a copy in the item sheet', () => {
  const twiceCard = () => screen.getByRole('region', { name: sc.twice.title });

  it('shows what removing the copy changes, and removes it', async () => {
    await openReview(draftOf([A, B, C, D, B, C, E], 1270));
    const user = userEvent.setup();
    await openItem('Bread', user);
    // Seven items now; five without the copied Bread and Eggs, as the printed total says.
    const rows = within(twiceCard())
      .getAllByRole('listitem')
      .map((r) => (r.textContent ?? '').replace(/\s+/g, ' '));
    expect(rows.slice(0, 3)).toEqual([
      `${sc.twice.now}7 items · £ 16.90`,
      `${sc.twice.without}5 items · £ 12.70`,
      `${sc.twice.printed}£ 12.70`,
    ]);
    await user.click(within(twiceCard()).getByRole('button', { name: sc.twice.remove }));
    // The sheet stays on Bread, now one, with no flag left to answer.
    expect(screen.queryByRole('region', { name: sc.twice.title })).toBeNull();
    await closeItem(user);
    expect(itemRowNames()).toEqual([
      'Milk 2L 1.50',
      'Bread 1.20',
      'Eggs 12 3.00',
      'Apples 2.50',
      'Cheese 4.50',
    ]);
    expect(document.querySelector('.total-check')).toBeNull();
  }, 20_000);

  it('keeps both, and asks no more', async () => {
    await openReview(draftOf([A, B, C, B, C, D], 1240));
    const user = userEvent.setup();
    await openItem('Bread', user);
    await user.click(within(twiceCard()).getByRole('button', { name: sc.twice.keep }));
    await closeItem(user);
    expect(itemRowNames()).toEqual([
      'Milk 2L 1.50',
      'Bread ×2 2.40',
      'Eggs 12 ×2 6.00',
      'Apples 2.50',
    ]);
  }, 20_000);
});

describe('the places of a combined item', () => {
  const p = () => sc.places;
  const where = () => en.sheets.item.places;

  it('takes one place off with "Not a", and splits all', async () => {
    await openReview(draftOf([A, B, D, B, C, B], 990));
    const user = userEvent.setup();
    let sheet = await openItem('Bread', user);
    expect(sheet.getByText(where().of(1, 3))).toBeVisible();
    await user.click(sheet.getByRole('button', { name: where().show(2, 3) }));
    expect(sheet.getByText(where().of(2, 3))).toBeVisible();
    await user.click(sheet.getByRole('button', { name: p().notA('Bread') }));
    // The sheet follows the two places left.
    expect(sheet.getByText(where().of(1, 2))).toBeVisible();
    await closeItem(user);
    expect(itemRowNames()).toEqual([
      'Milk 2L 1.50',
      'Bread ×2 2.40',
      'Bread 1.20',
      'Apples 2.50',
      'Eggs 12 3.00',
    ]);
    sheet = await openItem('Bread ×2', user);
    await user.click(sheet.getByRole('button', { name: p().splitAll(2) }));
    await closeItem(user);
    expect(itemRowNames().filter((n) => n.startsWith('Bread'))).toEqual([
      'Bread 1.20',
      'Bread 1.20',
      'Bread 1.20',
    ]);
  }, 20_000);

  it('combines a line with another read under another name', async () => {
    await openReview(draftOf([A, B, D], 520));
    const user = userEvent.setup();
    const sheet = await openItem('Milk 2L', user);
    await user.click(sheet.getByRole('button', { name: p().combine }));
    await user.click(sheet.getByRole('button', { name: p().combineWith('Apples', '£\u202f2.50') }));
    expect(sheet.getByText(where().of(1, 2))).toBeVisible();
    await closeItem(user);
    expect(itemRowNames()).toEqual(['Milk 2L ×2 4.00', 'Bread 1.20']);
  }, 20_000);
});

/** The red card of a printed total that the lines do not reach (board ScanItemsFlags). */
function totalCard(): HTMLElement {
  const card = document.querySelector<HTMLElement>('.total-check');
  if (card === null) throw new Error('no total card');
  return card;
}
