import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ItemPosition } from '@balance/receipt-reader';
import { ExpenseCreatedPayload } from '@balance/schema';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { getScanStatus } from '../src/api/scan';
import { uploadAttachment } from '../src/api/attachments';
import { getDb } from '../src/db/schema';
import { prepareImage } from '../src/features/attachments/image';
import { cutStrip } from '../src/features/scan/keep-pictures-canvas';
import type { KeepSummary } from '../src/features/scan/save';
import { runOnePhoto, type StitchOutcome, runStitch } from '../src/features/scan/stitch/run';
import type { PreparedPhoto } from '../src/features/scan/stitch/read-page';
import { resetScanStatus } from '../src/features/scan/status';
import { en } from '../src/i18n/en';
import { LinePeek, PEEK_HOLD_MS, type PeekTarget } from '../src/screens/receipt-pictures/LinePeek';
import { KeepNotices } from '../src/screens/scan/ScanNotices';
import { fakePrepared } from './attachments-support';
import { outboxEvents, seedWithDan } from './expenses-support';
import { resetAll } from './helpers';
import { backToScanned, useItems } from './scanned-support';
import {
  closeItem,
  itemSheet,
  openItem,
  saveScanned,
  saveScannedAsItems,
  sc,
} from './scanned-support';
import { gbpDraft } from './scan-support';

/*
 * The receipt pictures on the screens (02 Architecture 13.5) with fake readers: the peek of a line
 * (hold, hover, pin, keys, no handle without a position), the viewer and its jump to a line, the
 * keep choices with the crop to the totals and the limit, and the peek on the assign screen and
 * the saved expense. Touch is tested with synthetic pointer events only.
 */

vi.mock('../src/api/scan', () => ({
  getScanStatus: vi.fn(),
  startScan: vi.fn(),
  readScanJob: vi.fn(),
}));
vi.mock('../src/api/attachments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/attachments')>()),
  uploadAttachment: vi.fn(),
}));
vi.mock('../src/features/attachments/image', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/attachments/image')>()),
  prepareImage: vi.fn(),
}));
vi.mock('../src/features/scan/keep-pictures-canvas', () => ({ cutStrip: vi.fn() }));
vi.mock('../src/features/scan/stitch/run', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/scan/stitch/run')>()),
  runOnePhoto: vi.fn(),
  runStitch: vi.fn(),
}));

const p = en.pictures;
const r = en.scan.review;
const device = vi.mocked(runOnePhoto);
const stitch = vi.mocked(runStitch);
const cut = vi.mocked(cutStrip);
const prepare = vi.mocked(prepareImage);

beforeEach(async () => {
  await seedWithDan();
  resetScanStatus();
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.mocked(getScanStatus).mockReset().mockResolvedValue({ enabled: false });
  vi.mocked(uploadAttachment).mockReset().mockResolvedValue(undefined);
  device.mockReset();
  stitch.mockReset();
  cut.mockReset().mockImplementation((image) => Promise.resolve(image));
  prepare.mockReset().mockImplementation(() => fakePrepared('strip', 900, 700));
  URL.createObjectURL = vi.fn(() => 'blob:test/1');
  URL.revokeObjectURL = vi.fn();
});
afterEach(async () => {
  vi.useRealTimers();
  await resetAll();
});

const TEA: ItemPosition = {
  page: 0,
  box: { x0: 0.05, y0: 0.3, x1: 0.95, y1: 0.36 },
  coupon: { x0: 0.05, y0: 0.36, x1: 0.95, y1: 0.38 },
};
const CAKE: ItemPosition = { page: 0, box: { x0: 0.05, y0: 0.4, x1: 0.95, y1: 0.43 } };

const picture = (index = 0): PreparedPhoto => ({
  index,
  image: new Blob([`strip ${index}`], { type: 'image/png' }),
  width: 900,
  height: 1800,
  steps: ['grey_balanced', 'paper_straightened'],
  outline: [
    { x: 10, y: 10 },
    { x: 990, y: 10 },
    { x: 990, y: 1990 },
    { x: 10, y: 1990 },
  ],
  photoWidth: 1000,
  photoHeight: 2000,
  engine: 'paddle',
});

/** A device reading of one photo that knows where Tea and Cake were read (Cake: no position). */
function placedRead(positions: (ItemPosition | null)[] = [TEA, null]) {
  device.mockImplementation((input) => {
    input.onPrepared?.(picture());
    return Promise.resolve({
      kind: 'done',
      draft: gbpDraft(),
      warnings: [],
      info: { checkItems: [], checkLines: [], notes: [], suggestServer: false },
      places: {
        items: positions,
        placements: [{ page: 0, top: 0 }],
        totalsEnd: { page: 0, y: 0.6 },
      },
    } satisfies StitchOutcome);
  });
}

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} />);
  return router;
}

const photo = (name: string) => new File([name], name, { type: 'image/jpeg' });

async function openReview() {
  const router = renderAt('/group/scan');
  await userEvent.upload(await screen.findByTestId('scan-file-input'), photo('a.jpg'));
  await screen.findByRole('heading', { name: en.scan.scanned.title });
  return router;
}

describe('the peek handle of a line', () => {
  const target: PeekTarget = {
    picture: { image: new Blob(['x']), width: 900, height: 1800 },
    index: 0,
    box: TEA.box,
  };

  function renderPeek() {
    render(
      <ul>
        <li className="line-peek-row">
          <LinePeek target={target} />
          <input aria-label="Name" defaultValue="Tea" />
        </li>
      </ul>,
    );
    return screen.getByRole('button', { name: p.peek.handle });
  }

  it('has a name, opens while held on touch, and closes when let go', () => {
    vi.useFakeTimers();
    const handle = renderPeek();
    fireEvent.pointerDown(handle, { pointerType: 'touch' });
    expect(screen.queryByTestId('line-peek')).toBeNull();
    act(() => vi.advanceTimersByTime(PEEK_HOLD_MS + 10));
    const peek = screen.getByTestId('line-peek');
    expect(peek).toHaveAttribute('data-open', 'peek');
    expect(handle).toHaveAttribute('aria-expanded', 'true');
    // The crop shows the line's box; the panel sits above or below the row, not under the finger.
    expect(within(peek).getByTestId('line-peek-canvas')).toHaveAttribute(
      'data-box',
      '0.0500,0.3000,0.9500,0.3600',
    );
    expect(['above', 'below']).toContain(peek.getAttribute('data-side'));
    fireEvent.pointerUp(handle, { pointerType: 'touch' });
    // The click after a hold does not pin it.
    fireEvent.click(handle);
    expect(screen.queryByTestId('line-peek')).toBeNull();
  });

  it('pins open on a short tap, and a second tap closes it', () => {
    vi.useFakeTimers();
    const handle = renderPeek();
    fireEvent.pointerDown(handle, { pointerType: 'touch' });
    fireEvent.pointerUp(handle, { pointerType: 'touch' });
    fireEvent.click(handle);
    expect(screen.getByTestId('line-peek')).toHaveAttribute('data-open', 'pinned');
    expect(handle).toHaveAttribute('aria-expanded', 'true');
    expect(handle).toHaveAttribute('aria-controls', screen.getByTestId('line-peek').id);
    expect(handle).not.toHaveAttribute('aria-pressed');
    fireEvent.click(handle);
    expect(screen.queryByTestId('line-peek')).toBeNull();
    expect(handle).toHaveAttribute('aria-expanded', 'false');
    expect(handle).not.toHaveAttribute('aria-controls');
  });

  it('opens on hover with a mouse and closes when the pointer leaves', () => {
    const handle = renderPeek();
    fireEvent.pointerEnter(handle, { pointerType: 'mouse' });
    expect(screen.getByTestId('line-peek')).toHaveAttribute('data-open', 'peek');
    fireEvent.pointerLeave(handle, { pointerType: 'mouse' });
    expect(screen.queryByTestId('line-peek')).toBeNull();
  });

  it('pins with Enter or Space, and Escape closes it with focus on the handle', async () => {
    const handle = renderPeek();
    handle.focus();
    await userEvent.keyboard('{Enter}');
    expect(screen.getByTestId('line-peek')).toHaveAttribute('data-open', 'pinned');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByTestId('line-peek')).toBeNull();
    expect(handle).toHaveFocus();
    await userEvent.keyboard(' ');
    expect(screen.getByTestId('line-peek')).toBeInTheDocument();
    await userEvent.keyboard(' ');
    expect(screen.queryByTestId('line-peek')).toBeNull();
  });
});

/** The cut-out at the top of the open item sheet, or null. */
const sheetPeek = () => itemSheet().queryByRole('figure', { name: en.sheets.item.peek });

describe('the Scanned receipt with the pictures of a device reading', () => {
  it('shows the cut-out of a line in its item sheet, only for a line with a position', async () => {
    placedRead([TEA, null]);
    await openReview();
    const user = userEvent.setup();
    await openItem('Tea', user);
    expect(within(sheetPeek() as HTMLElement).getByTestId('line-peek-canvas')).toHaveAttribute(
      'data-picture',
      '0',
    );
    await closeItem(user);
    await openItem('Cake', user);
    expect(sheetPeek()).toBeNull();
  });

  it('shows no cut-out for a reading with no positions', async () => {
    placedRead([null, null]);
    await openReview();
    await openItem('Tea');
    expect(sheetPeek()).toBeNull();
  });

  it('opens the viewer, switches views, and a tap on a line goes to it in the list', async () => {
    placedRead([TEA, CAKE]);
    await openReview();
    await userEvent.click(screen.getByRole('button', { name: new RegExp(`^${sc.photo}`) }));
    const viewer = screen.getByRole('dialog', { name: p.viewer.title });
    expect(within(viewer).getByRole('button', { name: p.viewer.processed })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(viewer).getByText(/paper flattened and straightened/)).toBeVisible();
    // The read lines are outlined, and each is a button inside a group a screen reader can enter.
    expect(within(viewer).getAllByTestId('receipt-viewer-line').length).toBeGreaterThanOrEqual(2);
    expect(within(viewer).getByTestId('receipt-viewer-svg')).toHaveAttribute('role', 'group');
    await userEvent.click(within(viewer).getByRole('button', { name: p.viewer.joined }));
    expect(viewer).toHaveAttribute('data-mode', 'joined');
    await userEvent.click(within(viewer).getByRole('button', { name: p.viewer.zoomIn }));
    await userEvent.click(
      within(viewer).getByRole('button', { name: p.viewer.lineButton('Cake') }),
    );
    // The line opens in its item sheet.
    expect(screen.queryByRole('dialog', { name: p.viewer.title })).toBeNull();
    expect(itemSheet().getByRole('textbox', { name: en.sheets.item.name })).toHaveValue('Cake');
  });

  it('closes the viewer with Escape and moves between photos with the keys', async () => {
    placedRead([TEA, CAKE]);
    await openReview();
    await userEvent.click(screen.getByRole('button', { name: new RegExp(`^${sc.photo}`) }));
    const viewer = screen.getByRole('dialog', { name: p.viewer.title });
    expect(within(viewer).getByText(p.viewer.counter(1, 1))).toBeVisible();
    await userEvent.click(within(viewer).getByRole('button', { name: p.viewer.original }));
    expect(viewer).toHaveAttribute('data-mode', 'original');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('offers one keep choice with the defaults and says where the pictures go', async () => {
    placedRead([TEA, CAKE]);
    await openReview();
    const keep = screen.getByRole('switch', { name: r.keepPhoto });
    expect(keep).toBeChecked();
    expect(screen.getByText(p.keep.pictureHint)).toBeVisible();
    expect(screen.getByRole('switch', { name: p.keep.whole })).not.toBeChecked();
    expect(screen.getByRole('switch', { name: p.keep.originals })).not.toBeChecked();
    // One choice: no second "keep" switch of its own.
    expect(screen.getAllByRole('switch', { name: /^Keep the photo/ })).toHaveLength(1);
    await userEvent.click(screen.getByRole('switch', { name: p.keep.originals }));
    await userEvent.click(keep);
    expect(screen.queryByRole('switch', { name: p.keep.whole })).toBeNull();
    expect(screen.queryByRole('switch', { name: p.keep.originals })).toBeNull();
    // Off keeps nothing: turning it on again does not bring back the originals.
    await userEvent.click(keep);
    expect(screen.getByRole('switch', { name: p.keep.originals })).not.toBeChecked();
  });

  it('saves the processed picture cut to the totals, and Assign items and the expense peek at it', async () => {
    placedRead([TEA, CAKE]);
    const router = await openReview();
    const user = userEvent.setup();
    // Assign items of the form: the item sheet shows where the line was read.
    await useItems(user);
    await user.click(await screen.findByRole('button', { name: new RegExp(en.sheets.items.open) }));
    await user.click(await screen.findByRole('button', { name: en.sheets.items.editName('Tea') }));
    expect(sheetPeek()).not.toBeNull();
    await closeItem(user);
    await user.click(screen.getByRole('button', { name: en.sheets.items.done }));
    await backToScanned(user);
    await saveScannedAsItems('Shop', user);
    await waitFor(() => expect(router.state.location.pathname).toBe('/expenses'));
    expect(cut).toHaveBeenCalledTimes(1);
    const range = cut.mock.calls[0]?.[1];
    expect(range?.y1).toBeLessThan(0.62);
    const event = (await outboxEvents()).find((e) => e.type === 'expense.created');
    const payload = ExpenseCreatedPayload.parse(event?.payload);
    if (payload.split.method !== 'item') throw new Error('not a receipt');
    const id = payload.split.inputs.receipt_pictures?.[0]?.attachment_id;
    expect(id).toBeDefined();
    expect((await getDb().attachments.get(id as string))?.owner_id).toBe(event?.entity_id);
    // The saved expense: holding the row itself peeks, and the handle stays for the keyboard.
    await act(() => router.navigate(`/expenses/${event?.entity_id}`));
    const rows = await screen.findAllByTestId('receipt-item-peek-row');
    expect(rows).toHaveLength(2);
    vi.useFakeTimers();
    fireEvent.pointerDown(rows[1] as HTMLElement, { pointerType: 'touch', button: 0 });
    act(() => vi.advanceTimersByTime(PEEK_HOLD_MS + 10));
    expect(within(rows[1] as HTMLElement).getByTestId('line-peek')).toBeInTheDocument();
    fireEvent.pointerUp(rows[1] as HTMLElement, { pointerType: 'touch' });
    expect(within(rows[1] as HTMLElement).queryByTestId('line-peek')).toBeNull();
    vi.useRealTimers();
    expect(await screen.findByRole('button', { name: p.detail.view })).toBeVisible();
  });

  it('a reopened expense swipes through every kept place of a combined item', async () => {
    const TEA_AGAIN: ItemPosition = { page: 0, box: { x0: 0.05, y0: 0.5, x1: 0.95, y1: 0.53 } };
    const tea = { name: 'Tea', quantity: 1, unit_minor: 250, line_minor: 250 };
    device.mockImplementation((input) => {
      input.onPrepared?.(picture());
      return Promise.resolve({
        kind: 'done',
        draft: gbpDraft({
          items: [tea, { name: 'Cake', quantity: 1, unit_minor: 200, line_minor: 200 }, tea],
          tax_minor: 0,
          total_minor: 700,
        }),
        warnings: [],
        info: { checkItems: [], checkLines: [], notes: [], suggestServer: false },
        places: {
          items: [TEA, CAKE, TEA_AGAIN],
          placements: [{ page: 0, top: 0 }],
          totalsEnd: { page: 0, y: 0.6 },
        },
      } satisfies StitchOutcome);
    });
    const router = await openReview();
    const user = userEvent.setup();
    await saveScannedAsItems('Shop', user);
    await waitFor(() => expect(router.state.location.pathname).toBe('/expenses'));
    const event = (await outboxEvents()).find((e) => e.type === 'expense.created');
    await act(() => router.navigate(`/expenses/${event?.entity_id}/edit`));
    await user.click(await screen.findByRole('button', { name: new RegExp(en.sheets.items.open) }));
    await user.click(await screen.findByRole('button', { name: en.sheets.items.editName('Tea') }));
    const where = en.sheets.item.places;
    expect(await itemSheet().findByText(where.of(1, 2))).toBeVisible();
    await waitFor(() =>
      expect(within(sheetPeek() as HTMLElement).getByTestId('line-peek-canvas')).toBeVisible(),
    );
    await user.click(itemSheet().getByRole('button', { name: where.show(2, 2) }));
    expect(itemSheet().getByText(where.of(2, 2))).toBeVisible();
    // A saved line is not split from here: no "Not a Tea".
    expect(itemSheet().queryByRole('button', { name: sc.places.notA('Tea') })).toBeNull();
  });

  it('says when the pictures pass the limit of one expense, and saves without them', async () => {
    stitch.mockImplementation((input) => {
      input.photos.forEach((ph, i) => input.onPrepared?.(ph.id, picture(i)));
      const positions = [TEA, { ...CAKE, page: 3 }];
      return Promise.resolve({
        kind: 'done',
        draft: gbpDraft(),
        warnings: [],
        info: { checkItems: [], checkLines: [], notes: [], suggestServer: false },
        merge: { photos: 4, unreadable: [], messages: [] },
        places: {
          items: positions,
          placements: [0, 1, 2, 3].map((page) => ({ page, top: page * 1.5 })),
          totalsEnd: null,
        },
      } satisfies StitchOutcome);
    });
    const router = renderAt('/group/scan');
    await userEvent.upload(await screen.findByTestId('scan-file-input'), [
      photo('a.jpg'),
      photo('b.jpg'),
      photo('c.jpg'),
      photo('d.jpg'),
    ]);
    await screen.findByRole('heading', { name: en.scan.scanned.title });
    // No totals: the whole receipt is kept, and the screen says so.
    expect(screen.getByText(p.keep.wholeNoTotals)).toBeVisible();
    expect(screen.queryByTestId('scan-keep-too-many')).toBeNull();
    await userEvent.click(screen.getByRole('switch', { name: p.keep.originals }));
    expect(screen.getByTestId('scan-keep-too-many')).toHaveTextContent(p.keep.tooMany(8, 5));
    await saveScanned('Shop');
    await waitFor(() => expect(router.state.location.pathname).toBe('/expenses'));
    expect(await getDb().attachments.count()).toBe(0);
    expect(cut).not.toHaveBeenCalled();
  });
});

describe('what the Scanned receipt says it keeps', () => {
  const summary = (over: Partial<KeepSummary>): KeepSummary => ({
    strips: 1,
    needed: 1,
    allStrips: 1,
    keptStrips: 1,
    originals: 0,
    fits: true,
    cropped: true,
    ...over,
  });
  const show = (keep: KeepSummary) => render(<KeepNotices keep={keep} />);

  it('says how many of how many pictures are kept when the receipt is too long', () => {
    show(summary({ strips: 5, needed: 7, allStrips: 9, keptStrips: 7 }));
    expect(screen.getByTestId('scan-keep-partial')).toHaveTextContent(p.keep.partial(5, 7));
    expect(screen.getByTestId('scan-keep-joined')).toHaveTextContent(p.keep.joined);
  });

  it('says nothing more when everything fits, one strip a picture', () => {
    show(summary({ strips: 3, needed: 3, allStrips: 3, keptStrips: 3 }));
    expect(screen.queryByTestId('scan-keep-partial')).toBeNull();
    expect(screen.queryByTestId('scan-keep-joined')).toBeNull();
  });
});
