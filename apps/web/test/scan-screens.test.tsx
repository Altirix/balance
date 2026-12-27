import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ExpenseCreatedPayload, SCAN_BUSY_CODE, SCAN_QUOTA_CODE } from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { ApiError } from '../src/api/client';
import { getDb } from '../src/db/store';
import { cancelUploadRetry } from '../src/features/attachments/queue';
import { SCAN_POLL_INTERVAL_MS } from '../src/features/scan/constants';
import { SCAN_FAILURE_KINDS, type ScanFailure } from '../src/features/scan/failure';
import { resetScanStatus } from '../src/features/scan/status';
import { loadScanForm } from '../src/features/scan/draft-store';
import { en } from '../src/i18n/en';
import { FailureView } from '../src/screens/scan/FailureView';
import { outboxEvents } from './expenses-support';
import { resetAll, expectHeading } from './helpers';
import {
  browserCaches,
  deviceOcr,
  installBrowserPictures,
  ONE_PHOTO,
  receiptPage,
  scanServer,
  serveReaderFiles,
  serverAnswers,
  TEA_ROOM,
  useScanClock,
} from './scan-edges';
import { choosePhotos, photo, readOnServerOnly } from './scan-screen-support';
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
  totalCheckSentence,
  useItems,
} from './scanned-support';
import { renderAt } from './render-at';
import { type WithDan, world } from './world';

/*
 * The scan screen from the entry on Add expense to a saved expense. Only the edges are fakes:
 * the scan server, the OCR engine of the device, the image pipeline, the canvas, and the upload
 * of a kept photo. The runs, the reader's layout, the review and the form are the real app.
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

let flat: WithDan;

beforeEach(async () => {
  flat = await world().member('Dan', { joined: '2025-10-15' }).save();
  resetScanStatus();
  window.localStorage.clear();
  window.sessionStorage.clear();
  scanServer.reset(ONE_PHOTO);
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
  cancelUploadRetry(flat.groupId);
  await resetAll();
});

/** Picks a photo for the server (the radio shows when the server scans). */
async function pickForServer(file = photo()) {
  await readOnServerOnly();
  await choosePhotos(file);
}

/** The Scanned receipt of a server reading of this draft. */
async function openReview(draft = gbpDraft(), warnings: never[] = []) {
  scanServer.reads(draft, warnings);
  const router = renderAt('/group/scan');
  await pickForServer();
  await serverAnswers();
  await expectScanned();
  return router;
}

/** Lets the app's wait before its next read of the job pass. */
const nextPoll = () => act(() => vi.advanceTimersByTimeAsync(SCAN_POLL_INTERVAL_MS));

describe('Back between add expense and scan (no loop)', () => {
  it('goes up: list, add, scan, Back, Back lands on the list, and keeps what was typed', async () => {
    const router = renderAt('/expenses');
    await userEvent.click(await screen.findByRole('link', { name: /^Add (the first )?expense$/ }));
    expect(router.state.location.pathname).toBe('/group/add');
    await userEvent.type(await screen.findByLabelText(en.common.description), 'Taxi');
    await userEvent.click(await screen.findByRole('link', { name: en.common.scanReceipt }));
    await expectHeading({ level: 1, name: en.scan.capture.title });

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
    await expectHeading({ level: 1, name: en.scan.capture.title });
  });

  it('shows the button, with no error, when the server scan is off', async () => {
    scanServer.reset({ enabled: false });
    renderAt('/group/add');
    expect(await screen.findByRole('link', { name: en.common.scanReceipt })).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the button while offline, and asks the server nothing', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    renderAt('/group/add');
    expect(await screen.findByRole('link', { name: en.common.scanReceipt })).toBeVisible();
    expect(scanServer.statusReads).toBe(0);
  });

  it('is not on the edit screen', async () => {
    const { pendingExpense } = await import('./attachments-support');
    const id = await pendingExpense(flat);
    renderAt(`/expenses/${id}/edit`);
    await screen.findByLabelText(en.common.amount);
    expect(screen.queryByRole('link', { name: en.common.scanReceipt })).toBeNull();
  });
});

describe('capture and progress', () => {
  it('has a camera input and a gallery input for images', async () => {
    renderAt('/group/scan');
    // Both inputs are hidden behind their buttons and share one name, so their test IDs find them.
    const camera = await screen.findByTestId('scan-camera-input');
    expect(camera).toHaveAttribute('accept', 'image/*');
    expect(camera).toHaveAttribute('capture', 'environment');
    const gallery = screen.getByTestId('scan-file-input');
    // The gallery also takes a receipt PDF (13.6).
    expect(gallery).toHaveAttribute('accept', 'image/*,application/pdf');
    expect(gallery).not.toHaveAttribute('capture');
    // With the server scan on, the member chooses. The device reader is the default.
    expect(await screen.findByRole('button', { name: en.common.onDeviceOcr })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText(s.capture.modeDeviceHint)).toBeVisible();
  });

  it('asks the server status once for the session', async () => {
    const first = renderAt('/group/scan');
    await screen.findByRole('button', { name: en.common.externalLlm });
    await first.navigate('/group/add');
    await first.navigate('/group/scan');
    await screen.findByRole('button', { name: en.common.externalLlm });
    expect(scanServer.statusReads).toBe(1);
  });

  it('sends the photo to the server, shows each stage, then the reading', async () => {
    scanServer.holds();
    renderAt('/group/scan');
    await pickForServer();
    await expectHeading({ name: s.progress.title });
    expect(screen.getByRole('progressbar', { name: s.progress.label })).toBeInTheDocument();

    await nextPoll();

    expect(await screen.findByText(s.progress.running)).toBeVisible();
    expect(scanServer.received).toEqual([{ photos: ['receipt.jpg'], ocr: null }]);
    scanServer.release(gbpDraft());
    await serverAnswers();
    await expectScanned();
    expect(itemRowNames()).toEqual(['Tea ×2 5.00', 'Cake 2.00']);
  });

  it('cancels: back to the capture view, and the reading that comes later is not shown', async () => {
    scanServer.holds();
    renderAt('/group/scan');
    await pickForServer();

    await userEvent.click(await screen.findByRole('button', { name: s.progress.cancel }));

    await expectHeading({ name: en.scan.capture.title });
    scanServer.release(gbpDraft());
    await nextPoll();
    await nextPoll();
    expect(screen.queryByRole('heading', { level: 1, name: sc.title })).toBeNull();
  });

  it('offers no choice when the server scan is off, and gets the reader ready', async () => {
    scanServer.reset({ enabled: false });
    browserCaches.clear();
    renderAt('/group/scan');
    expect(await screen.findByText(s.capture.modeDeviceHint)).toBeVisible();
    expect(screen.queryByRole('button', { name: en.common.externalLlm })).toBeNull();
    expect(
      await screen.findByText(/^Getting the reader ready, about \d+ MB, once\.$/),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: s.capture.byHand })).toBeVisible();
  });

  it('gets the missing reader while the scan screen is open, with how much has come', async () => {
    browserCaches.clear();
    const files = serveReaderFiles(0.4);
    renderAt('/group/scan');

    expect(await screen.findByText('Reader 1 of 3 MB')).toBeVisible();
    expect(screen.getByRole('progressbar', { name: 'Reader 1 of 3 MB' })).toHaveAttribute(
      'value',
      '40',
    );
    files.finish();
    expect(await screen.findByText(s.capture.readerReady)).toBeVisible();
  });

  it('waits for the first photo to get the reader when the browser saves data', async () => {
    browserCaches.clear();
    const files = serveReaderFiles(0.4);
    // Data Saver on (Chromium's Network Information API; jsdom has none).
    Object.defineProperty(navigator, 'connection', {
      value: { saveData: true },
      configurable: true,
    });
    onTestFinished(() => {
      Reflect.deleteProperty(navigator, 'connection');
    });
    renderAt('/group/scan');

    expect(
      await screen.findByText(/^Getting the reader ready, about \d+ MB, once\.$/),
    ).toBeVisible();
    expect(screen.queryByRole('progressbar')).toBeNull();
    const readerAsked = vi
      .mocked(fetch)
      .mock.calls.filter(([url]) => String(url).includes('/ocr/'));
    expect(readerAsked).toEqual([]);
    files.finish();
  });

  it('offline with no reader on the device: says so and offers hand entry', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    browserCaches.clear();
    renderAt('/group/scan');
    expect(await screen.findByText(s.capture.readerOffline)).toBeVisible();
    expect(screen.queryByRole('button', { name: s.capture.take })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: s.capture.byHand }));
    await expectScanned();
  });
});

describe('the reader on the device', () => {
  it('is the default: gets the reader once with progress, then shows the reading', async () => {
    browserCaches.clear();
    const files = serveReaderFiles(0.4);
    deviceOcr.reads(TEA_ROOM);
    renderAt('/group/scan');

    await choosePhotos(photo());

    expect(
      await screen.findByText(/Getting the reader ready, about \d+ MB, once \(40%\)/),
    ).toBeVisible();
    expect(screen.getByRole('progressbar', { name: s.progress.label })).toHaveAttribute(
      'value',
      '40',
    );
    files.finish();
    await expectScanned();
    expect(itemRowNames()).toEqual(['Tea ×2 5.00', 'Cake 2.00']);
    expect(screen.getByRole('region', { name: `${sc.receipt} · ${sc.readDevice}` })).toBeVisible();
    expect(scanServer.received).toEqual([]);
  });

  it('shows "Check these lines" and the notes of the reader, as plain text', async () => {
    deviceOcr.reads(
      receiptPage('Tea', '2 @ 2.50 5.00', 'Cake 2.0O', '<b>x</b> 1.00', 'Total 8.40'),
    );
    renderAt('/group/scan');

    await choosePhotos(photo());

    const panel = await screen.findByRole('region', { name: r.checkTitle });
    expect(panel).toHaveTextContent('Cake 2.0O');
    expect(panel).toHaveTextContent(s.deviceNotes.low_confidence);
    expect(itemRowNames()).toContain('<b>x</b> 1.00');
    expect(document.querySelector('b')).toBeNull();
  });

  it('offers the external LLM when the lines do not add up, and the tap opens the compare', async () => {
    scanServer.reset({ ...ONE_PHOTO, reads_ocr: true });
    deviceOcr.reads(receiptPage('Tea 5.00', 'Cake 2.00', 'Total 9.00'));
    scanServer.reads(gbpDraft());
    renderAt('/group/scan');
    await choosePhotos(photo());
    // Where the photos go, and that the text read here goes with them.
    expect(await screen.findByText(/the text this phone read/)).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: r.tryServer }));
    await serverAnswers();

    // The tap was the consent: the two readings open side by side with no second ask.
    expect(await screen.findByRole('region', { name: s.compare.view.title })).toBeVisible();
    expect(screen.queryByRole('button', { name: s.compare.consent.send })).toBeNull();
    expect(scanServer.received).toEqual([
      { photos: ['receipt.jpg'], ocr: ['Tea 5.00', 'Cake 2.00', 'Total 9.00'] },
    ]);
  });

  it('does not offer the server when the operator has the scan off', async () => {
    scanServer.reset({ enabled: false });
    deviceOcr.reads(receiptPage('Tea 5.00', 'Cake 2.00', 'Total 9.00'));
    renderAt('/group/scan');
    await choosePhotos(photo());
    await expectScanned();
    expect(screen.queryByRole('button', { name: r.tryServer })).toBeNull();
  });

  it('a photo with no text offers "Try the server instead" when the server scan is on', async () => {
    deviceOcr.reads(receiptPage());
    renderAt('/group/scan');
    await choosePhotos(photo());
    expect(await screen.findByRole('alert')).toHaveTextContent(s.failure.reader_no_text.body);
    expect(screen.getByRole('button', { name: s.failure.tryServer })).toBeVisible();
    // Where the photo goes, said once at the choice, with no reassurance.
    expect(screen.getByText(s.failure.tryServerHint)).toBeVisible();
  });

  it('cancel stops the reading, ends the worker, and goes back to the capture view', async () => {
    deviceOcr.holds();
    renderAt('/group/scan');
    await choosePhotos(photo());

    await userEvent.click(await screen.findByRole('button', { name: s.progress.cancel }));

    await expectHeading({ name: en.scan.capture.title });
    await waitFor(() => expect(deviceOcr.terminated).toBeGreaterThan(0));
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

  // Each message, straight from the failure view: the causes are tested where they arise.
  it.each(failures)('shows %j with a way forward', (failure, text) => {
    render(
      <FailureView failure={failure} onTryAgain={vi.fn()} onByHand={vi.fn()} onBack={vi.fn()} />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(text);
    expect(screen.getByRole('button', { name: s.failure.byHand })).toBeVisible();
    expect(screen.getByRole('button', { name: s.failure.back })).toBeVisible();
  });

  // Trying again cannot help when the quota is used up or no reader can be reached.
  const final = new Set([
    'quota',
    'offline',
    'unavailable',
    'reader_offline',
    'reader_unavailable',
  ]);

  it.each(failures.filter(([f]) => !final.has(f.kind)))('offers Try again for %j', (failure) => {
    render(
      <FailureView failure={failure} onTryAgain={vi.fn()} onByHand={vi.fn()} onBack={vi.fn()} />,
    );
    expect(screen.getByRole('button', { name: s.failure.tryAgain })).toBeVisible();
  });

  it.each(failures.filter(([f]) => final.has(f.kind)))('offers no Try again for %j', (failure) => {
    render(
      <FailureView failure={failure} onTryAgain={vi.fn()} onByHand={vi.fn()} onBack={vi.fn()} />,
    );
    expect(screen.queryByRole('button', { name: s.failure.tryAgain })).toBeNull();
  });

  it('says how long to wait when the server refuses for its daily quota', async () => {
    scanServer.refuses(new ApiError('http', 429, SCAN_QUOTA_CODE, 7200));
    renderAt('/group/scan');
    await pickForServer();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This group has used its 20 scans for today. You can scan again in about 2 hours.',
    );
  });

  it('says when the server gave up on the receipt', async () => {
    scanServer.fails('timeout');
    renderAt('/group/scan');
    await pickForServer();
    await serverAnswers();
    expect(await screen.findByRole('alert')).toHaveTextContent(s.failure.timeout.body);
  });

  it('"Enter the items by hand" opens Scanned receipt on one empty item', async () => {
    scanServer.fails('timeout');
    renderAt('/group/scan');
    await pickForServer();
    await serverAnswers();
    await userEvent.click(await screen.findByRole('button', { name: s.failure.byHand }));
    await expectScanned();
    expect(itemSheet().getByRole('textbox', { name: en.sheets.item.name })).toHaveValue('');
    // The scan values are absent: no photo switch, no scan warnings.
    expect(screen.queryByRole('switch', { name: r.keepPhoto })).toBeNull();
  });

  it('"Try again" goes back to the capture view', async () => {
    scanServer.refuses(new ApiError('http', 503, SCAN_BUSY_CODE, 5));
    renderAt('/group/scan');
    await pickForServer();
    await userEvent.click(await screen.findByRole('button', { name: s.failure.tryAgain }));
    await expectHeading({ name: en.scan.capture.title });
  });

  it('opens hand entry when the status of the server cannot be read', async () => {
    scanServer.reset(new ApiError('network', 0, 'network'));
    renderAt('/group/scan');
    await userEvent.click(await screen.findByRole('button', { name: s.capture.byHand }));
    await expectScanned();
  });
});

describe('the Scanned receipt screen', () => {
  const tc = sc.totalCheck;

  it('shows the items, the charges, and the sums against the printed total', async () => {
    await openReview();
    expect(itemRowNames()).toEqual(['Tea ×2 5.00', 'Cake 2.00']);
    // The Items card shows the whole with charges, like the footer (board ScanItemsList).
    expect(within(itemsCard()).getByText('£ 8.40')).toBeVisible();
    expect(screen.getByRole('region', { name: sc.charges })).toHaveTextContent('1.40');
    expect(footerText()).toBe(`${sc.footer} £ 8.40 · ${sc.footerTotal} £ 8.40`);
    expect(screen.getByRole('region', { name: `${sc.receipt} · ${sc.readServer}` })).toBeVisible();
    expect(totalCheckSentence()).toBeNull();
  });

  it('keeps the service charge of the receipt in the Charges card', async () => {
    await openReview(gbpDraft({ service_minor: 60, total_minor: 900 }));
    const charges = screen.getByRole('region', { name: sc.charges });
    expect(charges).toHaveTextContent(en.sheets.items.unnamedFee);
    expect(charges).toHaveTextContent('0.60');
    await waitFor(() =>
      expect(loadScanForm(flat.groupId)?.draft.split.items.fees?.map((f) => f.amount)).toEqual([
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
    expect(itemRowNames()[0]).toBe('Green tea ×2 Tea 6.00');
    expect(totalCheckSentence()).toBe(tc.more('£ 1.00'));
  });

  it('adds an item once it is saved, and deletes one', async () => {
    await openReview();
    const user = userEvent.setup();
    await user.click(within(itemsCard()).getByRole('button', { name: en.sheets.items.add }));
    await user.type(itemSheet().getByRole('textbox', { name: en.sheets.item.name }), 'Water');
    await user.type(itemSheet().getByRole('textbox', { name: en.sheets.item.total }), '1.00');
    // Not in the list while it is being typed.
    expect(itemRowNames()).toEqual(['Tea ×2 5.00', 'Cake 2.00']);
    await user.click(itemSheet().getByRole('button', { name: en.sheets.item.save }));
    expect(screen.queryByRole('dialog', { name: en.sheets.item.title })).toBeNull();
    expect(itemRowNames()).toEqual(['Tea ×2 5.00', 'Cake 2.00', 'Water 1.00']);
    expect(totalCheckSentence()).toBe(tc.more('£ 1.00'));
    await openItem('Water', user);
    await user.click(itemSheet().getByRole('button', { name: en.sheets.item.delete }));
    expect(itemRowNames()).toEqual(['Tea ×2 5.00', 'Cake 2.00']);
    expect(totalCheckSentence()).toBeNull();
  });

  it('opens the next item after a delete on a wide window', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    await openReview();
    const user = userEvent.setup();
    // Beside the list the item is a column, not a modal.
    const column = () => within(screen.getByRole('region', { name: en.sheets.item.title }));
    await user.click(
      within(itemsCard()).getByRole('button', { name: en.sheets.items.editName('Tea') }),
    );
    await user.click(column().getByRole('button', { name: en.sheets.item.delete }));
    expect(itemRowNames()).toEqual(['Cake 2.00']);
    expect(column().getByRole('textbox', { name: en.sheets.item.name })).toHaveValue('Cake');
  });

  it('saves a new item from the column beside the list on a wide window', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    await openReview();
    const user = userEvent.setup();
    await user.click(within(itemsCard()).getByRole('button', { name: en.sheets.items.add }));
    const column = within(screen.getByRole('region', { name: en.sheets.item.title }));
    await user.type(column.getByRole('textbox', { name: en.sheets.item.name }), 'Water');
    await user.type(column.getByRole('textbox', { name: en.sheets.item.total }), '1.00');
    expect(itemRowNames()).toEqual(['Tea ×2 5.00', 'Cake 2.00']);
    await user.click(column.getByRole('button', { name: en.sheets.item.save }));
    expect(itemRowNames()).toEqual(['Tea ×2 5.00', 'Cake 2.00', 'Water 1.00']);
  });

  it('drops a new item closed without saving, and has no Delete item for it', async () => {
    await openReview();
    const user = userEvent.setup();
    await user.click(within(itemsCard()).getByRole('button', { name: en.sheets.items.add }));
    const sheet = itemSheet();
    expect(sheet.queryByRole('button', { name: en.sheets.item.delete })).toBeNull();
    // Saving waits for a name and a price.
    expect(sheet.getByRole('button', { name: en.sheets.item.save })).toBeDisabled();
    await user.type(sheet.getByRole('textbox', { name: en.sheets.item.name }), 'Water');
    await user.type(sheet.getByRole('textbox', { name: en.sheets.item.total }), '1.00');
    await user.click(sheet.getByRole('button', { name: en.common.cancel }));
    expect(itemRowNames()).toEqual(['Tea ×2 5.00', 'Cake 2.00']);
  });

  it('"Add an adjustment line" fixes a mismatch with one new line', async () => {
    await openReview(gbpDraft({ total_minor: 1000 }));
    expect(totalCheckSentence()).toBe(tc.less('£ 1.60'));
    await userEvent.click(screen.getByRole('button', { name: /^Add an adjustment line/ }));
    expect(itemRowNames()).toEqual(['Tea ×2 5.00', 'Cake 2.00', `${r.adjustmentName} 1.60`]);
    expect(totalCheckSentence()).toBeNull();
  });

  it('"Add an item of" adds an unnamed line for the gap and opens it to name', async () => {
    await openReview(gbpDraft({ total_minor: 1000 }));
    await userEvent.click(screen.getByRole('button', { name: /^Add an item of £\s1\.60$/ }));
    expect(itemRowNames()).toHaveLength(3);
    expect(itemRowNames()[2]).toMatch(/1\.60$/);
    expect(screen.getByRole('dialog', { name: 'Item' })).toBeVisible();
    expect(totalCheckSentence()).toBeNull();
  });

  it('"Use the sum of the lines" sets the printed total to the sum', async () => {
    await openReview(gbpDraft({ total_minor: 1000 }));
    await userEvent.click(screen.getByRole('button', { name: tc.useSum }));
    expect(itemRowNames()).toHaveLength(2);
    expect(totalCheckSentence()).toBeNull();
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
    // The amount is there; what waits is who had the items.
    const save = screen.getByRole('button', { name: en.expenses.form.save });
    expect(save.previousElementSibling?.textContent?.replace(/\s+/g, ' ')).toBe(
      en.sheets.items.footerFree('£ 8.40', 2),
    );
    await user.type(screen.getByLabelText(en.common.description), 'Cafe');
    // Who had what is chosen on the Scanned receipt, which Items opens again: everything to Ana.
    await user.click(await screen.findByRole('button', { name: en.sheets.items.open }));
    await expectScanned();
    for (const name of [/^Tea, /, /^Cake, /]) {
      await user.click(screen.getByRole('button', { name }));
    }
    await useItems(user);
    expect(screen.getByLabelText(en.common.description)).toHaveValue('Cafe');
    await user.click(screen.getByRole('button', { name: en.expenses.form.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
    const payload = ExpenseCreatedPayload.parse((await outboxEvents())[0]?.payload);
    expect(payload).toMatchObject({ title: 'Cafe', amount: 840, currency: 'GBP' });
    expect(payload.split.method).toBe('item');
    await waitFor(() => expect(router.state.location.pathname).toBe('/expenses'));
    // No attachment: the photo is not kept unless the member asks.
    expect(await getDb().attachments.count()).toBe(0);
    // The scan is over: what it kept for a reload is gone.
    expect(loadScanForm(flat.groupId)).toBeNull();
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

  it('opens a new item on a receipt typed by hand', async () => {
    renderAt('/group/scan');
    await userEvent.click(await screen.findByRole('button', { name: s.capture.byHand }));
    await expectScanned();
    expect(itemRowNames()).toEqual([]);
    const user = userEvent.setup();
    await user.type(itemSheet().getByRole('textbox', { name: en.sheets.item.name }), 'Coffee');
    await user.type(itemSheet().getByRole('textbox', { name: en.sheets.item.total }), '3.20');
    await user.click(itemSheet().getByRole('button', { name: en.sheets.item.save }));
    expect(itemRowNames()).toEqual(['Coffee 3.20']);
    // Typed by hand: no photo, compare or keep, so no Receipt card.
    expect(screen.queryByRole('region', { name: new RegExp(`^${sc.receipt}`) })).toBeNull();
    await useItems(user);
    // No amount typed yet: the items make it. The items part of the form loads on first use.
    expect(
      await screen.findByRole('button', { name: new RegExp(en.sheets.items.open) }),
    ).toBeVisible();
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
    expect(itemRowNames()).toEqual(['Tea ×2 5.00', 'Cake slice Cake 2.00']);
  });

  it('keeps the form after a reload once the items are used', async () => {
    scanServer.reads(gbpDraft());
    const first = renderAt('/group/add');
    await userEvent.click(await screen.findByRole('link', { name: en.common.scanReceipt }));
    await pickForServer();
    await serverAnswers();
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
    await expectHeading({ name: en.scan.capture.title });
    expect(loadScanForm(flat.groupId)).toBeNull();
  });
});

describe('the items of a scan given out on a wide window', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  const rowOf = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}, `) });
  const peopleOf = (item: string) =>
    within(screen.getByRole('group', { name: en.sheets.items.whoHad(item) }));

  it('gives an item to anyone from its row, one tap each, and takes it back', async () => {
    const user = userEvent.setup();
    await openReview();
    await user.click(peopleOf('Tea').getByRole('button', { name: 'Dan' }));
    await user.click(peopleOf('Tea').getByRole('button', { name: 'Ana' }));
    expect(rowOf('Tea')).toHaveAccessibleName(/shared by Ana and Dan$/);
    expect(peopleOf('Tea').getByRole('button', { name: 'Dan' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await user.click(peopleOf('Tea').getByRole('button', { name: 'Dan' }));
    expect(rowOf('Tea')).toHaveAccessibleName(/shared by Ana$/);
    // The other rows are untouched.
    expect(rowOf('Cake')).toHaveAccessibleName(/no one yet$/);
  });

  it('shows every member as a chip in Who had it, one tap on or off', async () => {
    const user = userEvent.setup();
    await openReview();
    await user.click(screen.getByRole('button', { name: en.sheets.items.editName('Tea') }));
    const who = within(
      within(screen.getByRole('region', { name: en.sheets.item.title })).getByRole('group', {
        name: en.assign.who.rows,
      }),
    );
    await user.click(who.getByRole('button', { name: 'Dan' }));
    expect(who.getByRole('button', { name: 'Dan' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: en.assign.who.add })).toBeNull();
    expect(rowOf('Tea')).toHaveAccessibleName(/shared by Dan$/);
    await user.click(who.getByRole('button', { name: 'Dan' }));
    expect(rowOf('Tea')).toHaveAccessibleName(/no one yet$/);
  });
  it('shows who had what in New expense, and Items goes back to the same screen', async () => {
    const user = userEvent.setup();
    await openReview();
    await user.click(peopleOf('Tea').getByRole('button', { name: 'Dan' }));
    await useItems(user);
    const had = await screen.findByRole('list', { name: en.sheets.items.rows });
    expect(had).toHaveTextContent(/Dan1 item/);
    expect(screen.queryByRole('group', { name: en.sheets.items.choosing })).toBeNull();
    await user.click(screen.getByRole('button', { name: en.sheets.items.open }));
    await expectScanned();
    expect(rowOf('Tea')).toHaveAccessibleName(/shared by Dan$/);
  });

  it('splits by the items again once one is given to someone', async () => {
    const user = userEvent.setup();
    await openReview();
    await useItems(user);
    const tab = (name: string) => screen.getByRole('tab', { name });
    await user.click(tab(en.expenses.methods.equal));
    await user.click(screen.getByRole('button', { name: en.common.back }));
    await expectScanned();
    // A name put right leaves the split picked on the form alone.
    await user.click(screen.getByRole('button', { name: en.sheets.items.editName('Tea') }));
    await user.type(screen.getByRole('textbox', { name: en.sheets.item.name }), ' pot');
    await useItems(user);
    expect(tab(en.expenses.methods.equal)).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByRole('button', { name: en.common.back }));
    await expectScanned();
    await user.click(peopleOf('Tea pot').getByRole('button', { name: 'Dan' }));
    await useItems(user);
    expect(tab(en.sheets.items.tab)).toHaveAttribute('aria-selected', 'true');
  });
});
