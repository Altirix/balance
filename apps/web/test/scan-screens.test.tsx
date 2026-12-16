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
import { loadScanForm } from '../src/features/scan/draft-store';
import { en } from '../src/i18n/en';
import { outboxEvents, seedWithDan } from './expenses-support';
import { resetAll, expectHeading } from './helpers';
import { gbpDraft, restaurantDraft } from './scan-support';
import {
  closeItem,
  expectScanned,
  footerText,
  itemRowNames,
  itemSheet,
  itemsCard,
  openItem,
  sc,
  useItems,
} from './scanned-support';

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
  await expectScanned();
  return router;
}

describe('Back between add expense and scan (no loop)', () => {
  it('goes up: list, add, scan, Back, Back lands on the list, and keeps what was typed', async () => {
    const router = renderAt('/expenses');
    await userEvent.click(await screen.findByRole('link', { name: /^Add (the first )?expense$/ }));
    expect(router.state.location.pathname).toBe('/group/add');
    await userEvent.type(await screen.findByLabelText(en.common.description), 'Taxi');
    await userEvent.click(await screen.findByRole('link', { name: en.common.scanReceipt }));
    await expectHeading({ level: 1, name: en.common.scanReceipt });

    // Back on Scan pops to the same Add entry: the form still holds the description.
    await userEvent.click(screen.getByRole('link', { name: s.capture.back }));
    expect(router.state.location.pathname).toBe('/group/add');
    expect(router.state.historyAction).toBe('POP');
    expect(await screen.findByLabelText(en.common.description)).toHaveValue('Taxi');

    // Back on Add goes up to the list it was opened from, not to Scan again.
    await userEvent.click(screen.getByRole('link', { name: en.common.back }));
    expect(router.state.location.pathname).toBe('/expenses');
    expect(router.state.historyAction).toBe('POP');
    await expectHeading({ level: 1, name: en.common.expenses });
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
    await expectHeading({ level: 1, name: en.common.scanReceipt });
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
    await expectHeading({ name: s.progress.title });
    await waitFor(() => expect(screen.getByText(s.progress.running)).toBeVisible());
    expect(scan).toHaveBeenCalledWith(
      expect.objectContaining({ groupId: world.groupId, files: [file], limits: ENABLED }),
    );
    expect(screen.getByRole('progressbar', { name: s.progress.label })).toBeInTheDocument();
    finish({ kind: 'done', draft: gbpDraft(), warnings: [] });
    await expectScanned();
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
    await expectHeading({ name: en.common.scanReceipt });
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
      await expectScanned();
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
    await expectScanned();
    expect(screen.getByRole('region', { name: `${sc.receipt} · ${sc.readDevice}` })).toBeVisible();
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
  });

  it('offers the external LLM when the reader needs help, and the tap opens the compare', async () => {
    device.mockResolvedValue(lines({ suggestServer: true }));
    scanEnds({ kind: 'done', draft: gbpDraft(), warnings: [] });
    renderAt('/group/scan');
    const file = photo();
    await pickPhoto(file, 'device');
    const offer = await screen.findByTestId('scan-server-offer');
    // Where the photos go, and that the text read here goes with them.
    expect(within(offer).getByTestId('scan-try-server-hint')).toHaveTextContent(
      /the text this phone read/,
    );
    await userEvent.click(within(offer).getByRole('button', { name: r.tryServer }));
    await waitFor(() =>
      expect(scan).toHaveBeenCalledWith(expect.objectContaining({ files: [file] })),
    );
    // The tap was the consent: the two readings open side by side with no second ask.
    expect(await screen.findByTestId('compare-view')).toBeVisible();
    expect(screen.queryByTestId('compare-consent')).toBeNull();
  });

  it('does not offer the server when the operator has the scan off', async () => {
    status.mockResolvedValue({ enabled: false });
    device.mockResolvedValue(lines({ suggestServer: true }));
    renderAt('/group/scan');
    await pickPhoto(photo(), 'device');
    await expectScanned();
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
    await expectHeading({ name: en.common.scanReceipt });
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

  it('"Enter the items by hand" opens Scanned receipt on one empty item', async () => {
    scanEnds(failedWith({ kind: 'timeout' }));
    renderAt('/group/scan');
    await pickPhoto();
    await userEvent.click(await screen.findByRole('button', { name: s.failure.byHand }));
    await expectScanned();
    expect(itemSheet().getByRole('textbox', { name: en.sheets.item.name })).toHaveValue('');
    // The scan values are absent: no photo switch, no scan warnings.
    expect(screen.queryByRole('switch', { name: r.keepPhoto })).toBeNull();
  });

  it('"Try again" goes back to the capture view', async () => {
    scanEnds(failedWith({ kind: 'busy', retryAfterSeconds: 5 }));
    renderAt('/group/scan');
    await pickPhoto();
    await userEvent.click(await screen.findByRole('button', { name: s.failure.tryAgain }));
    await expectHeading({ name: en.common.scanReceipt });
  });

  it('opens hand entry when the status of the server cannot be read', async () => {
    status.mockRejectedValue(new ApiError('network', 0, 'network'));
    renderAt('/group/scan');
    await userEvent.click(await screen.findByRole('button', { name: s.capture.byHand }));
    await expectScanned();
  });
});

describe('the Scanned receipt screen', () => {
  const totalCard = () => document.querySelector<HTMLElement>('.total-check');
  const tc = sc.totalCheck;

  it('shows the items, the charges, and the sums against the printed total', async () => {
    await openReview();
    expect(itemRowNames()).toEqual(['Tea ×2 5.00', 'Cake 2.00']);
    // The Items card shows the whole with charges, like the footer (board ScanItemsList).
    expect(within(itemsCard()).getByText('£ 8.40')).toBeVisible();
    expect(screen.getByRole('region', { name: sc.charges })).toHaveTextContent('1.40');
    expect(footerText()).toBe(`${sc.footer} £ 8.40 · ${sc.footerTotal} £ 8.40`);
    expect(screen.getByRole('region', { name: `${sc.receipt} · ${sc.readServer}` })).toBeVisible();
    expect(totalCard()).toBeNull();
  });

  it('keeps the service charge of the receipt in the Charges card', async () => {
    await openReview(gbpDraft({ service_minor: 60, total_minor: 900 }));
    const charges = screen.getByRole('region', { name: sc.charges });
    expect(charges).toHaveTextContent(en.sheets.items.unnamedFee);
    expect(charges).toHaveTextContent('0.60');
    await waitFor(() =>
      expect(loadScanForm(world.groupId)?.draft.split.items.fees?.map((f) => f.amount)).toEqual([
        '0.60',
      ]),
    );
  });

  it('changes an item in its sheet, and the total check follows', async () => {
    await openReview();
    const user = userEvent.setup();
    const sheet = await openItem('Tea', user);
    const total = sheet.getByRole('textbox', { name: en.sheets.item.total });
    await user.clear(total);
    await user.type(total, '6.00');
    await user.clear(sheet.getByRole('textbox', { name: en.sheets.item.name }));
    await user.type(sheet.getByRole('textbox', { name: en.sheets.item.name }), 'Green tea');
    await closeItem(user);
    expect(itemRowNames()[0]).toBe('Green tea ×2 6.00');
    expect(totalCard()).toHaveTextContent(tc.more('£ 1.00'));
  });

  it('adds an item, and deletes one', async () => {
    await openReview();
    const user = userEvent.setup();
    await user.click(within(itemsCard()).getByRole('button', { name: en.sheets.items.add }));
    await user.type(itemSheet().getByRole('textbox', { name: en.sheets.item.name }), 'Water');
    await user.type(itemSheet().getByRole('textbox', { name: en.sheets.item.total }), '1.00');
    await closeItem(user);
    expect(itemRowNames()).toEqual(['Tea ×2 5.00', 'Cake 2.00', 'Water 1.00']);
    expect(totalCard()).toHaveTextContent(tc.more('£ 1.00'));
    await openItem('Water', user);
    await user.click(itemSheet().getByRole('button', { name: en.sheets.item.delete }));
    expect(itemRowNames()).toEqual(['Tea ×2 5.00', 'Cake 2.00']);
    expect(totalCard()).toBeNull();
  });

  it('drops a new item closed with nothing typed', async () => {
    await openReview();
    const user = userEvent.setup();
    await user.click(within(itemsCard()).getByRole('button', { name: en.sheets.items.add }));
    await closeItem(user);
    expect(itemRowNames()).toHaveLength(2);
  });

  it('"Add an adjustment line" fixes a mismatch with one new line', async () => {
    await openReview(gbpDraft({ total_minor: 1000 }));
    expect(totalCard()).toHaveTextContent(tc.less('£ 1.60'));
    await userEvent.click(screen.getByRole('button', { name: /^Add an adjustment line/ }));
    expect(itemRowNames()).toEqual(['Tea ×2 5.00', 'Cake 2.00', `${r.adjustmentName} 1.60`]);
    expect(totalCard()).toBeNull();
  });

  it('"Add an item of" adds an unnamed line for the gap and opens it to name', async () => {
    await openReview(gbpDraft({ total_minor: 1000 }));
    await userEvent.click(screen.getByRole('button', { name: /^Add an item of £\s1\.60$/ }));
    expect(itemRowNames()).toHaveLength(3);
    expect(itemRowNames()[2]).toMatch(/1\.60$/);
    expect(screen.getByRole('dialog', { name: 'Item' })).toBeVisible();
    expect(totalCard()).toBeNull();
  });

  it('"Use the sum of the lines" sets the printed total to the sum', async () => {
    await openReview(gbpDraft({ total_minor: 1000 }));
    await userEvent.click(screen.getByRole('button', { name: tc.useSum }));
    expect(itemRowNames()).toHaveLength(2);
    expect(totalCard()).toBeNull();
    expect(footerText()).toBe(`${sc.footer} £ 8.40`);
  });

  it('shows the scan warnings of the receipt as plain text', async () => {
    await openReview(gbpDraft({ total_minor: null }), [
      { code: 'tax_included_unknown' },
      { code: 'total_missing' },
      { code: 'currency_differs' },
    ] as never[]);
    expect(screen.getByText(s.warnings.tax_included_unknown)).toBeVisible();
    expect(screen.getByText(s.warnings.total_missing)).toBeVisible();
    expect(screen.getByText(s.warnings.currency_differs)).toBeVisible();
  });

  it('renders scanned text as text only', async () => {
    const evil = '<img src=x onerror="alert(1)"><b>bold</b>';
    await openReview(
      gbpDraft({
        items: [{ name: evil, quantity: 1, unit_minor: 840, line_minor: 840 }],
        tax_minor: 0,
      }),
    );
    expect(itemRowNames()[0]).toBe(`${evil} 8.40`);
    expect(document.querySelector('img[src="x"]')).toBeNull();
    expect(document.querySelector('b')).toBeNull();
  });

  it('"Use these items" opens Add expense on Items, and its save makes the expense', async () => {
    const router = await openReview();
    const user = userEvent.setup();
    await useItems(user);
    expect(screen.getByLabelText(en.common.amount)).toHaveValue('8.40');
    expect(screen.getByRole('tab', { name: en.sheets.items.tab })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await user.type(screen.getByLabelText(en.common.description), 'Cafe');
    // Who had what is chosen in Assign items: everything to Ana.
    await user.click(screen.getByRole('button', { name: new RegExp(en.sheets.items.open) }));
    for (const name of [/^Tea, /, /^Cake, /]) {
      await user.click(await screen.findByRole('button', { name }));
    }
    await user.click(screen.getByRole('button', { name: en.sheets.items.done }));
    await user.click(screen.getByRole('button', { name: en.expenses.form.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
    const payload = ExpenseCreatedPayload.parse((await outboxEvents())[0]?.payload);
    expect(payload).toMatchObject({ title: 'Cafe', amount: 840, currency: 'GBP' });
    expect(payload.split.method).toBe('item');
    await waitFor(() => expect(router.state.location.pathname).toBe('/expenses'));
    // No attachment: the photo is not kept unless the member asks.
    expect(await getDb().attachments.count()).toBe(0);
    expect(upload).not.toHaveBeenCalled();
    // The scan is over: what it kept for a reload is gone.
    expect(loadScanForm(world.groupId)).toBeNull();
  });

  it('saves an open receipt when nobody has the items yet, to assign later', async () => {
    const router = await openReview();
    const user = userEvent.setup();
    await useItems(user);
    await user.type(screen.getByLabelText(en.common.description), 'Cafe');
    await user.click(screen.getByRole('button', { name: en.expenses.form.save }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/expenses'));
    const payload = ExpenseCreatedPayload.parse((await outboxEvents())[0]?.payload);
    expect(payload.split.method).toBe('item');
    if (payload.split.method !== 'item') return;
    expect(payload.split.inputs.items.every((i) => i.assignees.length === 0)).toBe(true);
    // The list says what is left to do.
    expect(await screen.findByText(new RegExp(en.expenses.list.rowToAssign(2)))).toBeVisible();
  });

  it('hands a receipt in a foreign currency to the form with its currency', async () => {
    await openReview(restaurantDraft());
    await useItems();
    expect(screen.getByRole('button', { name: /USD/ })).toBeVisible();
    expect(await screen.findByText(en.currency.rate.needsManual)).toBeVisible();
    expect(screen.getByLabelText(en.common.amount)).toHaveValue('39.90');
  });

  it('opens the one empty item of a receipt typed by hand', async () => {
    scanEnds(failedWith({ kind: 'offline' }));
    renderAt('/group/scan');
    await userEvent.click(await screen.findByRole('button', { name: s.capture.byHand }));
    await expectScanned();
    const user = userEvent.setup();
    await user.type(itemSheet().getByRole('textbox', { name: en.sheets.item.name }), 'Coffee');
    await user.type(itemSheet().getByRole('textbox', { name: en.sheets.item.total }), '3.20');
    await closeItem(user);
    expect(itemRowNames()).toEqual(['Coffee 3.20']);
    // Typed by hand: no photo, compare or keep, so no Receipt card.
    expect(screen.queryByRole('region', { name: new RegExp(`^${sc.receipt}`) })).toBeNull();
    await useItems(user);
    // No amount typed yet: the items make it.
    expect(screen.getByRole('button', { name: new RegExp(en.sheets.items.open) })).toBeVisible();
  });

  it('keeps the screen in the tab session and brings it back after a reload', async () => {
    const first = await openReview();
    const user = userEvent.setup();
    await openItem('Cake', user);
    await user.type(itemSheet().getByRole('textbox', { name: en.sheets.item.name }), ' slice');
    await closeItem(user);
    first.dispose();
    document.body.innerHTML = '';
    renderAt('/group/scan');
    await expectScanned();
    expect(itemRowNames()).toEqual(['Tea ×2 5.00', 'Cake slice 2.00']);
  });

  it('keeps the form after a reload once the items are used', async () => {
    scanEnds({ kind: 'done', draft: gbpDraft(), warnings: [] });
    const first = renderAt('/group/add');
    await userEvent.click(await screen.findByRole('link', { name: en.common.scanReceipt }));
    await pickPhoto();
    await expectScanned();
    await useItems();
    await userEvent.type(screen.getByLabelText(en.common.description), 'Cafe');
    first.dispose();
    document.body.innerHTML = '';
    // The form is the scan's last step: a reload of the page opens it again, as it was.
    renderAt('/group/scan');
    await expectHeading({ level: 1, name: en.expenses.form.titleAdd });
    expect(screen.getByLabelText(en.common.description)).toHaveValue('Cafe');
    expect(screen.getByLabelText(en.common.amount)).toHaveValue('8.40');
    // Back goes to the Scanned receipt, with the items.
    await userEvent.click(screen.getByRole('button', { name: en.common.back }));
    await expectScanned();
    expect(itemRowNames()).toHaveLength(2);
  });

  it('"Clear all" asks first, then starts again from the camera', async () => {
    await openReview();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: sc.clearAll }));
    const sheet = screen.getByRole('alertdialog', { name: sc.clearTitle });
    await user.click(within(sheet).getByRole('button', { name: sc.clearClose }));
    expect(itemRowNames()).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: sc.clearAll }));
    await user.click(screen.getByRole('button', { name: sc.clearYes }));
    await expectHeading({ name: en.common.scanReceipt });
    expect(loadScanForm(world.groupId)).toBeNull();
  });
});
