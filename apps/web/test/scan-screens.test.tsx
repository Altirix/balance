import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from '../src/app/router';
import { ExpenseCreatedPayload } from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { getScanStatus } from '../src/api/scan';
import { ApiError } from '../src/api/client';
import { uploadAttachment } from '../src/api/attachments';
import { getDb } from '../src/db/schema';
import { prepareImage } from '../src/features/attachments/image';
import { cancelUploadRetry } from '../src/features/attachments/queue';
import { SCAN_FAILURE_KINDS, type ScanFailure } from '../src/features/scan/failure';
import { runOnePhoto, type StitchOutcome } from '../src/features/scan/stitch/run';
import { runScan, type ScanOutcome } from '../src/features/scan/run';
import { resetScanStatus } from '../src/features/scan/status';
import { loadReviewDraft } from '../src/features/scan/draft-store';
import { en } from '../src/i18n/en';
import { createCategory } from '../src/features/categories';
import { fakePrepared } from './attachments-support';
import { outboxEvents, seedWithDan } from './expenses-support';
import { resetAll } from './helpers';
import { gbpDraft, restaurantDraft } from './scan-support';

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
const status = vi.mocked(getScanStatus);
const scan = vi.mocked(runScan);
const device = vi.mocked(runOnePhoto);
const prepare = vi.mocked(prepareImage);
const upload = vi.mocked(uploadAttachment);

const ENABLED = {
  enabled: true as const,
  max_image_bytes: 2_097_152,
  max_image_side: 4096,
  scans_per_group_per_day: 20,
};

let world: Awaited<ReturnType<typeof seedWithDan>>;

beforeEach(async () => {
  world = await seedWithDan();
  resetScanStatus();
  window.localStorage.clear();
  window.sessionStorage.clear();
  status.mockReset().mockResolvedValue(ENABLED);
  scan.mockReset();
  device.mockReset();
  prepare.mockReset();
  upload.mockReset().mockResolvedValue(undefined);
  URL.createObjectURL = vi.fn(() => 'blob:test/1');
  URL.revokeObjectURL = vi.fn();
});
afterEach(async () => {
  cancelUploadRetry(world.groupId);
  await resetAll();
});

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} />);
  return router;
}

const photo = () => new File(['x'], 'receipt.jpg', { type: 'image/jpeg' });

/** Makes the next scan end with this outcome. */
function scanEnds(outcome: ScanOutcome) {
  scan.mockResolvedValue(outcome);
}
const failedWith = (failure: ScanFailure): ScanOutcome => ({ kind: 'failed', failure });

/** Picks a photo. The default is the server path (the radio shows when the server scans). */
async function pickPhoto(file = photo(), via: 'server' | 'device' = 'server') {
  const input = await screen.findByTestId('scan-file-input');
  if (via === 'server') {
    // External LLM only: turn it on, then turn on-device OCR off.
    await userEvent.click(await screen.findByRole('button', { name: 'External LLM' }));
    await userEvent.click(screen.getByRole('button', { name: 'On-device OCR' }));
  }
  await userEvent.upload(input, file);
}

async function openReview(draft = gbpDraft(), warnings: never[] = []) {
  scanEnds({ kind: 'done', draft, warnings });
  const router = renderAt('/group/scan');
  await pickPhoto();
  await screen.findByRole('heading', { level: 1, name: r.heading });
  return router;
}

describe('Back between add expense and scan (no loop)', () => {
  it('goes up: list, add, scan, Back, Back lands on the list, and keeps what was typed', async () => {
    const router = renderAt('/expenses');
    await userEvent.click(await screen.findByRole('link', { name: /^Add (the first )?expense$/ }));
    expect(router.state.location.pathname).toBe('/group/add');
    await userEvent.type(await screen.findByLabelText(en.common.description), 'Taxi');
    await userEvent.click(await screen.findByRole('link', { name: en.common.scanReceipt }));
    expect(
      await screen.findByRole('heading', { level: 1, name: en.common.scanReceipt }),
    ).toBeVisible();

    // Back on Scan pops to the same Add entry: the form still holds the description.
    await userEvent.click(screen.getByRole('link', { name: s.capture.back }));
    expect(router.state.location.pathname).toBe('/group/add');
    expect(router.state.historyAction).toBe('POP');
    expect(await screen.findByLabelText(en.common.description)).toHaveValue('Taxi');

    // Back on Add goes up to the list it was opened from, not to Scan again.
    await userEvent.click(screen.getByRole('link', { name: en.common.back }));
    expect(router.state.location.pathname).toBe('/expenses');
    expect(router.state.historyAction).toBe('POP');
    expect(
      await screen.findByRole('heading', { level: 1, name: en.common.expenses }),
    ).toBeVisible();
  });

  it('from the group home, Add then Scan then Back twice lands on the group home', async () => {
    const router = renderAt('/group');
    await userEvent.click(
      await screen.findByRole('link', { name: /^\+?\s?Add (the first )?expense$/ }),
    );
    await userEvent.click(await screen.findByRole('link', { name: en.common.scanReceipt }));
    await userEvent.click(await screen.findByRole('link', { name: s.capture.back }));
    await userEvent.click(await screen.findByRole('link', { name: en.common.back }));
    expect(router.state.location.pathname).toBe('/group');
  });

  it('opened straight from a link (no trail), Back on Scan opens Add, and Back on Add the list', async () => {
    const router = renderAt('/group/scan');
    await userEvent.click(await screen.findByRole('link', { name: s.capture.back }));
    expect(router.state.location.pathname).toBe('/group/add');
    expect(router.state.historyAction).toBe('REPLACE');
    await userEvent.click(await screen.findByRole('link', { name: en.common.back }));
    expect(router.state.location.pathname).toBe('/expenses');
  });
});

describe('the entry on the add expense screen', () => {
  it('shows "Scan receipt" when the server scans, and opens the scan screen', async () => {
    const router = renderAt('/group/add');
    const link = await screen.findByRole('link', { name: en.common.scanReceipt });
    expect(link).toHaveAttribute('href', '/group/scan');
    await userEvent.click(link);
    expect(router.state.location.pathname).toBe('/group/scan');
    expect(
      await screen.findByRole('heading', { level: 1, name: en.common.scanReceipt }),
    ).toBeVisible();
  });

  it('shows the button, with no error, when the server scan is off', async () => {
    status.mockResolvedValue({ enabled: false });
    renderAt('/group/add');
    expect(await screen.findByRole('link', { name: en.common.scanReceipt })).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the button while offline, because the reader works on the device', async () => {
    const onLine = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    try {
      renderAt('/group/add');
      expect(await screen.findByRole('link', { name: en.common.scanReceipt })).toBeVisible();
      expect(status).not.toHaveBeenCalled();
    } finally {
      onLine.mockRestore();
    }
  });

  it('is not on the edit screen', async () => {
    const { pendingExpense } = await import('./attachments-support');
    const id = await pendingExpense(world);
    renderAt(`/expenses/${id}/edit`);
    await screen.findByLabelText(en.common.amount);
    expect(screen.queryByRole('link', { name: en.common.scanReceipt })).toBeNull();
  });
});

describe('capture and progress', () => {
  it('has a camera input and a gallery input for images', async () => {
    renderAt('/group/scan');
    const camera = await screen.findByTestId('scan-camera-input');
    expect(camera).toHaveAttribute('accept', 'image/*');
    expect(camera).toHaveAttribute('capture', 'environment');
    const gallery = screen.getByTestId('scan-file-input');
    // The gallery also takes a receipt PDF (13.6).
    expect(gallery).toHaveAttribute('accept', 'image/*,application/pdf');
    expect(gallery).not.toHaveAttribute('capture');
    // With the server scan on, the member chooses. The device reader is the default.
    expect(await screen.findByRole('button', { name: 'On-device OCR' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText(s.capture.modeDeviceHint)).toBeVisible();
  });

  it('asks the server status once for the session', async () => {
    const first = renderAt('/group/scan');
    await screen.findByRole('button', { name: 'External LLM' });
    await first.navigate('/group/add');
    await first.navigate('/group/scan');
    await screen.findByRole('button', { name: 'External LLM' });
    expect(status).toHaveBeenCalledTimes(1);
  });

  it('runs the scan with the limits of the server and shows each stage', async () => {
    let finish: (o: ScanOutcome) => void = () => undefined;
    scan.mockImplementation(
      (input) =>
        new Promise((resolve) => {
          finish = resolve;
          input.onStage('preparing');
          setTimeout(() => input.onStage('uploading'), 0);
          setTimeout(() => input.onStage('queued'), 5);
          setTimeout(() => input.onStage('running'), 10);
        }),
    );
    renderAt('/group/scan');
    const file = photo();
    await pickPhoto(file);
    expect(await screen.findByRole('heading', { name: s.progress.title })).toBeVisible();
    await waitFor(() => expect(screen.getByText(s.progress.running)).toBeVisible());
    expect(scan).toHaveBeenCalledWith(
      expect.objectContaining({ groupId: world.groupId, files: [file], limits: ENABLED }),
    );
    expect(screen.getByRole('progressbar', { name: s.progress.label })).toBeInTheDocument();
    finish({ kind: 'done', draft: gbpDraft(), warnings: [] });
    expect(await screen.findByRole('heading', { name: r.heading })).toBeVisible();
  });

  it('cancels: the poll is aborted and the capture view returns', async () => {
    let signal: AbortSignal | undefined;
    scan.mockImplementation(
      (input) =>
        new Promise((resolve) => {
          signal = input.signal;
          input.signal.addEventListener('abort', () => resolve({ kind: 'cancelled' }));
        }),
    );
    renderAt('/group/scan');
    await pickPhoto();
    await userEvent.click(await screen.findByRole('button', { name: s.progress.cancel }));
    expect(signal?.aborted).toBe(true);
    expect(await screen.findByRole('heading', { name: en.common.scanReceipt })).toBeVisible();
  });

  it('offers no choice when the server scan is off, and reads on the device', async () => {
    status.mockResolvedValue({ enabled: false });
    renderAt('/group/scan');
    expect(await screen.findByTestId('scan-file-input')).toBeInTheDocument();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.getByText(s.capture.modeDeviceHint)).toBeVisible();
    await waitFor(() =>
      expect(screen.getByTestId('scan-reader-state')).toHaveTextContent(
        /^Getting the reader ready, about \d+ MB, once\.$/,
      ),
    );
    expect(screen.getByRole('button', { name: s.capture.byHand })).toBeVisible();
  });

  it('offline with no reader on the device: says so and offers hand entry', async () => {
    const onLine = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    try {
      renderAt('/group/scan');
      expect(await screen.findByText(s.capture.readerOffline)).toBeVisible();
      expect(screen.queryByRole('button', { name: s.capture.take })).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: s.capture.byHand }));
      expect(await screen.findByText(r.introHand)).toBeVisible();
    } finally {
      onLine.mockRestore();
    }
  });
});

describe('the reader on the device', () => {
  const lines = (
    info: Partial<import('../src/features/scan/stitch/draft').DeviceReviewInfo> = {},
  ) =>
    ({
      kind: 'done',
      draft: gbpDraft(),
      warnings: [],
      info: { checkItems: [], checkLines: [], notes: [], suggestServer: false, ...info },
    }) satisfies StitchOutcome;

  it('is the default: shows download progress, then the review with the path named', async () => {
    let finish: (o: StitchOutcome) => void = () => undefined;
    device.mockImplementation(
      (input) =>
        new Promise((resolve) => {
          finish = resolve;
          input.onStage('download', 0.4);
        }),
    );
    renderAt('/group/scan');
    await pickPhoto(photo(), 'device');
    expect(
      await screen.findByText(/Getting the reader ready, about \d+ MB, once \(40%\)/),
    ).toBeVisible();
    expect(screen.getByRole('progressbar', { name: s.progress.label })).toHaveAttribute(
      'value',
      '40',
    );
    expect(scan).not.toHaveBeenCalled();
    expect(device).toHaveBeenCalledWith(expect.objectContaining({ currency: 'GBP' }));
    finish(lines());
    expect(await screen.findByRole('heading', { name: r.heading })).toBeVisible();
    expect(screen.getByTestId('scan-path')).toHaveTextContent(r.pathDevice);
    expect(screen.getByText(r.introDevice)).toBeVisible();
    expect(status).toHaveBeenCalled();
  });

  it('shows "Check these lines" and the notes of the parser, as plain text', async () => {
    device.mockResolvedValue(
      lines({
        checkItems: [1],
        checkLines: ['Cake 2.0O', '<b>x</b>'],
        notes: ['subtotal_mismatch', 'low_confidence'],
      }),
    );
    renderAt('/group/scan');
    await pickPhoto(photo(), 'device');
    const panel = await screen.findByTestId('scan-check');
    expect(within(panel).getByRole('heading', { name: r.checkTitle })).toBeVisible();
    expect(panel).toHaveTextContent('Cake 2.0O');
    expect(panel).toHaveTextContent('<b>x</b>');
    expect(panel).toHaveTextContent(s.deviceNotes.subtotal_mismatch);
    expect(panel.querySelector('b')).toBeNull();
    expect(screen.getByText(s.itemCheck)).toBeVisible();
  });

  it('offers "Try the server instead" after a weak result, and the server draft replaces it', async () => {
    device.mockResolvedValue(lines({ suggestServer: true }));
    scanEnds({ kind: 'done', draft: restaurantDraft(), warnings: [] });
    renderAt('/group/scan');
    const file = photo();
    await pickPhoto(file, 'device');
    expect(await screen.findByText(r.serverOffer)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: r.tryServer }));
    await waitFor(() =>
      expect(scan).toHaveBeenCalledWith(expect.objectContaining({ files: [file] })),
    );
    await waitFor(() => expect(screen.getByTestId('scan-path')).toHaveTextContent(r.pathServer));
    expect(screen.queryByText(r.serverOffer)).toBeNull();
  });

  it('does not offer the server when the operator has the scan off', async () => {
    status.mockResolvedValue({ enabled: false });
    device.mockResolvedValue(lines({ suggestServer: true }));
    renderAt('/group/scan');
    await pickPhoto(photo(), 'device');
    await screen.findByTestId('scan-path');
    expect(screen.queryByRole('button', { name: r.tryServer })).toBeNull();
  });

  it('a failure offers "Try the server instead" when the server scan is on', async () => {
    device.mockResolvedValue({ kind: 'failed', failure: { kind: 'reader_no_text' } });
    renderAt('/group/scan');
    await pickPhoto(photo(), 'device');
    expect(await screen.findByRole('alert')).toHaveTextContent(s.failure.reader_no_text.body);
    expect(screen.getByRole('button', { name: s.failure.tryServer })).toBeVisible();
    // Where the photo goes, said once at the choice, with no reassurance.
    expect(screen.getByTestId('scan-server-hint')).toHaveTextContent(s.failure.tryServerHint);
  });

  it('cancel aborts the run and ends the worker', async () => {
    let signal: AbortSignal | undefined;
    device.mockImplementation(
      (input) =>
        new Promise((resolve) => {
          signal = input.signal;
          input.signal.addEventListener('abort', () => resolve({ kind: 'cancelled' }));
        }),
    );
    const terminate = vi.spyOn(
      (await import('../src/features/scan/ocr/device')).deviceReader,
      'terminate',
    );
    renderAt('/group/scan');
    await pickPhoto(photo(), 'device');
    await userEvent.click(await screen.findByRole('button', { name: s.progress.cancel }));
    expect(signal?.aborted).toBe(true);
    expect(terminate).toHaveBeenCalled();
    expect(await screen.findByRole('heading', { name: en.common.scanReceipt })).toBeVisible();
  });
});

describe('messages for every refusal and failure', () => {
  const failures: [ScanFailure, RegExp | string][] = [
    [
      { kind: 'quota', retryAfterSeconds: 7200, limit: 20 },
      'This group has used its 20 scans for today. You can scan again in about 2 hours.',
    ],
    [{ kind: 'quota', retryAfterSeconds: null, limit: null }, /Try again tomorrow/],
    [{ kind: 'busy', retryAfterSeconds: 15 }, /Try again in about 15 seconds/],
    [{ kind: 'too_large' }, s.failure.too_large.body],
    [{ kind: 'photos_too_large' }, s.failure.photos_too_large.body],
    [{ kind: 'too_many_photos' }, s.failure.too_many_photos.body],
    [{ kind: 'not_image' }, s.failure.not_image.body],
    [{ kind: 'timeout' }, s.failure.timeout.body],
    [{ kind: 'runtime_unavailable' }, s.failure.runtime_unavailable.body],
    [{ kind: 'bad_output' }, s.failure.bad_output.body],
    [{ kind: 'not_receipt' }, s.failure.not_receipt.body],
    [{ kind: 'offline' }, s.failure.offline.body],
    [{ kind: 'unavailable' }, s.failure.unavailable.body],
    [{ kind: 'access' }, s.failure.access.body],
    [{ kind: 'reader_download' }, s.failure.reader_download.body],
    [{ kind: 'reader_offline' }, s.failure.reader_offline.body],
    [{ kind: 'reader_unavailable' }, s.failure.reader_unavailable.body],
    [{ kind: 'reader_no_text' }, s.failure.reader_no_text.body],
    [{ kind: 'reader_timeout' }, s.failure.reader_timeout.body],
    [{ kind: 'unknown' }, s.failure.unknown.body],
    [{ kind: 'pdf_too_large' }, s.failure.pdf_too_large.body],
    [{ kind: 'pdf_too_many_pages' }, s.failure.pdf_too_many_pages.body],
    [{ kind: 'pdf_locked' }, s.failure.pdf_locked.body],
    [{ kind: 'pdf_damaged' }, s.failure.pdf_damaged.body],
    [{ kind: 'pdf_empty' }, s.failure.pdf_empty.body],
    [{ kind: 'pdf_mixed' }, s.failure.pdf_mixed.body],
  ];

  it('covers every failure kind', () => {
    expect(new Set(failures.map(([f]) => f.kind))).toEqual(new Set(SCAN_FAILURE_KINDS));
  });

  it.each(failures)('shows %j with a way forward', async (failure, text) => {
    scanEnds(failedWith(failure));
    renderAt('/group/scan');
    await pickPhoto();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(text);
    expect(alert).toHaveAttribute('data-failure', failure.kind);
    expect(screen.getByRole('button', { name: s.failure.byHand })).toBeVisible();
    expect(screen.getByRole('button', { name: s.failure.back })).toBeVisible();
    const retry = screen.queryByRole('button', { name: s.failure.tryAgain });
    if (
      ['quota', 'offline', 'unavailable', 'reader_offline', 'reader_unavailable'].includes(
        failure.kind,
      )
    )
      expect(retry).toBeNull();
    else expect(retry).toBeVisible();
  });

  it('"Enter the items by hand" opens the review with one empty line', async () => {
    scanEnds(failedWith({ kind: 'timeout' }));
    renderAt('/group/scan');
    await pickPhoto();
    await userEvent.click(await screen.findByRole('button', { name: s.failure.byHand }));
    expect(await screen.findByRole('heading', { name: r.heading })).toBeVisible();
    expect(screen.getByText(r.introHand)).toBeVisible();
    expect(screen.getAllByLabelText(en.common.itemName)).toHaveLength(1);
    expect(screen.getAllByLabelText(en.common.itemName)[0]).toHaveValue('');
    // The scan values are absent: no photo switch, no scan warnings.
    expect(screen.queryByRole('switch', { name: r.keepPhoto })).toBeNull();
  });

  it('"Try again" goes back to the capture view', async () => {
    scanEnds(failedWith({ kind: 'busy', retryAfterSeconds: 5 }));
    renderAt('/group/scan');
    await pickPhoto();
    await userEvent.click(await screen.findByRole('button', { name: s.failure.tryAgain }));
    expect(await screen.findByRole('heading', { name: en.common.scanReceipt })).toBeVisible();
  });

  it('opens hand entry when the status of the server cannot be read', async () => {
    status.mockRejectedValue(new ApiError('network', 0, 'network'));
    renderAt('/group/scan');
    await userEvent.click(await screen.findByRole('button', { name: s.capture.byHand }));
    expect(await screen.findByText(r.introHand)).toBeVisible();
  });
});

describe('the review screen', () => {
  const lineNames = () => screen.getAllByLabelText(en.common.itemName);
  const prices = () => screen.getAllByLabelText(en.common.price);
  const totalCheck = () => document.getElementById('scan-total-check') as HTMLElement;

  it('shows the scanned lines as editable fields, with tax, total, and the check', async () => {
    await openReview();
    expect(lineNames().map((i) => (i as HTMLInputElement).value)).toEqual(['Tea', 'Cake']);
    expect(prices().map((i) => (i as HTMLInputElement).value)).toEqual(['5.00', '2.00']);
    expect(screen.getByLabelText(en.common.tax)).toHaveValue('1.40');
    expect(screen.getByLabelText(r.total)).toHaveValue('8.40');
    expect(screen.getAllByLabelText(r.itemQuantity)[0]).toHaveValue('2');
    expect(totalCheck()).toHaveTextContent(r.totalMatch('£8.40'));
    expect(screen.getByText(r.introScan)).toBeVisible();
  });

  it('offers the service charge choice once there is a service charge, and keeps it', async () => {
    const ss = en.expenses.serviceSplit;
    await openReview(gbpDraft({ service_minor: 60, total_minor: 900 }));
    const group = screen.getByRole('radiogroup', { name: ss.legend });
    expect(within(group).getByRole('radio', { name: ss.modes.proportional })).toBeChecked();
    await userEvent.click(within(group).getByRole('radio', { name: ss.modes.member }));
    // "One person" starts with the member using the app.
    const who = screen.getByLabelText(ss.member);
    expect(who).toHaveValue(world.ana);
    await userEvent.selectOptions(who, 'Ben');
    await waitFor(() =>
      expect(loadReviewDraft(world.groupId)?.serviceSplit).toEqual({
        mode: 'member',
        member_id: world.ben,
      }),
    );
    // Clearing the service charge hides the choice.
    await userEvent.clear(screen.getByLabelText(en.common.serviceCharge));
    expect(screen.queryByRole('radiogroup', { name: ss.legend })).toBeNull();
  });

  it('offers the custom categories of the group next to the default ones', async () => {
    await createCategory(
      { groupId: world.groupId, memberId: world.ana },
      { name: 'Surf lessons', icon: '🏄' },
    );
    await openReview();
    await userEvent.click(await screen.findByRole('button', { name: /^Category: .*, change$/ }));
    expect(await screen.findByRole('option', { name: 'Surf lessons' })).toBeVisible();
    expect(screen.getByRole('option', { name: 'Food' })).toBeVisible();
    await userEvent.click(screen.getByRole('option', { name: 'Surf lessons' }));
    expect(screen.getByRole('button', { name: 'Category: Surf lessons, change' })).toBeVisible();
  });

  it('picks the category from the description until one is chosen by hand (D41)', async () => {
    await openReview();
    const user = userEvent.setup();
    expect(screen.getByRole('button', { name: 'Category: Other, change' })).toBeVisible();
    await user.type(screen.getByLabelText(en.common.description), 'Deliveroo');
    expect(screen.getByRole('button', { name: 'Category: Eating out, change' })).toBeVisible();
    expect(screen.getByText(en.common.suggested)).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Category: Eating out, change' }),
    ).toHaveAccessibleDescription(en.common.suggested);
    await user.click(screen.getByRole('button', { name: 'Category: Eating out, change' }));
    await user.click(screen.getByRole('option', { name: 'Food' }));
    expect(screen.queryByRole('dialog', { name: en.common.category })).toBeNull();
    expect(screen.getByRole('button', { name: 'Category: Food, change' })).toBeVisible();
    expect(screen.queryByText(en.common.suggested)).toBeNull();
    await user.clear(screen.getByLabelText(en.common.description));
    await user.type(screen.getByLabelText(en.common.description), 'Petrol');
    expect(screen.getByRole('button', { name: 'Category: Food, change' })).toBeVisible();
    await waitFor(() => expect(loadReviewDraft(world.groupId)?.categoryTouched).toBe(true));
  });

  it('edits a line and updates the total check live', async () => {
    await openReview();
    const user = userEvent.setup();
    await user.clear(prices()[0] as HTMLElement);
    await user.type(prices()[0] as HTMLElement, '6.00');
    expect(totalCheck()).toHaveAttribute('data-check', 'mismatch');
    expect(totalCheck()).toHaveTextContent(r.mismatchLower('£1.00'));
    await user.clear(lineNames()[0] as HTMLElement);
    await user.type(lineNames()[0] as HTMLElement, 'Green tea');
    expect(lineNames()[0]).toHaveValue('Green tea');
  });

  it('adds a line, adds a discount line, and deletes a line', async () => {
    await openReview();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: r.addLine }));
    expect(lineNames()).toHaveLength(3);
    await user.type(lineNames()[2] as HTMLElement, 'Water');
    await user.type(prices()[2] as HTMLElement, '1.00');
    // The lines are 1.00 more than the printed total.
    expect(totalCheck()).toHaveTextContent(r.mismatchLower('£1.00'));

    await user.click(screen.getByRole('button', { name: r.addDiscount }));
    expect(screen.getByText(r.discountLabel(4))).toBeVisible();
    await user.type(prices()[3] as HTMLElement, '1.00');
    expect(totalCheck()).toHaveAttribute('data-check', 'match');

    await user.click(screen.getByRole('button', { name: r.deleteLine('Water') }));
    expect(lineNames()).toHaveLength(3);
    expect(screen.queryByDisplayValue('Water')).toBeNull();
    expect(totalCheck()).toHaveTextContent(r.mismatchHigher('£1.00'));
  });

  it('the "prices include tax" switch changes the sum and starts from the scan value', async () => {
    await openReview(gbpDraft({ tax_included: true, total_minor: 700 }));
    const sw = screen.getByRole('switch', { name: r.taxIncluded });
    expect(sw).toBeChecked();
    expect(totalCheck()).toHaveAttribute('data-check', 'match');
    await userEvent.click(sw);
    expect(sw).not.toBeChecked();
    expect(totalCheck()).toHaveTextContent(r.mismatchLower('£1.40'));
  });

  it('"Add an adjustment line" fixes a mismatch with one new line', async () => {
    await openReview(gbpDraft({ total_minor: 1000 }));
    expect(totalCheck()).toHaveTextContent(r.mismatchHigher('£1.60'));
    await userEvent.click(screen.getByRole('button', { name: r.fixAdjustment }));
    expect(lineNames()).toHaveLength(3);
    expect(lineNames()[2]).toHaveValue('Adjustment');
    expect(prices()[2]).toHaveValue('1.60');
    expect(totalCheck()).toHaveAttribute('data-check', 'match');
    expect(screen.queryByRole('button', { name: r.fixAdjustment })).toBeNull();
    expect(screen.getByText(r.fixAdded)).toBeVisible();
  });

  it('"Use the sum of the lines" sets the printed total to the sum', async () => {
    await openReview(gbpDraft({ total_minor: 1000 }));
    await userEvent.click(screen.getByRole('button', { name: r.fixUseSum }));
    expect(screen.getByLabelText(r.total)).toHaveValue('8.40');
    expect(lineNames()).toHaveLength(2);
    expect(totalCheck()).toHaveAttribute('data-check', 'match');
  });

  it('shows each scan warning as plain text next to its line or field', async () => {
    await openReview(gbpDraft({ total_minor: null }), [
      { code: 'item_price_invalid', index: 1 },
      { code: 'quantity_not_whole', index: 0 },
      { code: 'tax_included_unknown' },
      { code: 'total_missing' },
      { code: 'currency_differs' },
    ] as never[]);
    const lines = screen
      .getAllByRole('listitem')
      .filter((li) => li.classList.contains('scan-line'));
    expect(within(lines[1] as HTMLElement).getByText(s.warnings.item_price_invalid)).toBeVisible();
    expect(within(lines[0] as HTMLElement).getByText(s.warnings.quantity_not_whole)).toBeVisible();
    expect(screen.getByText(s.warnings.tax_included_unknown)).toBeVisible();
    expect(screen.getByText(s.warnings.total_missing)).toBeVisible();
    expect(screen.getByText(s.warnings.currency_differs)).toBeVisible();
    // Editing the price clears the line warning.
    await userEvent.type(prices()[1] as HTMLElement, '1');
    expect(screen.queryByText(s.warnings.item_price_invalid)).toBeNull();
  });

  it('renders scanned text as text only', async () => {
    const evil = '<img src=x onerror="alert(1)"><b>bold</b>';
    const { container } = render(<div />);
    container.remove();
    await openReview(
      gbpDraft({
        items: [{ name: evil, quantity: 1, unit_minor: 840, line_minor: 840 }],
        tax_minor: 0,
      }),
    );
    expect(lineNames()[0]).toHaveValue(evil);
    expect(document.querySelector('img[src="x"]')).toBeNull();
    expect(document.querySelector('b')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: r.deleteLine(evil) }));
  });

  it('names the problems beside their fields and saves nothing', async () => {
    await openReview();
    const user = userEvent.setup();
    await user.clear(prices()[0] as HTMLElement);
    await user.click(screen.getByRole('button', { name: r.save }));
    expect(screen.getByText(r.errors.priceEmpty)).toBeVisible();
    expect(screen.getByText(en.expenses.form.errors.title)).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent(r.fixErrors);
    expect(await outboxEvents()).toHaveLength(0);
  });

  it('blocks a save while the total does not match', async () => {
    await openReview(gbpDraft({ total_minor: 1000 }));
    await userEvent.type(screen.getByLabelText(en.common.description), 'Cafe');
    await userEvent.click(screen.getByRole('button', { name: r.save }));
    expect(await outboxEvents()).toHaveLength(0);
    expect(totalCheck()).toHaveAttribute('data-check', 'mismatch');
  });

  it('saves expense.created and goes to the assign screen of the new expense', async () => {
    const router = await openReview();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(en.common.description), 'Cafe');
    await user.selectOptions(screen.getByLabelText(en.common.paidBy), world.ben);
    await user.click(screen.getByRole('button', { name: /^Category: .*, change$/ }));
    await user.click(screen.getByRole('option', { name: /Food/ }));
    await user.click(screen.getByRole('button', { name: r.save }));
    await waitFor(() =>
      expect(router.state.location.pathname).toMatch(/^\/group\/expenses\/.+\/assign$/),
    );
    const events = await outboxEvents();
    expect(events.map((e) => e.type)).toEqual(['expense.created']);
    const event = events[0];
    expect(router.state.location.pathname).toBe(`/group/expenses/${event?.entity_id}/assign`);
    const payload = ExpenseCreatedPayload.parse(event?.payload);
    expect(payload).toMatchObject({
      title: 'Cafe',
      amount: 840,
      currency: 'GBP',
      payers: [expect.objectContaining({ member_id: world.ben, amount: 840 })],
    });
    expect(payload.split.method).toBe('item');
    expect(payload.category_id).toBeTruthy();
    // No attachment: the scan image is not kept unless the member asks.
    expect(await getDb().attachments.count()).toBe(0);
    expect(upload).not.toHaveBeenCalled();
    // The kept draft is gone.
    expect(window.sessionStorage.length).toBe(0);
  });

  it('keeps the photo with the expense only when the switch is on, through the attachment queue', async () => {
    prepare.mockResolvedValue(await fakePrepared('receipt'));
    const router = await openReview();
    const user = userEvent.setup();
    const keep = screen.getByRole('switch', { name: r.keepPhoto });
    expect(keep).not.toBeChecked();
    await user.click(keep);
    await user.type(screen.getByLabelText(en.common.description), 'Cafe');
    await user.click(screen.getByRole('button', { name: r.save }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/\/assign$/));
    const events = await outboxEvents();
    const expenseId = events.find((e) => e.type === 'expense.created')?.entity_id;
    await waitFor(async () => {
      const rows = await getDb().attachments.toArray();
      expect(rows).toHaveLength(1);
      expect(rows[0]?.owner_id).toBe(expenseId);
    });
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
    expect(prepare).toHaveBeenCalledTimes(1);
  });

  it('saves a receipt in a foreign currency with the rate section and a rate', async () => {
    const router = await openReview(restaurantDraft());
    const user = userEvent.setup();
    expect(screen.getByRole('button', { name: /USD/ })).toBeVisible();
    // The foreign rate section of the expense form is here.
    expect(await screen.findByText(en.currency.rate.needsManual)).toBeVisible();
    await user.type(screen.getByLabelText(en.common.description), 'Dinner');
    await user.click(screen.getByRole('button', { name: r.save }));
    expect(await outboxEvents()).toHaveLength(0);
    const own = screen.getByLabelText(en.currency.rate.ownRateLabel('GBP', 'USD'));
    await user.type(own, '1.25');
    await user.click(screen.getByRole('button', { name: r.save }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/\/assign$/));
    const payload = ExpenseCreatedPayload.parse((await outboxEvents())[0]?.payload);
    expect(payload).toMatchObject({
      currency: 'USD',
      amount: 3990,
      rate: '0.8',
      rate_source: 'manual',
      base_amount: 3192,
    });
    expect(payload.items.map((i) => i.kind)).toContain('discount');
  });

  it('changes the currency with the shared picker', async () => {
    await openReview();
    await userEvent.click(screen.getByRole('button', { name: /GBP/ }));
    await userEvent.type(screen.getByRole('combobox', { expanded: true }), 'EUR');
    await userEvent.click(await screen.findByRole('option', { name: /EUR/ }));
    expect(await screen.findByText(en.currency.rate.needsManual)).toBeVisible();
  });

  it('lets several people pay', async () => {
    const router = await openReview();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(en.common.description), 'Cafe');
    // The same "Paid by" field as the expense form: pick Ben in the empty field to add him.
    await user.selectOptions(screen.getByLabelText(en.common.addAPayer), 'Ben');
    expect(screen.getByLabelText(en.expenses.form.payers.payerN(2))).toHaveValue(world.ben);
    const ana = screen.getByLabelText(en.expenses.form.payers.amountLabel('Ben'));
    await user.type(ana, '3.40');
    const own = screen.getByLabelText(en.expenses.form.payers.amountLabel('Ana'));
    await user.clear(own);
    await user.type(own, '5.00');
    await user.click(screen.getByRole('button', { name: r.save }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/\/assign$/));
    const payload = ExpenseCreatedPayload.parse((await outboxEvents())[0]?.payload);
    expect(payload.payers.map((p) => p.amount).sort()).toEqual([340, 500]);
  });

  it('saves a receipt typed by hand', async () => {
    scanEnds(failedWith({ kind: 'offline' }));
    const router = renderAt('/group/scan');
    await userEvent.click(await screen.findByRole('button', { name: s.capture.byHand }));
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(en.common.itemName), 'Coffee');
    await user.type(screen.getByLabelText(en.common.price), '3.20');
    await user.type(screen.getByLabelText(en.common.description), 'Coffee run');
    expect(totalCheck()).toHaveAttribute('data-check', 'no_stated_total');
    await user.click(screen.getByRole('button', { name: r.save }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/\/assign$/));
    expect(ExpenseCreatedPayload.parse((await outboxEvents())[0]?.payload)).toMatchObject({
      amount: 320,
    });
  });

  it('keeps the draft in the tab session and restores it after a reload', async () => {
    const first = await openReview();
    await userEvent.type(screen.getByLabelText(en.common.description), 'Cafe');
    expect(window.sessionStorage.length).toBe(1);
    first.dispose();
    document.body.innerHTML = '';
    renderAt('/group/scan');
    expect(await screen.findByRole('heading', { name: r.heading })).toBeVisible();
    expect(screen.getByText(r.restored)).toBeVisible();
    expect(screen.getByLabelText(en.common.description)).toHaveValue('Cafe');
    expect(lineNames().map((i) => (i as HTMLInputElement).value)).toEqual(['Tea', 'Cake']);
    // "Start over" throws the draft away.
    await userEvent.click(screen.getByRole('button', { name: r.startOver }));
    expect(await screen.findByRole('heading', { name: en.common.scanReceipt })).toBeVisible();
    expect(window.sessionStorage.length).toBe(0);
  });
});
