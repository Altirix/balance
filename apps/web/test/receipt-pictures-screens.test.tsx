import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ItemPosition } from '@balance/core';
import { ExpenseCreatedPayload } from '@balance/schema';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { getScanStatus } from '../src/api/scan';
import { uploadAttachment } from '../src/api/attachments';
import { getDb } from '../src/db/schema';
import { prepareImage } from '../src/features/attachments/image';
import { cutStrip } from '../src/features/scan/keep-pictures-canvas';
import { reviewFromScan } from '../src/features/scan/review';
import type { KeepSummary } from '../src/features/scan/save';
import { runOnDevice, type DeviceOutcome } from '../src/features/scan/ocr/run';
import { runStitch, type StitchOutcome } from '../src/features/scan/stitch/run';
import type { PreparedPhoto } from '../src/features/scan/stitch/read-page';
import { resetScanStatus } from '../src/features/scan/status';
import { en } from '../src/i18n/en';
import { LinePeek, PEEK_HOLD_MS, type PeekTarget } from '../src/screens/receipt-pictures/LinePeek';
import { KeepChoices } from '../src/screens/scan/ReviewSections';
import { fakePrepared } from './attachments-support';
import { outboxEvents, seedWithDan } from './expenses-support';
import { resetAll } from './helpers';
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
vi.mock('../src/features/scan/ocr/run', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/scan/ocr/run')>()),
  runOnDevice: vi.fn(),
}));
vi.mock('../src/features/scan/stitch/run', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/scan/stitch/run')>()),
  runStitch: vi.fn(),
}));

const p = en.pictures;
const r = en.scan.review;
const device = vi.mocked(runOnDevice);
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
    } satisfies DeviceOutcome);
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
  await screen.findByRole('heading', { name: r.heading });
  return router;
}

const handles = () => screen.queryAllByRole('button', { name: p.peek.handle });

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

describe('the review with the pictures of a device reading', () => {
  it('shows a handle only on lines with a position, at the row start, never on the inputs', async () => {
    placedRead([TEA, null]);
    await openReview();
    expect(handles()).toHaveLength(1);
    const row = handles()[0]?.closest('li') as HTMLElement;
    expect(within(row).getByLabelText(en.common.itemName, { selector: 'input' })).toHaveValue(
      'Tea',
    );
    expect(row.querySelector('.scan-line__main')?.firstElementChild).toHaveClass('line-peek');
    await userEvent.click(handles()[0] as HTMLElement);
    expect(screen.getByTestId('line-peek-canvas')).toHaveAttribute('data-picture', '0');
  });

  it('shows no handle for a reading with no positions', async () => {
    placedRead([null, null]);
    await openReview();
    expect(handles()).toHaveLength(0);
  });

  it('opens the viewer, switches views, and a tap on a line goes to it in the list', async () => {
    placedRead([TEA, CAKE]);
    await openReview();
    await userEvent.click(screen.getByRole('button', { name: p.viewer.open }));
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
    expect(screen.queryByRole('dialog')).toBeNull();
    const names = screen.getAllByLabelText(en.common.itemName, { selector: 'input' });
    await waitFor(() => expect(names[1]).toHaveFocus());
  });

  it('closes the viewer with Escape and moves between photos with the keys', async () => {
    placedRead([TEA, CAKE]);
    await openReview();
    await userEvent.click(screen.getByRole('button', { name: p.viewer.open }));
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
    expect(screen.getByTestId('scan-keep')).toHaveTextContent(p.keep.pictureHint);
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

  it('saves the processed picture cut to the totals, and the assign screen and the expense peek at it', async () => {
    placedRead([TEA, CAKE]);
    const router = await openReview();
    await userEvent.type(screen.getByLabelText(en.common.description), 'Shop');
    await userEvent.click(screen.getByRole('button', { name: r.save }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/\/assign$/));
    expect(cut).toHaveBeenCalledTimes(1);
    const range = cut.mock.calls[0]?.[1];
    expect(range?.y1).toBeLessThan(0.62);
    const event = (await outboxEvents()).find((e) => e.type === 'expense.created');
    const payload = ExpenseCreatedPayload.parse(event?.payload);
    if (payload.split.method !== 'item') throw new Error('not a receipt');
    const id = payload.split.inputs.receipt_pictures?.[0]?.attachment_id;
    expect(id).toBeDefined();
    expect((await getDb().attachments.get(id as string))?.owner_id).toBe(event?.entity_id);
    // The assign screen: a handle on each placed row (a long press there opens the weights).
    await waitFor(() => expect(handles()).toHaveLength(2));
    await userEvent.click(handles()[0] as HTMLElement);
    expect(screen.getByTestId('line-peek-canvas')).toHaveAttribute('data-picture', '0');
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
    await screen.findByRole('heading', { name: r.heading });
    // No totals: the whole receipt is kept, and the screen says so.
    expect(screen.getByText(p.keep.wholeNoTotals)).toBeVisible();
    expect(screen.queryByTestId('scan-keep-too-many')).toBeNull();
    await userEvent.click(screen.getByRole('switch', { name: p.keep.originals }));
    expect(screen.getByTestId('scan-keep-too-many')).toHaveTextContent(p.keep.tooMany(8, 5));
    await userEvent.type(screen.getByLabelText(en.common.description), 'Shop');
    await userEvent.click(screen.getByRole('button', { name: r.save }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/\/assign$/));
    expect(await getDb().attachments.count()).toBe(0);
    expect(cut).not.toHaveBeenCalled();
  });
});

describe('what the review says it keeps', () => {
  const state = () =>
    reviewFromScan(gbpDraft(), [], { date: '2026-01-01', payerId: 'm1', currency: 'GBP' });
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
  const show = (keep: KeepSummary) =>
    render(<KeepChoices state={state()} hasStrips keep={keep} originals={0} onChange={() => {}} />);

  it('says how many of how many pictures are kept when the receipt is too long', () => {
    show(summary({ strips: 5, needed: 7, allStrips: 9, keptStrips: 7 }));
    expect(screen.getByTestId('scan-keep-partial')).toHaveTextContent(p.keep.partial(5, 7));
    expect(screen.getByRole('status')).toHaveTextContent(/no peek/);
    expect(screen.getByTestId('scan-keep-joined')).toHaveTextContent(p.keep.joined);
  });

  it('says nothing more when everything fits, one strip a picture', () => {
    show(summary({ strips: 3, needed: 3, allStrips: 3, keptStrips: 3 }));
    expect(screen.queryByTestId('scan-keep-partial')).toBeNull();
    expect(screen.queryByTestId('scan-keep-joined')).toBeNull();
  });
});
