import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/api/client';
import { getDb } from '../src/db/store';
import { saveReviewDraft } from '../src/features/scan/draft-slot';
import { loadReviewDraft } from '../src/features/scan/draft-store';
import type { ScanLimits } from '../src/features/scan/run';
import { resetScanStatus } from '../src/features/scan/status';
import { en } from '../src/i18n/en';
import { outboxEvents } from './expenses-support';
import { resetAll, expectHeading } from './helpers';
import {
  deviceOcr,
  HOSTED,
  imagePipeline,
  installBrowserPictures,
  receiptPage,
  scanServer,
  serverAnswers,
  useScanClock,
} from './scan-edges';
import { choosePhotos, photo, readOnServerOnly } from './scan-screen-support';
import { gbpDraft } from './scan-support';
import {
  expectScanned,
  itemRowNames,
  openPhotos,
  photosRow,
  removePhotoN,
  renameFirst,
  saveScanned,
  sc,
} from './scanned-support';
import { renderAt } from './render-at';
import { reviewFromScan } from '../src/features/scan/review';
import { world } from './world';

/*
 * The server scan with several photos (F14): the pick, the limits, the words for each provider,
 * and the second send after a change of the photos. Only the edges are fakes: the scan server,
 * the OCR engine, the image pipeline and the upload of kept photos. The multipart body is in
 * scan-client.test.ts.
 */

vi.mock('../src/api/scan', () => import('./scan-edges').then((m) => m.scanApi));
vi.mock('../src/features/scan/ocr/paddle-engine', () =>
  import('./scan-edges').then((m) => m.paddleModule),
);
vi.mock('../src/api/attachments', () => ({
  uploadAttachment: vi.fn(() => Promise.resolve()),
  downloadAttachment: vi.fn(),
}));
vi.mock('../src/features/attachments/image', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/attachments/image')>()),
  prepareImage: (await import('./scan-edges')).fakePrepare,
}));

const s = en.scan;
const r = s.review;
const st = s.stitch;

const BASE: ScanLimits = {
  enabled: true,
  max_image_bytes: 2_097_152,
  max_image_side: 4096,
  scans_per_group_per_day: 20,
};
const LOCAL_MANY: ScanLimits = {
  ...BASE,
  provider: 'example',
  max_photos: 3,
  max_total_image_bytes: 6_000_000,
};

beforeEach(async () => {
  await world().member('Dan', { joined: '2025-10-15' }).save();
  resetScanStatus();
  window.localStorage.clear();
  window.sessionStorage.clear();
  scanServer.reset(HOSTED);
  imagePipeline.open();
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

/** The review's "n photos" note of a server reading (the Photos row says it too). */
const serverPhotosNote = (n: number) =>
  screen.queryAllByText(st.serverPhotos(n)).find((el) => photosRow()?.contains(el) !== true) ??
  null;

/** The photos of each scan the server got, by name. */
const sent = () => scanServer.received.map((scan) => scan.photos);

async function openServerReview(files = ['a.jpg', 'b.jpg', 'c.jpg']) {
  scanServer.reads(gbpDraft());
  renderAt('/group/scan');
  await readOnServerOnly();
  await choosePhotos(...files.map(photo));
  await serverAnswers();
  await expectScanned();
}

/** What an older Claude API server, which sends no `sent_to`, is named. */
const CLAUDE = "Anthropic's Claude API";

describe('words for each provider, before anything is sent', () => {
  it('keeps the device reader the default, with its own words', async () => {
    renderAt('/group/scan');
    expect(await screen.findByRole('button', { name: en.common.onDeviceOcr })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText(s.capture.modeDeviceHint)).toBeVisible();
  });

  it('says plainly that the photos go on to the Claude API when the provider is anthropic', async () => {
    renderAt('/group/scan');
    await readOnServerOnly();
    const text = screen.getByText(s.capture.modeServerHintHosted(CLAUDE)).textContent ?? '';
    expect(text).toMatch(/Uploaded to this server/);
    expect(text).toMatch(/Anthropic's Claude API/);
    // The statement says what happens, once: no reassurance, and not repeated in the choice.
    expect(text).not.toMatch(/personal details|does not keep/);
    expect(screen.getAllByText(/Anthropic's Claude API/)).toHaveLength(1);
    // No model is named in the text of the screen.
    expect(document.body.textContent).not.toMatch(/haiku|sonnet|opus/i);
  });

  it('names where the photos go in the words the server sends, for any provider', async () => {
    scanServer.reset({ ...HOSTED, provider: 'openai-compatible', sent_to: 'OpenRouter' });
    renderAt('/group/scan');
    await readOnServerOnly();
    const text = screen.getByText(s.capture.modeServerHintHosted('OpenRouter')).textContent ?? '';
    expect(text).toMatch(/sent to OpenRouter/);
    expect(screen.queryByText(/Anthropic/)).toBeNull();
  });

  it('keeps the generic words for a provider that sends the photos nowhere else', async () => {
    scanServer.reset({ ...BASE, provider: 'example', max_photos: 1 });
    renderAt('/group/scan');
    await readOnServerOnly();
    expect(screen.getByText(s.capture.modeServerHint)).toBeVisible();
    expect(screen.getAllByText(/Uploaded to this server/)).toHaveLength(1);
    expect(screen.queryByText(/Anthropic/)).toBeNull();
  });

  it('uses the generic words for a server that names no provider', async () => {
    scanServer.reset(BASE);
    renderAt('/group/scan');
    await readOnServerOnly();
    expect(screen.getByText(s.capture.modeServerHint)).toBeVisible();
  });

  it('repeats the warning next to "Try the server instead" after a weak device read', async () => {
    // The lines come to 7.00 and the receipt says 9.00: the reader needs help.
    deviceOcr.reads(receiptPage('Tea 5.00', 'Cake 2.00', 'Total 9.00'));
    renderAt('/group/scan');
    await choosePhotos(photo('a.jpg'));
    await expectScanned();
    expect(screen.getByText(r.tryServerHintHosted(CLAUDE))).toBeVisible();
  });

  it('does not repeat where the photos go on the progress screen', async () => {
    scanServer.holds();
    renderAt('/group/scan');
    await readOnServerOnly();
    await choosePhotos(photo('a.jpg'), photo('b.jpg'));
    expect(await screen.findByText(s.progress.note)).toBeVisible();
    expect(screen.queryByText(/Anthropic/)).toBeNull();
  });
});

describe('capture with a server that reads one photo', () => {
  it('keeps today: one photo, the old message, one raw file', async () => {
    scanServer.reset({
      ...BASE,
      provider: 'example',
      max_photos: 1,
      max_total_image_bytes: BASE.max_image_bytes,
    });
    scanServer.reads(gbpDraft());
    renderAt('/group/scan');
    await readOnServerOnly();
    expect(screen.getByTestId('scan-file-input')).not.toHaveAttribute('multiple');
    expect(screen.getByText(st.serverOne)).toBeVisible();
    await choosePhotos(photo('a.jpg'));
    await serverAnswers();
    await expectScanned();
    expect(sent()).toEqual([['a.jpg']]);
    // No Photos sheet and no "n photos" note for a one photo server: the Photos row shows the
    // photo as it was sent.
    expect(serverPhotosNote(1)).toBeNull();
    const row = photosRow();
    expect(row).not.toBeNull();
    await userEvent.click(row as HTMLElement);
    const sheet = screen.getByRole('dialog', { name: en.attachments.section.title });
    expect(within(sheet).getByRole('button', { name: en.pictures.viewer.sent })).toBeVisible();
  });

  it('takes the same path when the status has no photo fields (an older server)', async () => {
    scanServer.reset(BASE);
    renderAt('/group/scan');
    await readOnServerOnly();
    expect(screen.getByTestId('scan-file-input')).not.toHaveAttribute('multiple');
    expect(screen.getByText(st.serverOne)).toBeVisible();
  });
});

describe('several photos on the server', () => {
  it('lets the gallery pick many and tells how many the server reads', async () => {
    renderAt('/group/scan');
    await readOnServerOnly();
    expect(screen.getByTestId('scan-file-input')).toHaveAttribute('multiple');
    expect(screen.getByText(st.serverMany(4))).toBeVisible();
    // The guided camera entry shows on the server path too (the test browser has no camera).
    expect(screen.getByText(s.capture.cameraMissing)).toBeVisible();
  });

  it('works for another provider that takes several photos', async () => {
    scanServer.reset(LOCAL_MANY);
    renderAt('/group/scan');
    await readOnServerOnly();
    expect(screen.getByTestId('scan-file-input')).toHaveAttribute('multiple');
    expect(screen.getByText(st.serverMany(3))).toBeVisible();
    expect(screen.getByText(s.capture.modeServerHint)).toBeVisible();
  });

  it('sends all picked photos in one scan in order, and shows "3 photos"', async () => {
    await openServerReview();
    expect(sent()).toEqual([['a.jpg', 'b.jpg', 'c.jpg']]);
    expect(serverPhotosNote(3)).toBeVisible();
    expect(
      screen.getByRole('region', { name: `${sc.receipt} · ${sc.readServerHosted(CLAUDE)}` }),
    ).toBeVisible();
    expect(photosRow()).toHaveTextContent(sc.photosSub(3));
    const sheet = await openPhotos();
    expect(sheet.getByText(st.serverResend(CLAUDE))).toBeVisible();
  });

  it('says plainly when photos beyond the limit were left out', async () => {
    scanServer.reads(gbpDraft());
    renderAt('/group/scan');
    await readOnServerOnly();
    await choosePhotos(...['a', 'b', 'c', 'd', 'e', 'f'].map((n) => photo(`${n}.jpg`)));
    await serverAnswers();
    await expectScanned();
    expect(sent()).toEqual([['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg']]);
    expect(screen.getByRole('alert')).toHaveTextContent(st.limitDropped(4, 4));
    const sheet = await openPhotos();
    expect(sheet.getByText(st.limit(4))).toBeVisible();
    expect(sheet.getByRole('button', { name: en.attachments.section.add })).toBeDisabled();
  });

  it('says plainly when the photos were made smaller to fit', async () => {
    // Two photos at the usual side come to about 4.1 kB: more than this server takes in all.
    scanServer.reset({ ...HOSTED, max_image_bytes: 3_000, max_total_image_bytes: 3_500 });
    scanServer.reads(gbpDraft());
    renderAt('/group/scan');
    await readOnServerOnly();
    await choosePhotos(photo('a.jpg'), photo('b.jpg'));
    await serverAnswers();
    await expectScanned();
    expect(screen.getByRole('alert')).toHaveTextContent(st.shrunk);
    expect(sent()).toEqual([['a.jpg', 'b.jpg']]);
  });

  it('shows the plural words while the photos are prepared and sent', async () => {
    imagePipeline.close();
    scanServer.upload.close();
    renderAt('/group/scan');
    await readOnServerOnly();

    await choosePhotos(photo('a.jpg'), photo('b.jpg'));

    expect(await screen.findByText(s.progress.preparingMany(2))).toBeVisible();
    imagePipeline.open();
    expect(await screen.findByText(s.progress.uploadingMany(2))).toBeVisible();
  });

  it('shows a failure of the first send with its own message', async () => {
    // Not even the smallest readable side of a photo fits this server.
    scanServer.reset({ ...HOSTED, max_image_bytes: 500 });
    renderAt('/group/scan');
    await readOnServerOnly();
    await choosePhotos(photo('a.jpg'), photo('b.jpg'));
    expect(await screen.findByRole('alert')).toHaveTextContent(s.failure.photos_too_large.body);
  });

  it('cancels a send and goes back to the capture view', async () => {
    scanServer.holds();
    renderAt('/group/scan');
    await readOnServerOnly();
    await choosePhotos(photo('a.jpg'), photo('b.jpg'));
    await userEvent.click(await screen.findByRole('button', { name: s.progress.cancel }));
    await expectHeading({ level: 1, name: en.scan.capture.title });
  });

  it('reads one photo on a many photo server and keeps "Keep the photo"', async () => {
    scanServer.reads(gbpDraft());
    renderAt('/group/scan');
    await readOnServerOnly();
    await choosePhotos(photo('a.jpg'));
    await serverAnswers();
    await expectScanned();
    expect(sent()).toEqual([['a.jpg']]);
    expect(screen.getByLabelText(r.keepPhoto)).toBeVisible();
    expect(serverPhotosNote(1)).toBeNull();
  });

  it('keeps several photos read by the server with the expense when the member asks', async () => {
    scanServer.reads(gbpDraft());
    const router = renderAt('/group/scan');
    await readOnServerOnly();
    await choosePhotos(...['a.jpg', 'b.jpg', 'c.jpg'].map(photo));
    await serverAnswers();
    await expectScanned();
    const keep = screen.getByRole('switch', { name: r.keepPhoto });
    // Optional and off by default, with the one statement of where the photos go.
    expect(keep).not.toBeChecked();
    expect(screen.getByText(r.keepPhotoHint)).toBeVisible();
    await userEvent.click(keep);
    await saveScanned('Shop');
    await waitFor(() => expect(router.state.location.pathname).toBe('/expenses'));
    const expenseId = (await outboxEvents()).find((e) => e.type === 'expense.created')?.entity_id;
    await waitFor(async () => {
      const rows = await getDb().attachments.toArray();
      expect(rows).toHaveLength(3);
      expect(rows.every((row) => row.owner_id === expenseId)).toBe(true);
      // The uploads are done, so no write of this test lands in the next one.
      expect(rows.every((row) => row.state === 'uploaded')).toBe(true);
    });
  });

  it('keeps no photo of a server reading when the switch stays off', async () => {
    await openServerReview();
    expect(screen.getByRole('switch', { name: r.keepPhoto })).not.toBeChecked();
    await saveScanned('Shop');
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
    expect(await getDb().attachments.count()).toBe(0);
  });
});

describe('changing the photos of a server draft', () => {
  it('adds a photo with no warning when the lines were not edited, and sends all again', async () => {
    await openServerReview();
    scanServer.reads(gbpDraft());
    await openPhotos();
    // The add input is hidden behind its button.
    await userEvent.upload(screen.getByTestId('photo-sheet-add-input'), photo('d.jpg'));
    await serverAnswers();
    await waitFor(() => expect(serverPhotosNote(4)).toBeVisible());
    expect(sent()).toEqual([
      ['a.jpg', 'b.jpg', 'c.jpg'],
      ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg'],
    ]);
  });

  it('asks before it replaces edited lines, and keeps them on "Keep my edits"', async () => {
    await openServerReview();
    await renameFirst('My own name');
    // Retake photo 2 opens the picker, which the test fills.
    await openPhotos(2);
    // The retake input is hidden behind its button.
    await userEvent.upload(screen.getByTestId('photo-retake-input'), photo('b2.jpg'));
    expect(screen.getByText(st.editsWarning)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: en.common.keepMyEdits }));
    expect(itemRowNames()[0]).toMatch(/^My own name /);
    expect(sent()).toHaveLength(1);
  });

  it('sends all photos again only after "Read again", keeps the details, replaces the lines', async () => {
    await openServerReview();
    await renameFirst('My own name');
    scanServer.reads(gbpDraft());
    await removePhotoN(3);
    expect(sent()).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: st.editsConfirm }));
    await serverAnswers();
    await waitFor(() => expect(serverPhotosNote(2)).toBeVisible());
    expect(sent()[1]).toEqual(['a.jpg', 'b.jpg']);
    expect(itemRowNames()[0]).toMatch(/^Tea /);
  });

  it('keeps the review and says why when the second send fails', async () => {
    await openServerReview();
    scanServer.refuses(new ApiError('network', 0, 'network'));
    await removePhotoN(1);
    expect(await screen.findByRole('alert')).toHaveTextContent(s.failure.offline.title);
    expect(serverPhotosNote(3)).toBeVisible();
    expect(photosRow()).toHaveTextContent(sc.photosSub(3));
  });

  it('goes back to the review as it was when the second send is cancelled', async () => {
    await openServerReview();
    scanServer.holds();
    await removePhotoN(1);
    await userEvent.click(await screen.findByRole('button', { name: s.progress.cancel }));
    await expectHeading({ level: 1, name: en.scan.scanned.title });
    expect(serverPhotosNote(3)).toBeVisible();
  });
});

describe('the kept draft of a server read', () => {
  it('keeps the photo count as text, and says the photos are gone after a reload', async () => {
    const state = {
      ...reviewFromScan(gbpDraft(), [], { date: '2026-01-01', payerId: 'm1', currency: 'GBP' }),
      serverPhotos: 3,
    };
    saveReviewDraft('g1', state);
    expect(loadReviewDraft('g1')?.serverPhotos).toBe(3);
    expect(JSON.stringify(window.sessionStorage)).not.toMatch(/blob|File/);
    saveReviewDraft('g1', { ...state, serverPhotos: -4 });
    expect(loadReviewDraft('g1')?.serverPhotos).toBe(0);
  });
});
