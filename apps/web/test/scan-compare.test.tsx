import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ScanDraft } from '@balance/schema';
import { createMemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { getScanStatus } from '../src/api/scan';
import { prepareImage } from '../src/features/attachments/image';
import { saveReviewDraft } from '../src/features/scan/draft-store';
import { runOnDevice, type DeviceOutcome } from '../src/features/scan/ocr/run';
import { runStitch } from '../src/features/scan/stitch/run';
import { reviewFromScan } from '../src/features/scan/review';
import { runScan, type ScanLimits, type ScanOutcome } from '../src/features/scan/run';
import { resetScanStatus } from '../src/features/scan/status';
import { en } from '../src/i18n/en';
import { fakePrepared } from './attachments-support';
import { outboxEvents, seedWithDan } from './expenses-support';
import { resetAll } from './helpers';
import { gbpDraft } from './scan-support';

/*
 * Compare of the two readings (device and server) with fake readers: the entry in both
 * directions, the missing photos, the words before the photos go to the server, the choices and
 * the footer sums, the marks of the review, the confirm on edits and on saving, and the failure
 * and cancel of the second reading. The alignment and the checks are tested in core.
 */

vi.mock('../src/api/scan', () => ({
  getScanStatus: vi.fn(),
  startScan: vi.fn(),
  readScanJob: vi.fn(),
}));
vi.mock('../src/features/attachments/image', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/attachments/image')>()),
  prepareImage: vi.fn(),
}));
vi.mock('../src/features/scan/ocr/run', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/scan/ocr/run')>()),
  runOnDevice: vi.fn(),
}));
vi.mock('../src/features/scan/stitch/run', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/scan/stitch/run')>()),
  runStitch: vi.fn(),
}));
vi.mock('../src/features/scan/run', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/scan/run')>()),
  runScan: vi.fn(),
}));

const s = en.scan;
const r = s.review;
const c = s.compare;
const status = vi.mocked(getScanStatus);
const scan = vi.mocked(runScan);
const device = vi.mocked(runOnDevice);

const BASE: ScanLimits = {
  enabled: true,
  max_image_bytes: 2_097_152,
  max_image_side: 4096,
  scans_per_group_per_day: 20,
};
const HOSTED: ScanLimits = { ...BASE, provider: 'anthropic', max_photos: 4 };
const LOCAL: ScanLimits = { ...BASE, provider: 'example', max_photos: 1 };

/** The device reading: 5.00 + 2.00 + 1.40 tax = 8.40. It balances. */
const DEVICE: ScanDraft = gbpDraft();
/** The server reading: Cake costs 2.50, and it has a Scone. It does not balance. */
const SERVER: ScanDraft = gbpDraft({
  items: [
    { name: 'Tea', quantity: 2, unit_minor: 250, line_minor: 500 },
    { name: 'Cake', quantity: 1, unit_minor: 250, line_minor: 250 },
    { name: 'Scone', quantity: 1, unit_minor: 150, line_minor: 150 },
  ],
});

let world: Awaited<ReturnType<typeof seedWithDan>>;

beforeEach(async () => {
  world = await seedWithDan();
  resetScanStatus();
  window.localStorage.clear();
  window.sessionStorage.clear();
  status.mockReset().mockResolvedValue(HOSTED);
  scan.mockReset();
  device.mockReset();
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

const photo = (name = 'receipt.jpg') => new File([name], name, { type: 'image/jpeg' });
const deviceDone = (draft: ScanDraft = DEVICE): DeviceOutcome => ({
  kind: 'done',
  draft,
  warnings: [],
  info: { checkItems: [], checkLines: [], notes: [], suggestServer: false },
});
const serverDone = (draft: ScanDraft = SERVER): ScanOutcome => ({
  kind: 'done',
  draft,
  warnings: [],
});

async function review() {
  await screen.findByRole('heading', { level: 1, name: r.heading });
}

/** The review of a device reading, with the server scan on. */
async function openDeviceReview(files = [photo()]) {
  device.mockResolvedValueOnce(deviceDone());
  const router = renderScan();
  await userEvent.upload(await screen.findByTestId('scan-file-input'), files);
  await review();
  return router;
}

/** The review of a server reading, from a server that reads one photo. */
async function openServerReview() {
  status.mockResolvedValue(LOCAL);
  scan.mockResolvedValueOnce(serverDone());
  renderScan();
  // External LLM only: turn it on, then turn on-device OCR off.
  await userEvent.click(await screen.findByRole('button', { name: 'External LLM' }));
  await userEvent.click(screen.getByRole('button', { name: 'On-device OCR' }));
  await userEvent.upload(screen.getByTestId('scan-file-input'), photo());
  await review();
}

const toServer = () => screen.findByRole('button', { name: c.entry.toServer });
const toDevice = () => screen.findByRole('button', { name: c.entry.toDevice });

/** Opens the compare view of the device review, sending the photos after the words. */
async function openCompareView() {
  await openDeviceReview();
  scan.mockResolvedValueOnce(serverDone());
  await userEvent.click(await toServer());
  await userEvent.click(await screen.findByRole('button', { name: c.consent.send }));
  await screen.findByTestId('compare-view');
}

const lineNames = () => screen.getAllByLabelText(en.common.itemName, { selector: 'input' });
const linePrices = () =>
  screen
    .getAllByLabelText(en.common.price, { selector: 'input' })
    .map((e) => (e as HTMLInputElement).value);
const radio = (name: string) => screen.getByRole('radio', { name });

describe('the entry on the review', () => {
  it('offers the server reading to a device draft, and the device reading to a server draft', async () => {
    await openDeviceReview();
    expect(await toServer()).toBeVisible();
    expect(screen.queryByRole('button', { name: c.entry.toDevice })).toBeNull();
  });

  it('is not offered to a device draft when no server scan is on', async () => {
    status.mockResolvedValue({ enabled: false });
    await openDeviceReview();
    expect(screen.queryByRole('button', { name: c.entry.toServer })).toBeNull();
  });

  it('offers the device reading to a server draft and reads on the device with no consent step', async () => {
    await openServerReview();
    device.mockResolvedValueOnce(deviceDone());
    await userEvent.click(await toDevice());
    expect(await screen.findByTestId('compare-view')).toBeVisible();
    expect(device).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('compare-consent')).toBeNull();
    expect(scan).toHaveBeenCalledTimes(1);
  });
});

describe('before the photos go to the server', () => {
  it('shows the hosted words and sends nothing until the tap', async () => {
    await openDeviceReview();
    await userEvent.click(await toServer());
    const consent = await screen.findByTestId('compare-consent');
    const text = within(consent).getByTestId('compare-privacy').textContent ?? '';
    expect(text).toBe(s.capture.privacyHosted);
    expect(text).toMatch(/Anthropic's Claude API/);
    expect(scan).not.toHaveBeenCalled();
    await userEvent.click(within(consent).getByRole('button', { name: en.common.notNow }));
    await review();
    expect(scan).not.toHaveBeenCalled();
  });

  it('keeps the generic words for a provider other than the Claude API', async () => {
    status.mockResolvedValue({ ...LOCAL, max_photos: 2 });
    await openDeviceReview();
    await userEvent.click(await toServer());
    expect(await screen.findByTestId('compare-privacy')).toHaveTextContent(s.capture.privacy);
    expect(screen.getByTestId('compare-privacy')).not.toHaveTextContent('Anthropic');
  });

  it('sends the photos as a normal scan, then opens the compare view', async () => {
    await openDeviceReview();
    let finish: (o: ScanOutcome) => void = () => undefined;
    scan.mockImplementationOnce(
      (input) =>
        new Promise((resolve) => {
          finish = resolve;
          input.onStage('uploading');
        }),
    );
    await userEvent.click(await toServer());
    await userEvent.click(await screen.findByRole('button', { name: c.consent.send }));
    expect(await screen.findByText(s.progress.uploading)).toBeVisible();
    expect(scan.mock.calls[0]?.[0].files).toHaveLength(1);
    finish(serverDone());
    expect(await screen.findByTestId('compare-view')).toBeVisible();
  });

  it('says so when the server takes fewer photos than were taken', async () => {
    status.mockResolvedValue({ ...HOSTED, max_photos: 2 });
    vi.mocked(runStitch).mockResolvedValueOnce({
      kind: 'done',
      draft: DEVICE,
      warnings: [],
      info: { checkItems: [], checkLines: [], notes: [], suggestServer: false },
      merge: { photos: 3, unreadable: [], messages: [] },
    });
    renderScan();
    await userEvent.upload(await screen.findByTestId('scan-file-input'), [
      photo('a.jpg'),
      photo('b.jpg'),
      photo('c.jpg'),
    ]);
    await review();
    scan.mockResolvedValueOnce(serverDone());
    await userEvent.click(await toServer());
    expect(await screen.findByText(c.consent.fewer(2))).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: c.consent.send }));
    await screen.findByTestId('compare-view');
    expect(scan.mock.calls[0]?.[0].files).toHaveLength(2);
    expect(screen.getByText(s.stitch.limitDropped(2, 2))).toBeVisible();
  });
});

describe('a failure or a cancel of the second reading', () => {
  it('goes back to the review as it was and names the reason', async () => {
    await openDeviceReview();
    scan.mockResolvedValueOnce({ kind: 'failed', failure: { kind: 'unknown' } });
    await userEvent.click(await toServer());
    await userEvent.click(await screen.findByRole('button', { name: c.consent.send }));
    await review();
    expect(await screen.findByText(new RegExp(s.failure.unknown.title))).toBeVisible();
    expect(lineNames()).toHaveLength(2);
    expect(screen.queryByTestId('compare-view')).toBeNull();
  });

  it('goes back to the review when the member cancels the scan', async () => {
    await openDeviceReview();
    scan.mockImplementationOnce(() => new Promise(() => undefined));
    await userEvent.click(await toServer());
    await userEvent.click(await screen.findByRole('button', { name: c.consent.send }));
    await userEvent.click(await screen.findByRole('button', { name: s.progress.cancel }));
    await review();
    expect(lineNames()).toHaveLength(2);
  });

  it('counts a refusal of the server like any scan (the quota)', async () => {
    await openDeviceReview();
    scan.mockResolvedValueOnce({
      kind: 'failed',
      failure: { kind: 'quota', retryAfter: 60 } as never,
    });
    await userEvent.click(await toServer());
    await userEvent.click(await screen.findByRole('button', { name: c.consent.send }));
    await review();
    expect(screen.queryByTestId('compare-view')).toBeNull();
  });
});

describe('photos that are gone after a reload', () => {
  it('says so, offers to pick them again, and reads both ways', async () => {
    const state = reviewFromScan(
      DEVICE,
      [],
      { date: '2026-01-01', payerId: 'm1', currency: 'GBP' },
      {
        checkItems: [],
        checkLines: [],
        notes: [],
        suggestServer: false,
      },
    );
    saveReviewDraft(world.groupId, state);
    renderScan();
    await review();
    await userEvent.click(await toServer());
    expect(await screen.findByTestId('compare-gone')).toHaveTextContent(c.entry.gone);
    expect(scan).not.toHaveBeenCalled();
    device.mockResolvedValueOnce(deviceDone());
    scan.mockResolvedValueOnce(serverDone());
    await userEvent.upload(screen.getByTestId('compare-photos-input'), photo());
    await userEvent.click(await screen.findByRole('button', { name: c.consent.send }));
    expect(await screen.findByTestId('compare-view')).toBeVisible();
    expect(device).toHaveBeenCalledTimes(1);
    expect(scan).toHaveBeenCalledTimes(1);
  });
});

describe('the compare view', () => {
  it('shows a header for each reading with its lines, sums, and balance', async () => {
    await openCompareView();
    const dev = screen.getByTestId('compare-head-device');
    expect(dev).toHaveTextContent(c.view.lines(2));
    expect(dev).toHaveTextContent(en.common.onDeviceOcr);
    expect(screen.getByTestId('compare-head-device-state')).toHaveTextContent(c.view.balanced);
    expect(screen.getByTestId('compare-head-device-state')).toHaveAttribute('data-state', 'ok');
    const srv = screen.getByTestId('compare-head-server');
    expect(srv).toHaveTextContent(c.view.lines(3));
    expect(srv).toHaveTextContent(/Printed total .*8\.40/);
    expect(screen.getByTestId('compare-head-server-state')).toHaveAttribute('data-state', 'bad');
    expect(screen.getByTestId('compare-head-server-state')).toHaveTextContent(/Off by .*2\.00/);
    expect(screen.getByTestId('compare-suggestion')).toHaveTextContent(c.view.suggestA);
  });

  it('collapses the lines that agree and keeps the differences visible', async () => {
    await openCompareView();
    const agree = screen.getByTestId('compare-agree');
    const toggle = within(agree).getByRole('button', { name: c.view.agree(1) });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getAllByTestId('compare-row')).toHaveLength(2);
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(within(agree).getByText('Tea')).toBeVisible();
  });

  it('marks differing fields with an icon and words, and one-sided rows by where they are', async () => {
    await openCompareView();
    const [cake, scone] = screen.getAllByTestId('compare-row');
    expect(within(cake as HTMLElement).getByText(en.common.readersDiffer)).toBeVisible();
    const price = (cake as HTMLElement).querySelectorAll('[data-field="price"]');
    expect(price).toHaveLength(2);
    expect(price[0]?.textContent).toContain('≠');
    expect(price[0]?.textContent).toContain(c.fields.price);
    expect(within(scone as HTMLElement).getByText(c.view.onlyServer)).toBeVisible();
    expect(within(scone as HTMLElement).getByText(c.notFound(c.deviceLower))).toBeVisible();
  });

  it('starts on the side that balances, with accessible radios, and a live footer', async () => {
    await openCompareView();
    expect(radio(c.view.choiceName('Cake', c.view.useDevice))).toBeChecked();
    expect(radio(c.view.choiceName('Scone', c.view.leaveLine))).toBeChecked();
    const footer = screen.getByTestId('compare-footer');
    expect(footer).toHaveTextContent(
      /lines add up to .*8\.40\. Printed total .*8\.40\. They match\./,
    );
    await userEvent.click(radio(c.view.choiceName('Cake', c.view.useServer)));
    expect(footer).toHaveTextContent(/lines add up to .*8\.90\. Printed total .*8\.40\./);
    expect(footer).toHaveTextContent(/The difference is .*0\.50\./);
    await userEvent.click(radio(c.view.choiceName('Scone', c.view.keepLine(c.serverLower))));
    expect(footer).toHaveTextContent(/lines add up to .*10\.40\./);
    expect(footer).toHaveTextContent(/The difference is .*2\.00\./);
  });

  it('takes everything from one reader with the two buttons', async () => {
    await openCompareView();
    await userEvent.click(screen.getByRole('button', { name: c.view.useAllServer }));
    expect(radio(c.view.choiceName('Cake', c.view.useServer))).toBeChecked();
    expect(radio(c.view.choiceName('Scone', c.view.keepLine(c.serverLower)))).toBeChecked();
    expect(screen.getByTestId('compare-footer')).toHaveTextContent(/lines add up to .*10\.40\./);
    await userEvent.click(screen.getByRole('button', { name: c.view.useAllDevice }));
    expect(radio(c.view.choiceName('Cake', c.view.useDevice))).toBeChecked();
    expect(screen.getByTestId('compare-footer')).toHaveTextContent(/lines add up to .*8\.40\./);
  });

  it('writes the choices into the review and keeps the description, date, category, and payer', async () => {
    await openDeviceReview();
    await userEvent.type(screen.getByLabelText(en.common.description), 'Tea shop');
    scan.mockResolvedValueOnce(serverDone());
    await userEvent.click(await toServer());
    await userEvent.click(await screen.findByRole('button', { name: c.consent.send }));
    await screen.findByTestId('compare-view');
    await userEvent.click(radio(c.view.choiceName('Cake', c.view.useServer)));
    await userEvent.click(radio(c.view.choiceName('Scone', c.view.keepLine(c.serverLower))));
    await userEvent.click(screen.getByRole('button', { name: c.view.use }));
    await review();
    expect(lineNames().map((e) => (e as HTMLInputElement).value)).toEqual(['Tea', 'Cake', 'Scone']);
    expect(linePrices()).toEqual(['5.00', '2.50', '1.50']);
    expect(screen.getByLabelText(en.common.description)).toHaveValue('Tea shop');
  });

  it('leaves the lines untouched on Back, and the marks still show on the review', async () => {
    await openCompareView();
    await userEvent.click(screen.getByRole('button', { name: c.view.useAllServer }));
    await userEvent.click(screen.getByRole('button', { name: en.common.back }));
    await review();
    expect(linePrices()).toEqual(['5.00', '2.00']);
    // The lines got their rows when the second reading came in, not only on "Use this result".
    expect(screen.getByTestId('compare-count')).toHaveAttribute('data-count', '2');
    expect(document.querySelectorAll('.scan-line[data-mark="open"]').length).toBeGreaterThan(0);
  });

  it('asks before it replaces lines the member edited by hand', async () => {
    await openDeviceReview();
    await userEvent.clear(lineNames()[0] as HTMLElement);
    await userEvent.type(lineNames()[0] as HTMLElement, 'My tea');
    scan.mockResolvedValueOnce(serverDone());
    await userEvent.click(await toServer());
    await userEvent.click(await screen.findByRole('button', { name: c.consent.send }));
    await screen.findByTestId('compare-view');
    await userEvent.click(screen.getByRole('button', { name: c.view.use }));
    const confirm = await screen.findByTestId('compare-confirm');
    expect(confirm).toHaveTextContent('your edits to the lines are lost');
    await userEvent.click(within(confirm).getByRole('button', { name: en.common.keepMyEdits }));
    expect(screen.queryByTestId('compare-confirm')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: c.view.use }));
    await userEvent.click(screen.getByRole('button', { name: c.view.editsConfirm }));
    await review();
    expect((lineNames()[0] as HTMLInputElement).value).toBe('Tea');
  });

  it('does not ask when the member did not edit', async () => {
    await openCompareView();
    await userEvent.click(screen.getByRole('button', { name: c.view.use }));
    await review();
  });
});

describe('the marks on the review', () => {
  /** The review after "Use this result" with the starting choices (nothing decided yet). */
  async function marked() {
    await openCompareView();
    await userEvent.click(screen.getByRole('button', { name: c.view.use }));
    await review();
  }
  const count = () => screen.getByTestId('compare-count');

  it('shows the count, marks the lines that differ, and no mark on the lines that agree', async () => {
    await marked();
    expect(count()).toHaveTextContent(c.review.summary(2, false));
    expect(count()).toHaveAttribute('data-count', '2');
    const marks = screen.getAllByRole('button', {
      name: /^Readers differ: |^Only the external LLM found this line: /,
    });
    expect(marks).toHaveLength(2);
    expect(
      screen.getByRole('button', { name: c.review.markName(en.common.readersDiffer, 'Cake') }),
    ).toBeVisible();
    // A line only the server found is not in the review: it shows as a mark of its own.
    expect(screen.getByTestId('compare-ghost')).toHaveTextContent('Scone');
    expect(screen.queryByRole('button', { name: new RegExp(`: Tea$`) })).toBeNull();
  });

  it('jumps to the next difference, opens it, and the count goes down as each is settled', async () => {
    await marked();
    await userEvent.click(screen.getByRole('button', { name: c.review.next }));
    const cake = screen.getByRole('button', {
      name: c.review.markName(en.common.readersDiffer, 'Cake'),
    });
    expect(cake).toHaveFocus();
    expect(cake).toHaveAttribute('aria-expanded', 'true');
    const panel = document.getElementById(
      cake.getAttribute('aria-controls') as string,
    ) as HTMLElement;
    expect(within(panel).getByText(c.review.deviceReading)).toBeVisible();
    // One tap takes the server reading in place.
    await userEvent.click(within(panel).getByRole('button', { name: c.review.useServer }));
    expect(linePrices()).toEqual(['5.00', '2.50']);
    expect(count()).toHaveAttribute('data-count', '1');
    expect(screen.getByTestId('scan-totals-bar')).toHaveAttribute('data-state', 'bad');
    // And back, with one tap.
    await userEvent.click(within(panel).getByRole('button', { name: c.review.useDevice }));
    expect(linePrices()).toEqual(['5.00', '2.00']);
    expect(screen.getByTestId('scan-totals-bar')).toHaveAttribute('data-state', 'ok');
    // The next one is the line only the server found.
    await userEvent.click(screen.getByRole('button', { name: c.review.next }));
    const scone = screen.getByRole('button', { name: /Scone/ });
    expect(scone).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: en.common.keep }));
    expect(linePrices()).toEqual(['5.00', '2.00', '1.50']);
    expect(count()).toHaveAttribute('data-count', '0');
    expect(count()).toHaveTextContent(c.review.allChecked);
    expect(screen.getByRole('button', { name: c.review.next })).toBeDisabled();
  });

  it('settles a mark with "Looks right", and Remove takes a line out', async () => {
    await marked();
    await userEvent.click(
      screen.getByRole('button', { name: c.review.markName(en.common.readersDiffer, 'Cake') }),
    );
    await userEvent.click(screen.getByRole('button', { name: c.review.looksRight }));
    expect(count()).toHaveAttribute('data-count', '1');
    expect(linePrices()).toEqual(['5.00', '2.00']);
    await userEvent.click(
      screen.getByRole('button', { name: new RegExp(`^${c.review.onlyServer}: `) }),
    );
    await userEvent.click(screen.getByRole('button', { name: en.common.remove }));
    expect(count()).toHaveAttribute('data-count', '0');
    expect(linePrices()).toEqual(['5.00', '2.00']);
  });

  it('settles a mark when the member edits the line by hand', async () => {
    await marked();
    expect(count()).toHaveAttribute('data-count', '2');
    await userEvent.type(
      screen.getAllByLabelText(en.common.price, { selector: 'input' })[1] as HTMLElement,
      '0',
    );
    expect(count()).toHaveAttribute('data-count', '1');
  });

  it('marks the review after Back too, and the jump and choices work there', async () => {
    await openCompareView();
    await userEvent.click(screen.getByRole('button', { name: en.common.back }));
    await review();
    expect(count()).toHaveAttribute('data-count', '2');
    await userEvent.click(screen.getByRole('button', { name: c.review.next }));
    await userEvent.click(screen.getByRole('button', { name: c.review.useServer }));
    expect(linePrices()).toEqual(['5.00', '2.50']);
    expect(count()).toHaveAttribute('data-count', '1');
  });

  it('asks before a reader side overwrites a line the member changed by hand', async () => {
    await marked();
    const price = screen.getAllByLabelText(en.common.price, {
      selector: 'input',
    })[1] as HTMLElement;
    await userEvent.clear(price);
    await userEvent.type(price, '2.20');
    await userEvent.click(
      screen.getByRole('button', { name: c.review.markName(c.review.checked, 'Cake') }),
    );
    await userEvent.click(screen.getByRole('button', { name: c.review.useServer }));
    // Nothing changed yet: the review asks first.
    const ask = screen.getByTestId('compare-confirm');
    expect(ask).toHaveTextContent(c.review.confirmEdited);
    expect(linePrices()).toEqual(['5.00', '2.20']);
    await userEvent.click(within(ask).getByRole('button', { name: c.review.confirmKeep }));
    expect(screen.queryByTestId('compare-confirm')).toBeNull();
    expect(linePrices()).toEqual(['5.00', '2.20']);
    // Asked again, the member says yes: the server reading replaces the hand edit.
    await userEvent.click(screen.getByRole('button', { name: c.review.useServer }));
    await userEvent.click(
      within(screen.getByTestId('compare-confirm')).getByRole('button', {
        name: c.review.confirmReplace,
      }),
    );
    expect(linePrices()).toEqual(['5.00', '2.50']);
    // A line that was not edited by hand switches with no question.
    await userEvent.click(screen.getByRole('button', { name: c.review.useDevice }));
    expect(screen.queryByTestId('compare-confirm')).toBeNull();
    expect(linePrices()).toEqual(['5.00', '2.00']);
  });

  it('shows the same choices in the full view, and a choice made there shows on the review', async () => {
    await marked();
    await userEvent.click(
      screen.getByRole('button', { name: c.review.markName(en.common.readersDiffer, 'Cake') }),
    );
    await userEvent.click(screen.getByRole('button', { name: c.review.useServer }));
    await userEvent.click(screen.getByRole('button', { name: c.review.all }));
    await screen.findByTestId('compare-view');
    expect(radio(c.view.choiceName('Cake', c.view.useServer))).toBeChecked();
    await userEvent.click(radio(c.view.choiceName('Scone', c.view.keepLine(c.serverLower))));
    await userEvent.click(screen.getByRole('button', { name: c.view.use }));
    await review();
    expect(linePrices()).toEqual(['5.00', '2.50', '1.50']);
    expect(screen.getByTestId('compare-count')).toHaveAttribute('data-count', '0');
  });

  it('asks once before saving with lines that still differ', async () => {
    await marked();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(en.common.description), 'Tea shop');
    await user.click(screen.getByRole('button', { name: r.save }));
    const ask = await screen.findByTestId('compare-save-ask');
    expect(await outboxEvents()).toHaveLength(0);
    expect(ask).toHaveTextContent(c.review.saveAsk(2));
    await user.click(within(ask).getByRole('button', { name: c.review.keepChecking }));
    expect(screen.queryByTestId('compare-save-ask')).toBeNull();
    await user.click(screen.getByRole('button', { name: r.save }));
    await user.click(
      within(await screen.findByTestId('compare-save-ask')).getByRole('button', {
        name: c.review.saveAnyway,
      }),
    );
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
  });
});

describe('the totals and the tax table', () => {
  const SERVER_TOTALS: ScanDraft = {
    ...SERVER,
    items: DEVICE.items,
    tip_minor: 100,
    total_minor: 940,
  };

  it('marks the totals when they differ and switches them in place', async () => {
    await openDeviceReview();
    scan.mockResolvedValueOnce(serverDone(SERVER_TOTALS));
    await userEvent.click(await toServer());
    await userEvent.click(await screen.findByRole('button', { name: c.consent.send }));
    await screen.findByTestId('compare-view');
    expect(screen.getByTestId('compare-totals')).toHaveTextContent(c.view.totalsDiffer);
    await userEvent.click(screen.getByRole('button', { name: c.view.use }));
    await review();
    expect(screen.getByTestId('compare-count')).toHaveTextContent(c.review.summary(0, true));
    await userEvent.click(
      screen.getByRole('button', {
        name: c.review.markName(c.review.totalsMark, en.common.totalsAndTaxTable),
      }),
    );
    await userEvent.click(screen.getByRole('button', { name: c.review.totalsServer }));
    expect(screen.getByLabelText(en.common.tip)).toHaveValue('1.00');
    expect(screen.getByLabelText(r.total)).toHaveValue('9.40');
    expect(screen.getByTestId('compare-count')).toHaveAttribute('data-count', '0');
  });
});

describe('both readers on: read both ways and compare', () => {
  const pressed = (name: string) =>
    screen.getByRole('button', { name }).getAttribute('aria-pressed');

  it('starts with on-device OCR only, and is shown only when the server scan is on', async () => {
    renderScan();
    await screen.findByRole('button', { name: en.common.externalLlm });
    expect(pressed(en.common.onDeviceOcr)).toBe('true');
    expect(pressed(en.common.externalLlm)).toBe('false');
    expect(screen.getByRole('group', { name: s.capture.modeLegend })).toBeVisible();
  });

  it('is not shown when the server scan is off', async () => {
    status.mockResolvedValue({ enabled: false });
    renderScan();
    await screen.findByTestId('scan-file-input');
    expect(screen.queryByRole('button', { name: en.common.externalLlm })).toBeNull();
    expect(screen.getByTestId('scan-privacy')).toHaveTextContent(s.capture.modeDeviceHint);
  });

  it('never has no reader: the last one on stays on when pressed', async () => {
    renderScan();
    await userEvent.click(await screen.findByRole('button', { name: en.common.onDeviceOcr }));
    expect(pressed(en.common.onDeviceOcr)).toBe('true');
    expect(pressed(en.common.externalLlm)).toBe('false');
    // External LLM only: the same holds for it.
    await userEvent.click(screen.getByRole('button', { name: en.common.externalLlm }));
    await userEvent.click(screen.getByRole('button', { name: en.common.onDeviceOcr }));
    expect(pressed(en.common.externalLlm)).toBe('true');
    expect(pressed(en.common.onDeviceOcr)).toBe('false');
    await userEvent.click(screen.getByRole('button', { name: en.common.externalLlm }));
    expect(pressed(en.common.externalLlm)).toBe('true');
    expect(pressed(en.common.onDeviceOcr)).toBe('false');
  });

  it('says what happens for each selection in one line', async () => {
    renderScan();
    const server = await screen.findByRole('button', { name: en.common.externalLlm });
    const line = screen.getByTestId('scan-privacy');
    expect(line).toHaveTextContent(s.capture.modeDeviceHint);
    await userEvent.click(server);
    expect(line).toHaveTextContent(s.capture.modeBothHintHosted);
    await userEvent.click(screen.getByRole('button', { name: en.common.onDeviceOcr }));
    expect(line).toHaveTextContent(s.capture.modeServerHintHosted);
  });

  it('uses the generic words for both on when the server reads the photos itself', async () => {
    status.mockResolvedValue({
      enabled: true,
      max_image_bytes: 2_097_152,
      max_image_side: 4096,
      scans_per_group_per_day: 20,
    });
    renderScan();
    await userEvent.click(await screen.findByRole('button', { name: en.common.externalLlm }));
    expect(screen.getByTestId('scan-privacy')).toHaveTextContent(s.capture.modeBothHint);
    expect(screen.getByTestId('scan-privacy')).not.toHaveTextContent('Anthropic');
  });

  it('reads on the device first, asks after the same words, then opens the compare view', async () => {
    device.mockResolvedValueOnce(deviceDone());
    scan.mockResolvedValueOnce(serverDone());
    renderScan();
    await userEvent.click(await screen.findByRole('button', { name: en.common.externalLlm }));
    await userEvent.upload(screen.getByTestId('scan-file-input'), photo());
    const consent = await screen.findByTestId('compare-consent');
    expect(device).toHaveBeenCalledTimes(1);
    expect(scan).not.toHaveBeenCalled();
    expect(within(consent).getByTestId('compare-privacy')).toHaveTextContent(
      s.capture.privacyHosted,
    );
    await userEvent.click(within(consent).getByRole('button', { name: c.consent.send }));
    expect(await screen.findByTestId('compare-view')).toBeVisible();
    expect(scan).toHaveBeenCalledTimes(1);
  });

  it('keeps the device reading when the member says not now', async () => {
    device.mockResolvedValueOnce(deviceDone());
    renderScan();
    await userEvent.click(await screen.findByRole('button', { name: en.common.externalLlm }));
    await userEvent.upload(screen.getByTestId('scan-file-input'), photo());
    await userEvent.click(await screen.findByRole('button', { name: en.common.notNow }));
    await review();
    expect(linePrices()).toEqual(['5.00', '2.00']);
    expect(scan).not.toHaveBeenCalled();
  });
});
