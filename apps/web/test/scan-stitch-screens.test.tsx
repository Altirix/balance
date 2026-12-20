import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveReviewDraft } from '../src/features/scan/draft-slot';
import { loadReviewDraft } from '../src/features/scan/draft-store';
import { reviewFromScan } from '../src/features/scan/review';
import { SCAN_MAX_PHOTOS } from '../src/features/scan/constants';
import { resetScanStatus } from '../src/features/scan/status';
import { en } from '../src/i18n/en';
import {
  backToScanned,
  itemRowNames,
  openPhotos,
  photosRow,
  removePhotoN,
  renameFirst,
  sc,
  totalCheckSentence,
  useItems,
} from './scanned-support';
import { resetAll, expectHeading } from './helpers';
import {
  deviceOcr,
  installBrowserPictures,
  ONE_PHOTO,
  receiptPage,
  scanServer,
  TEA_ROOM,
  useScanClock,
} from './scan-edges';
import { choosePhotos, photo, readOnServerOnly } from './scan-screen-support';
import { gbpDraft } from './scan-support';
import { renderAt } from './render-at';
import { world } from './world';

/*
 * Several photos of one long receipt, read and joined on the device. Only the edges are fakes:
 * the OCR engine (each photo reads as a text page), the image pipeline and the scan server. The
 * join itself is the real reader's.
 */

vi.mock('../src/api/scan', () => import('./scan-edges').then((m) => m.scanApi));
vi.mock('../src/features/scan/ocr/paddle-engine', () =>
  import('./scan-edges').then((m) => m.paddleModule),
);
vi.mock('../src/features/attachments/image', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/attachments/image')>()),
  prepareImage: (await import('./scan-edges')).fakePrepare,
}));

const s = en.scan;
const r = s.review;
const st = s.stitch;

beforeEach(async () => {
  await world().member('Dan', { joined: '2025-10-15' }).save();
  resetScanStatus();
  window.localStorage.clear();
  window.sessionStorage.clear();
  scanServer.reset({ enabled: false });
  deviceOcr.reset();
  installBrowserPictures();
  useScanClock();
  URL.createObjectURL = vi.fn(() => 'blob:test/1');
  URL.revokeObjectURL = vi.fn();
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await resetAll();
});

const defaults = { date: '2026-01-01', payerId: 'm1', currency: 'GBP' };

/** The top of a long receipt, the middle that overlaps it by two lines, and a middle that does not. */
const TOP = receiptPage('FRESH MARKET', 'Milk 1.50', 'Bread 1.20', 'Eggs 3.00', 'Apples 2.50');
const MIDDLE = receiptPage('Eggs 3.00', 'Apples 2.50', 'Cheese 4.50', 'Butter 2.00');
const NO_OVERLAP = receiptPage('Cheese 4.50', 'Butter 2.00', 'Total 14.70');

/** What the join says of photos 1 and 2 when no line is on both. */
const MESSAGE =
  'Photos may not overlap between photo 1 and photo 2: lines may be missing between them.';

/** The merge card of the review: "3 photos, 6 items" and what the join found. */
const mergeCard = (summary: string | RegExp) => screen.findByRole('region', { name: summary });

describe('reader notes of one photo', () => {
  it('shows the notes of the reader in the summary area, with no photo count', async () => {
    // The change given is not the total: the reader says so.
    deviceOcr.reads(
      receiptPage('Tea 5.00', 'Cake 2.00', 'Total 7.00', 'Paid 10.00', 'Change 3.00'),
    );
    renderAt('/group/scan');
    await choosePhotos(photo('a.jpg'));
    const notes = await screen.findByRole('region', { name: st.readerHeading });
    expect(notes).toHaveTextContent(/payment of 3\.00/);
    expect(screen.queryByRole('region', { name: /\d photos?, \d+ items/ })).toBeNull();
  });

  it('shows no notes section when the reader had nothing to say', async () => {
    deviceOcr.reads(TEA_ROOM);
    renderAt('/group/scan');
    await choosePhotos(photo('a.jpg'));
    await screen.findByRole('heading', { name: en.scan.scanned.title });
    expect(screen.queryByRole('region', { name: st.readerHeading })).toBeNull();
  });
});

describe('capture of several photos', () => {
  it('lets the gallery pick many on the device, and shows the tip', async () => {
    renderAt('/group/scan');
    // The inputs are hidden behind their buttons and share one name.
    const input = await screen.findByTestId('scan-file-input');
    expect(input).toHaveAttribute('multiple');
    expect(screen.getByTestId('scan-camera-input')).not.toHaveAttribute('multiple');
    expect(screen.getByTestId('scan-camera-input')).toHaveAttribute('capture', 'environment');
    expect(screen.getByText(st.tip, { exact: false })).toBeVisible();
  });

  it('on the server path takes one photo and says so', async () => {
    scanServer.reset(ONE_PHOTO);
    renderAt('/group/scan');
    await readOnServerOnly();
    expect(screen.getByTestId('scan-file-input')).not.toHaveAttribute('multiple');
    expect(screen.getByText(st.serverOne)).toBeVisible();
  });

  it('reads one photo as it always did, with no stitch', async () => {
    deviceOcr.reads(TEA_ROOM);
    renderAt('/group/scan');
    await choosePhotos(photo('a.jpg'));
    await expectHeading({ name: en.scan.scanned.title });
    expect(itemRowNames()).toEqual(['Tea ×2 5.00', 'Cake 2.00']);
    expect(screen.queryByRole('region', { name: /\d photos?, \d+ items/ })).toBeNull();
    // The keep photo choice is still there for one photo.
    expect(screen.getByLabelText(r.keepPhoto)).toBeVisible();
    // And the photo can be joined with others.
    expect(photosRow()).toHaveTextContent(sc.photosSub(1));
  });
});

describe('reading several photos', () => {
  it('shows "Reading photo 2 of 3", then the merge result and every merge message', async () => {
    deviceOcr.reads(TOP, NO_OVERLAP);
    deviceOcr.fails('timeout');
    deviceOcr.waitAtPicture(2);
    renderAt('/group/scan');

    await choosePhotos(photo('a.jpg'), photo('b.jpg'), photo('c.jpg'));

    expect(await screen.findByText('Reading photo 2 of 3')).toBeVisible();
    deviceOcr.goOn();
    await expectHeading({ name: en.scan.scanned.title });
    const merge = await mergeCard('3 photos, 6 items');
    const notes = within(merge).getAllByRole('listitem');
    expect(notes.map((n) => n.textContent)).toEqual([
      st.unreadable(3, s.failure.reader_timeout.title),
      MESSAGE,
    ]);
    // The joined picture is kept by default; the photos as taken only when the member asks.
    expect(screen.getByRole('switch', { name: r.keepPhoto })).toBeChecked();
    expect(screen.getByRole('switch', { name: en.pictures.keep.originals })).not.toBeChecked();
    expect(photosRow()).toHaveTextContent(sc.photosSub(3));
  });

  it('cancel goes back to the capture view with no photos kept', async () => {
    deviceOcr.holds();
    renderAt('/group/scan');
    await choosePhotos(photo('a.jpg'), photo('b.jpg'));
    await userEvent.click(await screen.findByRole('button', { name: s.progress.cancel }));
    await expectHeading({ name: en.scan.capture.title });
    expect(photosRow()).toBeNull();
  });

  it('keeps no photo in storage: only the text of the summary', async () => {
    deviceOcr.reads(TOP, NO_OVERLAP);
    renderAt('/group/scan');
    await choosePhotos(photo('secret-a.jpg'), photo('b.jpg'));
    await screen.findByRole('heading', { name: en.scan.scanned.title });
    await waitFor(() => expect(window.sessionStorage.length).toBe(1));
    const kept = window.sessionStorage.getItem(window.sessionStorage.key(0) ?? '') ?? '';
    expect(kept).toContain(MESSAGE);
    expect(kept).not.toContain('secret-a');
    expect(kept).not.toContain('blob:');
  });

  it('shows a failure of all photos on the failure screen', async () => {
    // The engine runs out of memory: no photo can be read on this device now.
    deviceOcr.fails('memory');
    scanServer.reset(ONE_PHOTO);
    renderAt('/group/scan');
    await choosePhotos(photo('a.jpg'), photo('b.jpg'));
    expect(await screen.findByText(s.failure.reader_unavailable.title)).toBeVisible();
    // No server offer: the server takes one photo.
    expect(screen.queryByRole('button', { name: s.failure.tryServer })).toBeNull();
  });
});

describe('adding, retaking, and removing a photo from the review', () => {
  /** Three photos read and joined: the top, a middle with no overlap, and one unreadable. */
  async function openStitched() {
    deviceOcr.reads(TOP, NO_OVERLAP);
    deviceOcr.fails('timeout');
    renderAt('/group/scan');
    await choosePhotos(photo('a.jpg'), photo('b.jpg'), photo('c.jpg'));
    await screen.findByRole('heading', { name: en.scan.scanned.title });
    await mergeCard(/^3 photos/);
  }

  it('adds a photo with no warning when the lines were not edited, and reads again', async () => {
    deviceOcr.reads(TOP);
    renderAt('/group/scan');
    await choosePhotos(photo('a.jpg'));
    await expectHeading({ name: en.scan.scanned.title });
    // Every photo is read again with the new one, and joined.
    deviceOcr.reads(TOP, MIDDLE);
    await openPhotos();

    // The add input is hidden behind its button.
    await userEvent.upload(screen.getByTestId('photo-sheet-add-input'), photo('b.jpg'));

    await mergeCard('2 photos, 6 items');
    expect(screen.getByText(st.mergeNone)).toBeVisible();
    expect(itemRowNames().map((n) => n.split(' ')[0])).toEqual([
      'Milk',
      'Bread',
      'Eggs',
      'Apples',
      'Cheese',
      'Butter',
    ]);
    expect(deviceOcr.pictures).toBe(3);
  });

  it('warns before it replaces edited lines, and keeps them on "Keep my edits"', async () => {
    await openStitched();
    await renameFirst('My own name');
    await removePhotoN(2);
    expect(screen.getByText(st.editsWarning)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: en.common.keepMyEdits }));
    expect(screen.queryByText(st.editsWarning)).toBeNull();
    expect(itemRowNames()[0]).toMatch(/^My own name /);
    expect(await mergeCard(/^3 photos/)).toBeVisible();
  });

  it('reads again after "Read again", keeps the expense details, and replaces the lines', async () => {
    await openStitched();
    // The details typed in the form stay; the lines are read again.
    await useItems();
    await userEvent.type(screen.getByLabelText(en.common.description), 'Big shop');
    await backToScanned();
    await renameFirst('My own name');
    await removePhotoN(3);
    await userEvent.click(screen.getByRole('button', { name: st.editsConfirm }));
    await mergeCard(/^2 photos/);
    expect(itemRowNames()[0]).toMatch(/^Milk /);
    await useItems();
    expect(screen.getByLabelText(en.common.description)).toHaveValue('Big shop');
  });

  it('keeps a "several people paid" setup when the photos are read again', async () => {
    await openStitched();
    const pf = en.expenses.form.payers;
    await useItems();
    await userEvent.click(await screen.findByRole('button', { name: pf.addAsPayer('Ben') }));
    await userEvent.type(screen.getByLabelText(pf.amountLabel('Ben')), '3.40');
    await backToScanned();
    await removePhotoN(3);
    await mergeCard(/^2 photos/);
    await useItems();
    expect(screen.getByRole('button', { name: pf.remove('Ben') })).toBeVisible();
    expect(screen.getByLabelText(pf.amountLabel('Ben'))).toHaveValue('3.40');
  });

  it('reads only the added photo: the others keep their reading', async () => {
    await openStitched();
    deviceOcr.reads(MIDDLE);
    await openPhotos();
    await userEvent.upload(screen.getByTestId('photo-sheet-add-input'), photo('d.jpg'));
    expect(await mergeCard(/^4 photos/)).toBeVisible();
    expect(deviceOcr.pictures).toBe(4);
  });

  it('cancel of a second read goes back to the review as it was', async () => {
    await openStitched();
    // Photos already read keep their reading: only the added one goes to the engine.
    deviceOcr.holds();
    await openPhotos();
    await userEvent.upload(screen.getByTestId('photo-sheet-add-input'), photo('d.jpg'));
    await userEvent.click(await screen.findByRole('button', { name: s.progress.cancel }));
    await expectHeading({ name: en.scan.scanned.title });
    expect(await mergeCard(/^3 photos/)).toBeVisible();
    expect(photosRow()).toHaveTextContent(sc.photosSub(3));
  });

  it('keeps the review and says why when the second read fails', async () => {
    await openStitched();
    // The added photo cannot be read: the engine cannot run any more.
    deviceOcr.fails('load');
    await openPhotos();
    await userEvent.upload(screen.getByTestId('photo-sheet-add-input'), photo('d.jpg'));
    expect(await screen.findByRole('alert')).toHaveTextContent(s.failure.reader_unavailable.title);
    expect(await mergeCard(/^3 photos/)).toBeVisible();
  });

  it('stops adding at the cap', async () => {
    deviceOcr.reads(TOP, MIDDLE);
    renderAt('/group/scan');
    await choosePhotos(
      ...Array.from({ length: SCAN_MAX_PHOTOS + 2 }, (_, i) => photo(`p${i}.jpg`)),
    );
    await screen.findByRole('heading', { name: en.scan.scanned.title });
    expect(deviceOcr.pictures).toBe(SCAN_MAX_PHOTOS);
    const sheet = await openPhotos();
    expect(sheet.getByText(st.limit(SCAN_MAX_PHOTOS))).toBeVisible();
    expect(sheet.getByRole('button', { name: en.attachments.section.add })).toBeDisabled();
  });

  it('joins a second photo to the one that was read the usual way', async () => {
    deviceOcr.reads(TOP);
    renderAt('/group/scan');
    await choosePhotos(photo('a.jpg'));
    await screen.findByRole('heading', { name: en.scan.scanned.title });
    deviceOcr.reads(TOP, MIDDLE);
    await openPhotos();
    await userEvent.upload(screen.getByTestId('photo-sheet-add-input'), photo('b.jpg'));
    expect(await mergeCard('2 photos, 6 items')).toBeVisible();
    expect(photosRow()).toHaveTextContent(sc.photosSub(2));
  });
});

describe('the total check offers what the reader saw', () => {
  it('lists a line not read as an item, with a +, and adds it at the gap', async () => {
    deviceOcr.reads(receiptPage('Tea 5.00', 'Cake 2.00', 'BREAD 6AT', 'Total 10.00'));
    renderAt('/group/scan');
    await choosePhotos(photo('a.jpg'));
    const add = await screen.findByRole('button', { name: /^BREAD 6AT/ });
    expect(add).toHaveTextContent(en.scan.scanned.totalCheck.unread);
    await userEvent.click(add);
    expect(screen.getByRole('dialog', { name: 'Item' })).toBeVisible();
    await waitFor(() => expect(totalCheckSentence()).toBeNull());
  });
});

describe('the kept draft of a stitched receipt', () => {
  it('keeps the merge text and drops what is not text', () => {
    const state = reviewFromScan(gbpDraft(), [], defaults, {
      checkItems: [],
      checkLines: [],
      notes: [],
      suggestServer: false,
      merge: {
        photos: 7,
        unreadable: [{ photo: 2, reason: 'reader_timeout' }],
        messages: [MESSAGE],
      },
    });
    saveReviewDraft('g1', state);
    expect(loadReviewDraft('g1')?.merge).toEqual(state.merge);
    window.sessionStorage.setItem(
      'balance:scan-review:g1',
      JSON.stringify({ v: 1, state: { ...state, merge: { photos: 'x', messages: [] } } }),
    );
    expect(loadReviewDraft('g1')?.merge ?? null).toBeNull();
  });
});
