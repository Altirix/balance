import { useRef } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpenseCreatedPayload } from '@balance/schema';
import { getDb } from '../src/db/store';
import type { KeepSummary } from '../src/features/scan/save';
import { resetScanStatus } from '../src/features/scan/status';
import { en } from '../src/i18n/en';
import { LinePeek, PEEK_HOLD_MS, type PeekTarget } from '../src/screens/receipt-pictures/LinePeek';
import { KeepNotices } from '../src/screens/scan/ScanChecks';
import { outboxEvents } from './expenses-support';
import { resetAll } from './helpers';
import {
  backToScanned,
  closeItem,
  expectScanned,
  itemSheet,
  openItem,
  saveScannedAsItems,
  sc,
  useItems,
} from './scanned-support';
import {
  canvasDraws,
  deviceOcr,
  installBrowserPictures,
  photosShowPaper,
  receiptPage,
  scanServer,
  serverAnswers,
  TEA_ROOM,
  useScanClock,
  HOSTED,
} from './scan-edges';
import { choosePhotos, photo, readOnServerOnly } from './scan-screen-support';
import { gbpDraft } from './scan-support';
import { renderAt } from './render-at';
import { world } from './world';

/*
 * The receipt pictures on the screens (02 Architecture 13.5): the peek of a line (hold, hover,
 * pin, keys), the viewer and its jump to a line, the keep choices with the crop to the totals and
 * the limit, and the peek on the assign screen and the saved expense. The reading is the real
 * one; the edges are fakes: the OCR engine, the image pipeline, the canvas (it keeps what was
 * drawn) and the network. Touch is tested with synthetic pointer events only.
 */

vi.mock('../src/api/scan', () => import('./scan-edges').then((m) => m.scanApi));
vi.mock('../src/features/scan/ocr/paddle-engine', () =>
  import('./scan-edges').then((m) => m.paddleModule),
);
vi.mock('../src/features/attachments/image', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/attachments/image')>()),
  prepareImage: (await import('./scan-edges')).fakePrepare,
}));
// The server is out of reach: the kept pictures wait on this device, as right after a save.
vi.mock('../src/api/attachments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/attachments')>()),
  uploadAttachment: () => new Promise<never>(() => undefined),
}));

const p = en.pictures;
const r = en.scan.review;

beforeEach(async () => {
  await world().member('Dan', { joined: '2025-10-15' }).save();
  resetScanStatus();
  window.localStorage.clear();
  window.sessionStorage.clear();
  scanServer.reset({ enabled: false });
  deviceOcr.reset();
  installBrowserPictures();
  photosShowPaper();
  URL.createObjectURL = vi.fn(() => 'blob:test/1');
  URL.revokeObjectURL = vi.fn();
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await resetAll();
});

/** Reads the tea room receipt on the device and opens the Scanned receipt. */
/** What the reader sees: the Photos row opens the Photos sheet with the reader's views. */
async function openViewer() {
  await userEvent.click(screen.getByRole('button', { name: new RegExp(`^${sc.photos}`) }));
}

async function openReview(page = TEA_ROOM) {
  deviceOcr.reads(page);
  const router = renderAt('/group/scan');
  await choosePhotos(photo('a.jpg'));
  await screen.findByRole('heading', { name: en.scan.scanned.title });
  return router;
}

/** The cut-out of a line: a picture named for what it shows. */
const cutOut = () => screen.queryByRole('img', { name: p.peek.alt });

describe('the peek handle of a line', () => {
  /** Tea, read at 30 to 36 per cent of the height of a picture 1800 pixels tall. */
  const target: PeekTarget = {
    picture: { image: new Blob(['x']), width: 900, height: 1800 },
    index: 0,
    box: { x0: 0.05, y0: 0.3, x1: 0.95, y1: 0.36 },
  };

  function Row() {
    const row = useRef<HTMLLIElement>(null);
    return (
      <ul>
        <li ref={row} className="line-peek-row">
          <LinePeek target={target} holdTarget={row} />
          <span className="receipt-item__name">Tea</span>
        </li>
      </ul>
    );
  }

  function renderPeek() {
    vi.mocked(createImageBitmap).mockResolvedValue({
      width: 900,
      height: 1800,
      close: () => undefined,
    } as ImageBitmap);
    render(<Row />);
    return screen.getByRole('button', { name: p.peek.handle });
  }

  it('has a name, opens while held on touch, and closes when let go', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const handle = renderPeek();
    fireEvent.pointerDown(handle, { pointerType: 'touch' });
    expect(cutOut()).toBeNull();
    act(() => vi.advanceTimersByTime(PEEK_HOLD_MS + 10));
    expect(cutOut()).toBeVisible();
    expect(handle).toHaveAttribute('aria-expanded', 'true');
    // The crop is the line: its rows, not the whole picture.
    await vi.waitFor(() => expect(canvasDraws).toHaveLength(1));
    const [drawn] = canvasDraws;
    expect(drawn?.height).toBe(1800);
    expect(drawn?.top).toBeLessThanOrEqual(0.3 * 1800);
    expect((drawn?.top ?? 0) + (drawn?.rows ?? 0)).toBeGreaterThanOrEqual(0.36 * 1800);
    expect(drawn?.rows).toBeLessThan(1800 / 2);
    fireEvent.pointerUp(handle, { pointerType: 'touch' });
    // The click after a hold does not pin it.
    fireEvent.click(handle);
    expect(cutOut()).toBeNull();
  });

  it('stays closed while the name is held, which selects its text', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    renderPeek();
    fireEvent.pointerDown(screen.getByText('Tea'), { pointerType: 'touch', button: 0 });
    act(() => vi.advanceTimersByTime(PEEK_HOLD_MS + 10));
    expect(cutOut()).toBeNull();
  });

  it('pins open on a short tap, and a second tap closes it', () => {
    const handle = renderPeek();
    fireEvent.pointerDown(handle, { pointerType: 'touch' });
    fireEvent.pointerUp(handle, { pointerType: 'touch' });
    fireEvent.click(handle);
    expect(cutOut()).toBeVisible();
    expect(handle).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById(handle.getAttribute('aria-controls') ?? '')).toContainElement(
      cutOut(),
    );
    // Pinned: it stays when the finger has gone.
    fireEvent.pointerLeave(handle, { pointerType: 'touch' });
    expect(cutOut()).toBeVisible();
    fireEvent.click(handle);
    expect(cutOut()).toBeNull();
    expect(handle).toHaveAttribute('aria-expanded', 'false');
    expect(handle).not.toHaveAttribute('aria-controls');
  });

  it('opens on hover with a mouse and closes when the pointer leaves', () => {
    const handle = renderPeek();
    fireEvent.pointerEnter(handle, { pointerType: 'mouse' });
    expect(cutOut()).toBeVisible();
    fireEvent.pointerLeave(handle, { pointerType: 'mouse' });
    expect(cutOut()).toBeNull();
  });

  it('pins with Enter or Space, and Escape closes it with focus on the handle', async () => {
    const handle = renderPeek();
    handle.focus();
    await userEvent.keyboard('{Enter}');
    expect(cutOut()).toBeVisible();
    // Pinned: a pointer passing over and away leaves it open.
    fireEvent.pointerLeave(handle, { pointerType: 'mouse' });
    expect(cutOut()).toBeVisible();
    await userEvent.keyboard('{Escape}');
    expect(cutOut()).toBeNull();
    expect(handle).toHaveFocus();
    await userEvent.keyboard(' ');
    expect(cutOut()).toBeVisible();
    await userEvent.keyboard(' ');
    expect(cutOut()).toBeNull();
  });
});

/** The cut-out at the top of the open item sheet, or null. */
const sheetPeek = () => itemSheet().queryByRole('figure', { name: en.sheets.item.peek });

describe('the Scanned receipt with the pictures of a device reading', () => {
  it('shows the cut-out of a read line in its item sheet, and none for an item added by hand', async () => {
    await openReview();
    const user = userEvent.setup();
    await openItem('Tea', user);
    expect(within(sheetPeek() as HTMLElement).getByRole('img', { name: p.peek.alt })).toBeVisible();
    await closeItem(user);
    await user.click(screen.getByRole('button', { name: en.sheets.items.add }));
    expect(itemSheet().getByRole('textbox', { name: en.sheets.item.name })).toHaveValue('');
    expect(sheetPeek()).toBeNull();
  });

  it('shows no cut-out for a reading with no places (the server read it)', async () => {
    useScanClock();
    scanServer.reset({ ...HOSTED, max_photos: 1 });
    scanServer.reads(gbpDraft());
    renderAt('/group/scan');
    await readOnServerOnly();
    await choosePhotos(photo('a.jpg'));
    await serverAnswers();
    await screen.findByRole('heading', { name: en.scan.scanned.title });
    await openItem('Tea');
    expect(sheetPeek()).toBeNull();
  });

  it('shows the reader views in the Photos sheet, and a tap on a line goes to it in the list', async () => {
    await openReview();
    await openViewer();
    const viewer = screen.getByRole('dialog', { name: en.attachments.section.title });
    expect(within(viewer).getByRole('button', { name: p.viewer.processed })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(viewer).getByText(/paper flattened and straightened/)).toBeVisible();
    // The read lines are buttons, inside a group a screen reader can enter.
    const tea = within(viewer).getByRole('button', { name: p.viewer.lineButton('Tea') });
    expect(tea.closest('[role=group]')).not.toBeNull();
    await userEvent.click(within(viewer).getByRole('button', { name: p.viewer.joined }));
    // The page zooms in place; its lines still answer a tap.
    const joined = within(viewer).getByRole('group', { name: p.viewer.joinedAlt });
    const fitted = joined.getAttribute('viewBox');
    await userEvent.dblClick(within(viewer).getByTestId('photo-zoom'));
    expect(joined.getAttribute('viewBox')).not.toBe(fitted);
    await userEvent.click(
      within(viewer).getByRole('button', { name: p.viewer.lineButton('Cake') }),
    );
    // The line opens in its item sheet, and the Photos sheet closes.
    expect(screen.queryByRole('dialog', { name: en.attachments.section.title })).toBeNull();
    expect(itemSheet().getByRole('textbox', { name: en.sheets.item.name })).toHaveValue('Cake');
  });

  it('shows a lens under the mouse in the Photos sheet that fits a whole read line', async () => {
    await openReview();
    await openViewer();
    const viewer = screen.getByRole('dialog', { name: en.attachments.section.title });
    const picture = within(viewer).getByTestId('receipt-viewer-svg');
    const [vx, vy, vw, vh] = (picture.getAttribute('viewBox') ?? '').split(' ').map(Number);
    vi.spyOn(picture, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 600));
    const at = (x: number, y: number) => ({
      pointerType: 'mouse',
      clientX: ((x - vx!) / vw!) * 300,
      clientY: ((y - vy!) / vh!) * 600,
    });
    const tea = within(viewer).getByRole('button', { name: p.viewer.lineButton('Tea') });
    const line = (name: string) => Number(tea.getAttribute(name));
    const lensBox = () => within(viewer).getByTestId('magnifier-lens').querySelector('rect')!;

    fireEvent.pointerMove(picture, at(vx! + 1, vy! + 1));
    expect(within(viewer).getByTestId('magnifier-lens')).toBeInTheDocument();
    fireEvent.pointerMove(
      picture,
      at(line('x') + line('width') / 2, line('y') + line('height') / 2),
    );
    // Over a line, the lens centres the whole line.
    const box = lensBox();
    const middle = Number(box.getAttribute('y')) + Number(box.getAttribute('height')) / 2;
    expect(middle).toBeCloseTo(line('y') + line('height') / 2);
    fireEvent.pointerLeave(picture, { pointerType: 'mouse' });
    expect(within(viewer).queryByTestId('magnifier-lens')).toBeNull();
  });

  it('closes the Photos sheet with Escape and moves between views with the buttons', async () => {
    await openReview();
    await openViewer();
    const viewer = screen.getByRole('dialog', { name: en.attachments.section.title });
    // One photo: no pager under it.
    expect(within(viewer).queryByText(en.attachments.viewer.counter(1, 1))).toBeNull();
    const original = within(viewer).getByRole('button', { name: p.viewer.original });
    await userEvent.click(original);
    expect(original).toHaveAttribute('aria-pressed', 'true');
    expect(within(viewer).getByRole('button', { name: p.viewer.processed })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: en.attachments.section.title })).toBeNull();
  });

  it('offers one keep choice with the defaults and says where the pictures go', async () => {
    await openReview();
    const keep = screen.getByRole('switch', { name: r.keepPhoto });
    expect(keep).toBeChecked();
    expect(screen.getByText(p.keep.pictureHint)).toBeVisible();
    expect(screen.getByRole('switch', { name: p.keep.whole })).not.toBeChecked();
    expect(screen.getByRole('switch', { name: p.keep.originals })).not.toBeChecked();
    // One choice: no second "keep" switch of its own.
    expect(screen.getAllByRole('switch', { name: r.keepPhoto })).toHaveLength(1);
    await userEvent.click(screen.getByRole('switch', { name: p.keep.originals }));
    await userEvent.click(keep);
    expect(screen.queryByRole('switch', { name: p.keep.whole })).toBeNull();
    expect(screen.queryByRole('switch', { name: p.keep.originals })).toBeNull();
    // Off keeps nothing: turning it on again does not bring back the originals.
    await userEvent.click(keep);
    expect(screen.getByRole('switch', { name: p.keep.originals })).not.toBeChecked();
  });

  it('shows the picture it will keep first under Photos on Add expense, leading back to the scan', async () => {
    await openReview();
    const user = userEvent.setup();
    await useItems(user);
    await user.click(await screen.findByRole('button', { name: en.scan.scanned.keptTile(1, 1) }));
    await expectScanned();
  });

  it('saves the processed picture cut to the totals, and Assign items and the expense peek at it', async () => {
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
    canvasDraws.length = 0;
    await saveScannedAsItems('Shop', user);
    await waitFor(() => expect(router.state.location.pathname).toBe('/expenses'));
    // The kept picture is cut: the rows under the totals are left out.
    const cut = canvasDraws.find((d) => d.rows < d.height);
    expect(cut).toBeDefined();
    expect(cut?.top).toBeLessThan(cut?.rows ?? 0);
    const event = (await outboxEvents()).find((e) => e.type === 'expense.created');
    const payload = ExpenseCreatedPayload.parse(event?.payload);
    if (payload.split.method !== 'item') throw new Error('not a receipt');
    const id = payload.split.inputs.receipt_pictures?.[0]?.attachment_id;
    expect(id).toBeDefined();
    expect((await getDb().attachments.get(id as string))?.owner_id).toBe(event?.entity_id);
    // The saved expense: holding the row itself peeks, and the handle stays for the keyboard.
    await act(() => router.navigate(`/expenses/${event?.entity_id}`));
    const handles = await screen.findAllByRole('button', { name: p.peek.handle });
    expect(handles).toHaveLength(2);
    const cake = handles[1]?.closest('li') as HTMLElement;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.pointerDown(cake, { pointerType: 'touch', button: 0 });
    act(() => vi.advanceTimersByTime(PEEK_HOLD_MS + 10));
    vi.useRealTimers();
    // The kept picture is read from the device, then cut.
    expect(await within(cake).findByRole('img', { name: p.peek.alt })).toBeVisible();
    fireEvent.pointerUp(cake, { pointerType: 'touch' });
    expect(within(cake).queryByRole('img', { name: p.peek.alt })).toBeNull();
    expect(await screen.findByRole('button', { name: p.detail.view })).toBeVisible();
  });

  it('a reopened expense swipes through every kept place of a combined item', async () => {
    // Tea is on the receipt twice, apart: one item with two places.
    const router = await openReview(receiptPage('Tea 2.50', 'Cake 2.00', 'Tea 2.50', 'Total 7.00'));
    const user = userEvent.setup();
    await saveScannedAsItems('Shop', user);
    await waitFor(() => expect(router.state.location.pathname).toBe('/expenses'));
    const event = (await outboxEvents()).find((e) => e.type === 'expense.created');
    await act(() => router.navigate(`/expenses/${event?.entity_id}/edit`));
    await user.click(await screen.findByRole('button', { name: new RegExp(en.sheets.items.open) }));
    await user.click(await screen.findByRole('button', { name: en.sheets.items.editName('Tea') }));
    const where = en.sheets.item.places;
    expect(await itemSheet().findByText(where.of(1, 2))).toBeVisible();
    expect(await itemSheet().findByRole('img', { name: p.peek.alt })).toBeVisible();
    await user.click(itemSheet().getByRole('button', { name: where.show(2, 2) }));
    expect(itemSheet().getByText(where.of(2, 2))).toBeVisible();
    // A saved line is not split from here: no "Not a Tea".
    expect(itemSheet().queryByRole('button', { name: sc.places.notA('Tea') })).toBeNull();
  });

  it('keeps the receipt and leaves the original photos out when together they pass the limit', async () => {
    // Five photos of a receipt with no totals, each overlapping the one before.
    deviceOcr.reads(
      receiptPage('CORNER SHOP', 'Apples 1.00', 'Bread 1.10'),
      receiptPage('Apples 1.00', 'Bread 1.10', 'Cheese 1.20'),
      receiptPage('Bread 1.10', 'Cheese 1.20', 'Dates 1.30'),
      receiptPage('Cheese 1.20', 'Dates 1.30', 'Eggs 1.40'),
      receiptPage('Dates 1.30', 'Eggs 1.40', 'Figs 1.50'),
    );
    const router = renderAt('/group/scan');
    await choosePhotos(
      photo('a.jpg'),
      photo('b.jpg'),
      photo('c.jpg'),
      photo('d.jpg'),
      photo('e.jpg'),
    );
    await screen.findByRole('heading', { name: en.scan.scanned.title });
    // No totals: the whole receipt is kept, and the screen says so.
    expect(screen.getByText(p.keep.wholeNoTotals)).toBeVisible();
    expect(screen.queryByTestId('scan-keep-originals-left')).toBeNull();
    await userEvent.click(screen.getByRole('switch', { name: p.keep.originals }));
    expect(screen.getByTestId('scan-keep-originals-left')).toBeVisible();
    await saveScannedAsItems('Shop');
    await waitFor(() => expect(router.state.location.pathname).toBe('/expenses'));
    const event = (await outboxEvents()).find((e) => e.type === 'expense.created');
    const payload = ExpenseCreatedPayload.parse(event?.payload);
    if (payload.split.method !== 'item') throw new Error('not an item split');
    // Only the processed receipt pictures, no original photo.
    const kept = payload.split.inputs.receipt_pictures ?? [];
    expect(kept.length).toBeGreaterThan(0);
    await waitFor(async () => expect(await getDb().attachments.count()).toBe(kept.length));
  });
});

describe('what the Scanned receipt says it keeps', () => {
  const summary = (over: Partial<KeepSummary>): KeepSummary => ({
    strips: 1,
    needed: 1,
    originals: 0,
    originalsLeft: 0,
    cropped: true,
    ...over,
  });
  const show = (keep: KeepSummary) => render(<KeepNotices keep={keep} />);

  it('says how many of how many pictures are kept when the receipt is too long', () => {
    show(summary({ strips: 5, needed: 7 }));
    expect(screen.getByText(p.keep.partial(5, 7))).toBeVisible();
  });

  it('says when the original photos are left out', () => {
    show(summary({ strips: 1, originalsLeft: 5 }));
    expect(screen.getByText(p.keep.originalsLeft(6, 5))).toBeVisible();
  });

  it('says nothing more when everything fits', () => {
    show(summary({ strips: 1, needed: 1, originals: 2 }));
    expect(screen.queryByTestId('scan-keep-partial')).toBeNull();
    expect(screen.queryByTestId('scan-keep-originals-left')).toBeNull();
  });
});
