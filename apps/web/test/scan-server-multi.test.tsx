import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { getScanStatus } from '../src/api/scan';
import { uploadAttachment } from '../src/api/attachments';
import { getDb } from '../src/db/schema';
import { prepareImage } from '../src/features/attachments/image';
import { saveReviewDraft } from '../src/features/scan/draft-slot';
import { loadReviewDraft } from '../src/features/scan/draft-store';
import { runOnePhoto, type StitchOutcome } from '../src/features/scan/stitch/run';
import { reviewFromScan } from '../src/features/scan/review';
import { runScan, type ScanLimits, type ScanOutcome } from '../src/features/scan/run';
import { resetScanStatus } from '../src/features/scan/status';
import { en } from '../src/i18n/en';
import { fakePrepared } from './attachments-support';
import { outboxEvents, seedWithDan } from './expenses-support';
import { resetAll } from './helpers';
import { gbpDraft } from './scan-support';

/*
 * The server scan with several photos (F14): the pick, the limits, the words for each provider,
 * and the second send after a change of the photos. `runScan` is a fake: its own tests are in
 * scan-logic.test.ts, and the multipart body is in scan-client.test.ts.
 */

vi.mock('../src/api/scan', () => ({
  getScanStatus: vi.fn(),
  startScan: vi.fn(),
  readScanJob: vi.fn(),
}));
vi.mock('../src/api/attachments', () => ({
  uploadAttachment: vi.fn(),
  downloadAttachment: vi.fn(),
}));
vi.mock('../src/features/attachments/image', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/attachments/image')>()),
  prepareImage: vi.fn(),
}));
vi.mock('../src/features/scan/stitch/run', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/scan/stitch/run')>()),
  runOnePhoto: vi.fn(),
}));
vi.mock('../src/features/scan/run', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/scan/run')>()),
  runScan: vi.fn(),
}));

const s = en.scan;
const r = s.review;
const st = s.stitch;
const status = vi.mocked(getScanStatus);
const scan = vi.mocked(runScan);
const device = vi.mocked(runOnePhoto);

const BASE: ScanLimits = {
  enabled: true,
  max_image_bytes: 2_097_152,
  max_image_side: 4096,
  scans_per_group_per_day: 20,
};
const HOSTED: ScanLimits = {
  ...BASE,
  provider: 'anthropic',
  max_photos: 4,
  max_total_image_bytes: 8_000_000,
};
const LOCAL_MANY: ScanLimits = {
  ...BASE,
  provider: 'example',
  max_photos: 3,
  max_total_image_bytes: 6_000_000,
};

beforeEach(async () => {
  await seedWithDan();
  resetScanStatus();
  window.localStorage.clear();
  window.sessionStorage.clear();
  status.mockReset().mockResolvedValue(HOSTED);
  scan.mockReset();
  device.mockReset();
  vi.mocked(uploadAttachment).mockReset().mockResolvedValue(undefined);
  vi.mocked(prepareImage)
    .mockReset()
    .mockImplementation(() => fakePrepared());
  URL.createObjectURL = vi.fn(() => 'blob:test/1');
  URL.revokeObjectURL = vi.fn();
});
afterEach(async () => {
  await resetAll();
});

function renderScan() {
  const router = createMemoryRouter(routes, { initialEntries: ['/group/scan'] });
  render(<App router={router} />);
  return router;
}

const photo = (name: string) => new File([name], name, { type: 'image/jpeg' });
const done = (over: Partial<Extract<ScanOutcome, { kind: 'done' }>> = {}): ScanOutcome => ({
  kind: 'done',
  draft: gbpDraft(),
  warnings: [],
  ...over,
});
const names = (call: number) => scan.mock.calls[call]?.[0].files.map((f) => (f as File).name);

async function chooseServer() {
  // External LLM only: turn it on, then turn on-device OCR off.
  await userEvent.click(await screen.findByRole('button', { name: 'External LLM' }));
  await userEvent.click(screen.getByRole('button', { name: 'On-device OCR' }));
}

async function openServerReview(files = ['a.jpg', 'b.jpg', 'c.jpg']) {
  scan.mockResolvedValueOnce(done());
  renderScan();
  await chooseServer();
  await userEvent.upload(screen.getByTestId('scan-file-input'), files.map(photo));
  await screen.findByRole('heading', { level: 1, name: r.heading });
}

describe('words for each provider, before anything is sent', () => {
  it('keeps the device reader the default, with its own words', async () => {
    renderScan();
    expect(await screen.findByRole('button', { name: 'On-device OCR' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByTestId('scan-privacy')).toHaveTextContent(s.capture.modeDeviceHint);
  });

  it('says plainly that the photos go on to the Claude API when the provider is anthropic', async () => {
    renderScan();
    await chooseServer();
    const text = screen.getByTestId('scan-privacy').textContent ?? '';
    expect(text).toBe(s.capture.modeServerHintHosted);
    expect(text).toMatch(/Uploaded to this server/);
    expect(text).toMatch(/Anthropic's Claude API/);
    // The statement says what happens, once: no reassurance, and not repeated in the choice.
    expect(text).not.toMatch(/personal details|does not keep/);
    expect(screen.getAllByText(/Anthropic's Claude API/)).toHaveLength(1);
    // No model is named in the text of the screen.
    expect(document.body.textContent).not.toMatch(/haiku|sonnet|opus/i);
  });

  it('keeps the generic words for a provider other than the Claude API', async () => {
    status.mockResolvedValue({ ...BASE, provider: 'example', max_photos: 1 });
    renderScan();
    await chooseServer();
    expect(screen.getByTestId('scan-privacy')).toHaveTextContent(s.capture.modeServerHint);
    expect(screen.getAllByText(/Uploaded to this server/)).toHaveLength(1);
    expect(screen.queryByText(/Anthropic/)).toBeNull();
  });

  it('uses the generic words for a server that names no provider', async () => {
    status.mockResolvedValue(BASE);
    renderScan();
    await chooseServer();
    expect(screen.getByTestId('scan-privacy')).toHaveTextContent(s.capture.modeServerHint);
  });

  it('repeats the warning next to "Try the server instead" after a weak device read', async () => {
    const weak: StitchOutcome = {
      kind: 'done',
      draft: gbpDraft(),
      warnings: [],
      info: { checkItems: [], checkLines: [], notes: [], suggestServer: true },
    };
    device.mockResolvedValue(weak);
    renderScan();
    await userEvent.upload(await screen.findByTestId('scan-file-input'), photo('a.jpg'));
    await screen.findByRole('heading', { level: 1, name: r.heading });
    expect(screen.getByTestId('scan-try-server-hint')).toHaveTextContent(r.tryServerHintHosted);
    expect(screen.getByTestId('scan-try-server-hint').textContent).toMatch(/Anthropic/);
  });

  it('does not repeat where the photos go on the progress screen', async () => {
    scan.mockImplementation(() => new Promise(() => undefined));
    renderScan();
    await chooseServer();
    await userEvent.upload(screen.getByTestId('scan-file-input'), [photo('a.jpg'), photo('b.jpg')]);
    expect(await screen.findByText(s.progress.note)).toBeVisible();
    expect(screen.queryByText(/Anthropic/)).toBeNull();
  });
});

describe('capture with a server that reads one photo', () => {
  it('keeps today: one photo, the old message, one raw file', async () => {
    status.mockResolvedValue({
      ...BASE,
      provider: 'example',
      max_photos: 1,
      max_total_image_bytes: BASE.max_image_bytes,
    });
    scan.mockResolvedValue(done());
    renderScan();
    await chooseServer();
    expect(screen.getByTestId('scan-file-input')).not.toHaveAttribute('multiple');
    expect(screen.getByTestId('scan-stitch-tip')).toHaveTextContent(st.serverOne);
    await userEvent.upload(screen.getByTestId('scan-file-input'), photo('a.jpg'));
    await screen.findByRole('heading', { level: 1, name: r.heading });
    expect(scan).toHaveBeenCalledTimes(1);
    expect(names(0)).toEqual(['a.jpg']);
    // No photo panel and no "n photos" for a one photo server.
    expect(screen.queryByTestId('scan-photos')).toBeNull();
    expect(screen.queryByTestId('scan-server-photos')).toBeNull();
  });

  it('takes the same path when the status has no photo fields (an older server)', async () => {
    status.mockResolvedValue(BASE);
    renderScan();
    await chooseServer();
    expect(screen.getByTestId('scan-file-input')).not.toHaveAttribute('multiple');
    expect(screen.getByTestId('scan-stitch-tip')).toHaveTextContent(st.serverOne);
  });
});

describe('several photos on the server', () => {
  it('lets the gallery pick many and tells how many the server reads', async () => {
    renderScan();
    await chooseServer();
    expect(screen.getByTestId('scan-file-input')).toHaveAttribute('multiple');
    expect(screen.getByTestId('scan-stitch-tip')).toHaveTextContent(st.serverMany(4));
    // The guided camera entry shows on the server path too (the test browser has no camera).
    expect(screen.getByTestId('scan-camera-missing')).toBeVisible();
  });

  it('works for another provider that takes several photos', async () => {
    status.mockResolvedValue(LOCAL_MANY);
    renderScan();
    await chooseServer();
    expect(screen.getByTestId('scan-file-input')).toHaveAttribute('multiple');
    expect(screen.getByTestId('scan-stitch-tip')).toHaveTextContent(st.serverMany(3));
    expect(screen.getByTestId('scan-privacy')).toHaveTextContent(s.capture.modeServerHint);
  });

  it('sends all picked photos in one scan in order, and shows "3 photos"', async () => {
    await openServerReview();
    expect(scan).toHaveBeenCalledTimes(1);
    expect(names(0)).toEqual(['a.jpg', 'b.jpg', 'c.jpg']);
    expect(scan.mock.calls[0]?.[0].limits).toEqual(HOSTED);
    expect(screen.getByTestId('scan-server-photos')).toHaveTextContent('3 photos');
    expect(screen.getByTestId('scan-path')).toHaveTextContent(r.pathServerHosted);
    expect(within(screen.getByTestId('scan-photos')).getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByTestId('scan-photos-resend')).toHaveTextContent(st.serverResend(true));
  });

  it('says plainly when photos beyond the limit were left out', async () => {
    scan.mockResolvedValueOnce(done());
    renderScan();
    await chooseServer();
    await userEvent.upload(
      screen.getByTestId('scan-file-input'),
      ['a', 'b', 'c', 'd', 'e', 'f'].map((n) => photo(`${n}.jpg`)),
    );
    await screen.findByRole('heading', { level: 1, name: r.heading });
    expect(names(0)).toEqual(['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg']);
    expect(screen.getByRole('alert')).toHaveTextContent(st.limitDropped(4, 4));
    expect(screen.queryByRole('button', { name: st.addCamera })).toBeNull();
    expect(screen.getByText(st.limit(4))).toBeVisible();
  });

  it('says plainly when the photos were made smaller to fit', async () => {
    scan.mockResolvedValueOnce(done({ shrunk: true }));
    renderScan();
    await chooseServer();
    await userEvent.upload(screen.getByTestId('scan-file-input'), [photo('a.jpg'), photo('b.jpg')]);
    await screen.findByRole('heading', { level: 1, name: r.heading });
    expect(screen.getByRole('alert')).toHaveTextContent(st.shrunk);
  });

  it('shows the plural words while the photos are prepared and sent', async () => {
    let onStage: (stage: 'uploading') => void = () => undefined;
    scan.mockImplementation((input) => {
      onStage = input.onStage as typeof onStage;
      return new Promise(() => undefined);
    });
    renderScan();
    await chooseServer();
    await userEvent.upload(screen.getByTestId('scan-file-input'), [photo('a.jpg'), photo('b.jpg')]);
    expect(await screen.findByText(s.progress.preparingMany(2))).toBeVisible();
    onStage('uploading');
    expect(await screen.findByText(s.progress.uploadingMany(2))).toBeVisible();
  });

  it('shows a failure of the first send with its own message', async () => {
    scan.mockResolvedValueOnce({ kind: 'failed', failure: { kind: 'photos_too_large' } });
    renderScan();
    await chooseServer();
    await userEvent.upload(screen.getByTestId('scan-file-input'), [photo('a.jpg'), photo('b.jpg')]);
    expect(await screen.findByRole('alert')).toHaveTextContent(s.failure.photos_too_large.body);
  });

  it('cancels a send and goes back to the capture view', async () => {
    let signal: AbortSignal | undefined;
    scan.mockImplementation(
      (input) =>
        new Promise((resolve) => {
          signal = input.signal;
          input.signal.addEventListener('abort', () => resolve({ kind: 'cancelled' }));
        }),
    );
    renderScan();
    await chooseServer();
    await userEvent.upload(screen.getByTestId('scan-file-input'), [photo('a.jpg'), photo('b.jpg')]);
    await userEvent.click(await screen.findByRole('button', { name: s.progress.cancel }));
    expect(signal?.aborted).toBe(true);
    expect(
      await screen.findByRole('heading', { level: 1, name: en.common.scanReceipt }),
    ).toBeVisible();
  });

  it('reads one photo on a many photo server and keeps "Keep the photo"', async () => {
    scan.mockResolvedValueOnce(done());
    renderScan();
    await chooseServer();
    await userEvent.upload(screen.getByTestId('scan-file-input'), photo('a.jpg'));
    await screen.findByRole('heading', { level: 1, name: r.heading });
    expect(names(0)).toEqual(['a.jpg']);
    expect(screen.getByLabelText(r.keepPhoto)).toBeVisible();
    expect(screen.queryByTestId('scan-server-photos')).toBeNull();
  });

  it('keeps several photos read by the server with the expense when the member asks', async () => {
    const router = await (async () => {
      scan.mockResolvedValueOnce(done());
      const made = renderScan();
      await chooseServer();
      await userEvent.upload(
        screen.getByTestId('scan-file-input'),
        ['a.jpg', 'b.jpg', 'c.jpg'].map(photo),
      );
      await screen.findByRole('heading', { level: 1, name: r.heading });
      return made;
    })();
    const keep = screen.getByRole('switch', { name: r.keepPhoto });
    // Optional and off by default, with the one statement of where the photos go.
    expect(keep).not.toBeChecked();
    expect(screen.getByTestId('scan-keep')).toHaveTextContent(r.keepPhotoHint);
    await userEvent.click(keep);
    await userEvent.type(screen.getByLabelText(en.common.description), 'Shop');
    await userEvent.click(screen.getByRole('button', { name: r.save }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/\/assign$/));
    const expenseId = (await outboxEvents()).find((e) => e.type === 'expense.created')?.entity_id;
    await waitFor(async () => {
      const rows = await getDb().attachments.toArray();
      expect(rows).toHaveLength(3);
      expect(rows.every((row) => row.owner_id === expenseId)).toBe(true);
    });
  });

  it('keeps no photo of a server reading when the switch stays off', async () => {
    await openServerReview();
    expect(screen.getByRole('switch', { name: r.keepPhoto })).not.toBeChecked();
    await userEvent.type(screen.getByLabelText(en.common.description), 'Shop');
    await userEvent.click(screen.getByRole('button', { name: r.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
    expect(await getDb().attachments.count()).toBe(0);
  });
});

describe('changing the photos of a server draft', () => {
  it('adds a photo with no warning when the lines were not edited, and sends all again', async () => {
    await openServerReview();
    scan.mockResolvedValueOnce(done());
    await userEvent.upload(screen.getByTestId('scan-add-camera-input'), photo('d.jpg'));
    await waitFor(() => expect(scan).toHaveBeenCalledTimes(2));
    expect(names(1)).toEqual(['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg']);
    expect(await screen.findByTestId('scan-server-photos')).toHaveTextContent('4 photos');
  });

  it('asks before it replaces edited lines, and keeps them on "Keep my edits"', async () => {
    await openServerReview();
    const name = screen.getAllByLabelText(en.common.itemName)[0] as HTMLInputElement;
    await userEvent.clear(name);
    await userEvent.type(name, 'My own name');
    await userEvent.click(screen.getByRole('button', { name: st.retake(2) }));
    // The retake input opens the picker, which the test fills.
    await userEvent.upload(screen.getByTestId('scan-retake-input'), photo('b2.jpg'));
    expect(screen.getByTestId('scan-photos-confirm')).toHaveTextContent(st.editsWarning);
    expect(scan).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: en.common.keepMyEdits }));
    expect(scan).toHaveBeenCalledTimes(1);
    expect(screen.getAllByLabelText(en.common.itemName)[0]).toHaveValue('My own name');
  });

  it('sends all photos again only after "Read again", keeps the details, replaces the lines', async () => {
    await openServerReview();
    await userEvent.type(screen.getByLabelText(en.common.description), 'Big shop');
    const name = screen.getAllByLabelText(en.common.itemName)[0] as HTMLInputElement;
    await userEvent.clear(name);
    await userEvent.type(name, 'My own name');
    scan.mockResolvedValueOnce(done());
    await userEvent.click(screen.getByRole('button', { name: st.remove(3) }));
    expect(scan).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: st.editsConfirm }));
    await waitFor(() => expect(scan).toHaveBeenCalledTimes(2));
    expect(names(1)).toEqual(['a.jpg', 'b.jpg']);
    expect(await screen.findByTestId('scan-server-photos')).toHaveTextContent('2 photos');
    expect(screen.getAllByLabelText(en.common.itemName)[0]).toHaveValue('Tea');
    expect(screen.getByLabelText(en.common.description)).toHaveValue('Big shop');
  });

  it('keeps the review and says why when the second send fails', async () => {
    await openServerReview();
    scan.mockResolvedValueOnce({ kind: 'failed', failure: { kind: 'offline' } });
    await userEvent.click(screen.getByRole('button', { name: st.remove(1) }));
    expect(await screen.findByRole('alert')).toHaveTextContent(s.failure.offline.title);
    expect(screen.getByTestId('scan-server-photos')).toHaveTextContent('3 photos');
    expect(within(screen.getByTestId('scan-photos')).getAllByRole('listitem')).toHaveLength(3);
  });

  it('goes back to the review as it was when the second send is cancelled', async () => {
    await openServerReview();
    scan.mockImplementationOnce(() => new Promise(() => undefined));
    await userEvent.click(screen.getByRole('button', { name: st.remove(1) }));
    await userEvent.click(await screen.findByRole('button', { name: s.progress.cancel }));
    expect(await screen.findByRole('heading', { level: 1, name: r.heading })).toBeVisible();
    expect(screen.getByTestId('scan-server-photos')).toHaveTextContent('3 photos');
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
