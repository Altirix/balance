import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { getScanStatus } from '../src/api/scan';
import { prepareImage } from '../src/features/attachments/image';
import { saveReviewDraft } from '../src/features/scan/draft-slot';
import { loadReviewDraft } from '../src/features/scan/draft-store';
import { reviewFromScan } from '../src/features/scan/review';
import { SCAN_MAX_PHOTOS } from '../src/features/scan/constants';
import { runOnePhoto, type StitchOutcome, runStitch } from '../src/features/scan/stitch/run';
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
  useItems,
} from './scanned-support';
import { fakePrepared } from './attachments-support';
import { seedWithDan } from './expenses-support';
import { resetAll, expectHeading } from './helpers';
import { gbpDraft } from './scan-support';

vi.mock('../src/api/scan', () => ({
  getScanStatus: vi.fn(),
  startScan: vi.fn(),
  readScanJob: vi.fn(),
}));
vi.mock('../src/features/attachments/image', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/attachments/image')>()),
  prepareImage: vi.fn(),
}));
vi.mock('../src/features/scan/stitch/run', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/scan/stitch/run')>()),
  runOnePhoto: vi.fn(),
  runStitch: vi.fn(),
}));

const s = en.scan;
const r = s.review;
const st = s.stitch;
const status = vi.mocked(getScanStatus);
const device = vi.mocked(runOnePhoto);
const stitch = vi.mocked(runStitch);
const prepare = vi.mocked(prepareImage);

beforeEach(async () => {
  await seedWithDan();
  resetScanStatus();
  window.localStorage.clear();
  window.sessionStorage.clear();
  status.mockReset().mockResolvedValue({ enabled: false });
  device.mockReset();
  stitch.mockReset();
  prepare.mockReset().mockImplementation(() => fakePrepared());
  URL.createObjectURL = vi.fn(() => 'blob:test/1');
  URL.revokeObjectURL = vi.fn();
});
afterEach(async () => {
  await resetAll();
});

function renderScan() {
  const router = createMemoryRouter(routes, { initialEntries: ['/group/scan'] });
  render(<App router={router} />);
}

const photo = (name: string) => new File([name], name, { type: 'image/jpeg' });

const defaults = { date: '2026-01-01', payerId: 'm1', currency: 'GBP' };

const MESSAGE =
  'Photos may not overlap between photo 1 and photo 2: lines may be missing between them.';

function stitched(photos = 3, over: Partial<Extract<StitchOutcome, { kind: 'done' }>> = {}) {
  return {
    kind: 'done',
    draft: gbpDraft(),
    warnings: [],
    info: { checkItems: [], checkLines: [], notes: [], suggestServer: false },
    merge: {
      photos,
      unreadable: [{ photo: 3, reason: 'reader_timeout' }],
      messages: [MESSAGE],
    },
    ...over,
  } satisfies StitchOutcome;
}

const single = (): StitchOutcome => ({
  kind: 'done',
  draft: gbpDraft(),
  warnings: [],
  info: { checkItems: [], checkLines: [], notes: [], suggestServer: false },
});

describe('reader notes of one photo', () => {
  it('shows the notes of the reader in the summary area, with no photo count', async () => {
    const outcome = single();
    if (outcome.kind === 'done') {
      outcome.info = { ...outcome.info, readerNotes: ['The total was worked out from the items.'] };
    }
    device.mockResolvedValue(outcome);
    renderScan();
    await userEvent.upload(await screen.findByTestId('scan-file-input'), photo('a.jpg'));
    const notes = await screen.findByTestId('scan-reader-notes');
    expect(notes).toHaveTextContent('The total was worked out from the items.');
    expect(screen.queryByTestId('scan-merge')).toBeNull();
    expect(screen.queryByTestId('scan-merge-summary')).toBeNull();
  });

  it('shows no notes section when the reader had nothing to say', async () => {
    device.mockResolvedValue(single());
    renderScan();
    await userEvent.upload(await screen.findByTestId('scan-file-input'), photo('a.jpg'));
    await screen.findByRole('heading', { name: en.scan.scanned.title });
    expect(screen.queryByTestId('scan-reader-notes')).toBeNull();
  });
});

describe('capture of several photos', () => {
  it('lets the gallery pick many on the device, and shows the tip', async () => {
    renderScan();
    const input = await screen.findByTestId('scan-file-input');
    expect(input).toHaveAttribute('multiple');
    expect(screen.getByTestId('scan-camera-input')).not.toHaveAttribute('multiple');
    expect(screen.getByTestId('scan-camera-input')).toHaveAttribute('capture', 'environment');
    expect(screen.getByTestId('scan-stitch-tip')).toHaveTextContent(st.tip);
  });

  it('on the server path takes one photo and says so', async () => {
    status.mockResolvedValue({
      enabled: true,
      max_image_bytes: 2_097_152,
      max_image_side: 4096,
      scans_per_group_per_day: 20,
    });
    renderScan();
    // External LLM only: turn it on, then turn on-device OCR off.
    await userEvent.click(await screen.findByRole('button', { name: 'External LLM' }));
    await userEvent.click(screen.getByRole('button', { name: 'On-device OCR' }));
    expect(screen.getByTestId('scan-file-input')).not.toHaveAttribute('multiple');
    expect(screen.getByTestId('scan-stitch-tip')).toHaveTextContent(st.serverOne);
  });

  it('reads one photo as it always did, with no stitch', async () => {
    device.mockResolvedValue(single());
    renderScan();
    await userEvent.upload(await screen.findByTestId('scan-file-input'), photo('a.jpg'));
    await expectHeading({ name: en.scan.scanned.title });
    expect(device).toHaveBeenCalledTimes(1);
    expect(stitch).not.toHaveBeenCalled();
    expect(screen.queryByTestId('scan-merge')).toBeNull();
    // The keep photo choice is still there for one photo.
    expect(screen.getByLabelText(r.keepPhoto)).toBeVisible();
    // And the photo can be joined with others.
    expect(photosRow()).toHaveTextContent(sc.photosSub(1));
  });
});

describe('reading several photos', () => {
  it('shows "Reading photo 2 of 3", then the merge result and every merge message', async () => {
    let finish: (o: StitchOutcome) => void = () => undefined;
    stitch.mockImplementation(
      (input) =>
        new Promise((resolve) => {
          finish = resolve;
          input.onStage('reading', 0.5, { index: 2, count: 3 });
        }),
    );
    renderScan();
    await userEvent.upload(await screen.findByTestId('scan-file-input'), [
      photo('a.jpg'),
      photo('b.jpg'),
      photo('c.jpg'),
    ]);
    expect(await screen.findByTestId('scan-photo-progress')).toHaveTextContent(
      'Reading photo 2 of 3',
    );
    expect(device).not.toHaveBeenCalled();
    expect(stitch.mock.calls[0]?.[0].photos).toHaveLength(3);
    finish(stitched());
    await expectHeading({ name: en.scan.scanned.title });
    expect(screen.getByTestId('scan-merge-summary')).toHaveTextContent('3 photos, 2 items');
    const notes = within(screen.getByTestId('scan-merge-warnings')).getAllByRole('listitem');
    expect(notes.map((n) => n.textContent)).toEqual([
      st.unreadable(3, s.failure.reader_timeout.title),
      MESSAGE,
    ]);
    // Several photos have the same keep choice as one, off unless the member turns it on.
    expect(screen.getByRole('switch', { name: r.keepPhoto })).not.toBeChecked();
    expect(photosRow()).toHaveTextContent(sc.photosSub(3));
  });

  it('cancel goes back to the capture view with no photos kept', async () => {
    stitch.mockImplementation(() => new Promise(() => undefined));
    renderScan();
    await userEvent.upload(await screen.findByTestId('scan-file-input'), [
      photo('a.jpg'),
      photo('b.jpg'),
    ]);
    await userEvent.click(await screen.findByRole('button', { name: s.progress.cancel }));
    expect(await screen.findByTestId('scan-file-input')).toBeInTheDocument();
    expect(photosRow()).toBeNull();
  });

  it('keeps no photo in storage: only the text of the summary', async () => {
    stitch.mockResolvedValue(stitched());
    renderScan();
    await userEvent.upload(await screen.findByTestId('scan-file-input'), [
      photo('secret-a.jpg'),
      photo('b.jpg'),
    ]);
    await screen.findByRole('heading', { name: en.scan.scanned.title });
    await waitFor(() => expect(window.sessionStorage.length).toBe(1));
    const kept = window.sessionStorage.getItem(window.sessionStorage.key(0) ?? '') ?? '';
    expect(kept).toContain(MESSAGE);
    expect(kept).not.toContain('secret-a');
    expect(kept).not.toContain('blob:');
  });

  it('shows a failure of all photos on the failure screen', async () => {
    stitch.mockResolvedValue({ kind: 'failed', failure: { kind: 'reader_unavailable' } });
    renderScan();
    await userEvent.upload(await screen.findByTestId('scan-file-input'), [
      photo('a.jpg'),
      photo('b.jpg'),
    ]);
    expect(await screen.findByText(s.failure.reader_unavailable.title)).toBeVisible();
    // No server offer: the server takes one photo.
    expect(screen.queryByRole('button', { name: s.failure.tryServer })).toBeNull();
  });
});

describe('adding, retaking, and removing a photo from the review', () => {
  async function openStitched() {
    stitch.mockResolvedValueOnce(stitched());
    renderScan();
    await userEvent.upload(await screen.findByTestId('scan-file-input'), [
      photo('a.jpg'),
      photo('b.jpg'),
      photo('c.jpg'),
    ]);
    await screen.findByRole('heading', { name: en.scan.scanned.title });
  }

  it('adds a photo with no warning when the lines were not edited, and reads again', async () => {
    await openStitched();
    stitch.mockResolvedValueOnce(
      stitched(4, { merge: { photos: 4, unreadable: [], messages: [] } }),
    );
    await openPhotos();
    await userEvent.upload(screen.getByTestId('photo-sheet-add-input'), photo('d.jpg'));
    await waitFor(() => expect(stitch).toHaveBeenCalledTimes(2));
    expect(stitch.mock.calls[1]?.[0].photos.map((p) => p.file.name)).toEqual([
      'a.jpg',
      'b.jpg',
      'c.jpg',
      'd.jpg',
    ]);
    expect(await screen.findByTestId('scan-merge-summary')).toHaveTextContent('4 photos');
    expect(screen.getByText(st.mergeNone)).toBeVisible();
  });

  it('warns before it replaces edited lines, and keeps them on "Keep my edits"', async () => {
    await openStitched();
    await renameFirst('My own name');
    await removePhotoN(2);
    expect(screen.getByTestId('scan-photos-confirm')).toHaveTextContent(st.editsWarning);
    expect(stitch).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: en.common.keepMyEdits }));
    expect(screen.queryByTestId('scan-photos-confirm')).toBeNull();
    expect(stitch).toHaveBeenCalledTimes(1);
    expect(itemRowNames()[0]).toMatch(/^My own name /);
  });

  it('reads again after "Read again", keeps the expense details, and replaces the lines', async () => {
    await openStitched();
    // The details typed in the form stay; the lines are read again.
    await useItems();
    await userEvent.type(screen.getByLabelText(en.common.description), 'Big shop');
    await backToScanned();
    await renameFirst('My own name');
    stitch.mockResolvedValueOnce(
      stitched(2, { merge: { photos: 2, unreadable: [], messages: [] } }),
    );
    await removePhotoN(3);
    await userEvent.click(screen.getByRole('button', { name: st.editsConfirm }));
    await waitFor(() => expect(stitch).toHaveBeenCalledTimes(2));
    expect(stitch.mock.calls[1]?.[0].photos).toHaveLength(2);
    expect(await screen.findByTestId('scan-merge-summary')).toHaveTextContent('2 photos');
    expect(itemRowNames()[0]).toMatch(/^Tea /);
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
    stitch.mockResolvedValueOnce(
      stitched(2, { merge: { photos: 2, unreadable: [], messages: [] } }),
    );
    await removePhotoN(3);
    await waitFor(() => expect(stitch).toHaveBeenCalledTimes(2));
    expect(await screen.findByTestId('scan-merge-summary')).toHaveTextContent('2 photos');
    await useItems();
    expect(screen.getByRole('button', { name: pf.remove('Ben') })).toBeVisible();
    expect(screen.getByLabelText(pf.amountLabel('Ben'))).toHaveValue('3.40');
  });

  it('cancel of a second read goes back to the review as it was', async () => {
    await openStitched();
    stitch.mockImplementationOnce(() => new Promise(() => undefined));
    await removePhotoN(1);
    await userEvent.click(await screen.findByRole('button', { name: s.progress.cancel }));
    await expectHeading({ name: en.scan.scanned.title });
    expect(screen.getByTestId('scan-merge-summary')).toHaveTextContent('3 photos');
    expect(photosRow()).toHaveTextContent(sc.photosSub(3));
  });

  it('keeps the review and says why when the second read fails', async () => {
    await openStitched();
    stitch.mockResolvedValueOnce({ kind: 'failed', failure: { kind: 'reader_offline' } });
    await removePhotoN(1);
    expect(await screen.findByRole('alert')).toHaveTextContent(s.failure.reader_offline.title);
    expect(screen.getByTestId('scan-merge-summary')).toHaveTextContent('3 photos');
  });

  it('stops adding at the cap', async () => {
    stitch.mockResolvedValueOnce(stitched(SCAN_MAX_PHOTOS));
    renderScan();
    await userEvent.upload(
      await screen.findByTestId('scan-file-input'),
      Array.from({ length: SCAN_MAX_PHOTOS + 2 }, (_, i) => photo(`p${i}.jpg`)),
    );
    await screen.findByRole('heading', { name: en.scan.scanned.title });
    expect(stitch.mock.calls[0]?.[0].photos).toHaveLength(SCAN_MAX_PHOTOS);
    const sheet = await openPhotos();
    expect(sheet.getByText(st.limit(SCAN_MAX_PHOTOS))).toBeVisible();
    expect(sheet.getByRole('button', { name: en.attachments.section.add })).toBeDisabled();
  });

  it('joins a second photo to the one that was read the usual way', async () => {
    device.mockResolvedValue(single());
    renderScan();
    await userEvent.upload(await screen.findByTestId('scan-file-input'), photo('a.jpg'));
    await screen.findByRole('heading', { name: en.scan.scanned.title });
    stitch.mockResolvedValueOnce(
      stitched(2, { merge: { photos: 2, unreadable: [], messages: [] } }),
    );
    await openPhotos();
    await userEvent.upload(screen.getByTestId('photo-sheet-add-input'), photo('b.jpg'));
    await waitFor(() => expect(stitch).toHaveBeenCalledTimes(1));
    expect(stitch.mock.calls[0]?.[0].photos.map((p) => p.file.name)).toEqual(['a.jpg', 'b.jpg']);
    expect(await screen.findByTestId('scan-merge-summary')).toHaveTextContent('2 photos');
  });
});

describe('the total check offers what the reader saw', () => {
  it('lists a line not read as an item, with a +, and adds it at the gap', async () => {
    const outcome = single();
    if (outcome.kind === 'done') {
      outcome.draft = gbpDraft({ total_minor: 1000 });
      outcome.info = { ...outcome.info, unreadLines: ['BREAD 6AT'] };
    }
    device.mockResolvedValue(outcome);
    renderScan();
    await userEvent.upload(await screen.findByTestId('scan-file-input'), photo('a.jpg'));
    const add = await screen.findByRole('button', { name: /^BREAD 6AT/ });
    expect(add).toHaveTextContent(en.scan.scanned.totalCheck.unread);
    await userEvent.click(add);
    expect(screen.getByRole('dialog', { name: 'Item' })).toBeVisible();
    await waitFor(() => expect(document.querySelector('.total-check')).toBeNull());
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
