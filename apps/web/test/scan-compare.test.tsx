import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ScanDraft } from '@balance/schema';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { getScanStatus } from '../src/api/scan';
import { prepareImage } from '../src/features/attachments/image';
import { saveReviewDraft } from '../src/features/scan/draft-slot';
import { runOnePhoto, type StitchOutcome, runStitch } from '../src/features/scan/stitch/run';
import { reviewFromScan } from '../src/features/scan/review';
import { runScan, type ScanLimits, type ScanOutcome } from '../src/features/scan/run';
import { resetScanStatus } from '../src/features/scan/status';
import { en } from '../src/i18n/en';
import { fakePrepared } from './attachments-support';
import { seedWithDan } from './expenses-support';
import { resetAll } from './helpers';
import { gbpDraft } from './scan-support';
import {
  backToScanned,
  closeItem,
  footerText,
  itemRowNames,
  openItem,
  renameFirst,
  sc,
  useItems,
} from './scanned-support';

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
vi.mock('../src/features/scan/stitch/run', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/scan/stitch/run')>()),
  runOnePhoto: vi.fn(),
  runStitch: vi.fn(),
}));
vi.mock('../src/features/scan/run', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/scan/run')>()),
  runScan: vi.fn(),
}));

const s = en.scan;
const c = s.compare;
const status = vi.mocked(getScanStatus);
const scan = vi.mocked(runScan);
const device = vi.mocked(runOnePhoto);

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
const deviceDone = (draft: ScanDraft = DEVICE): StitchOutcome => ({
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
  await screen.findByRole('heading', { level: 1, name: en.scan.scanned.title });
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

const rowName = (label: string) => new RegExp(`^${label}`);
const toServer = () => screen.findByRole('button', { name: rowName(sc.compareServer) });
const toDevice = () => screen.findByRole('button', { name: rowName(sc.compareDevice) });

/** Opens the compare view of the device review, sending the photos after the words. */
async function openCompareView() {
  await openDeviceReview();
  scan.mockResolvedValueOnce(serverDone());
  await userEvent.click(await toServer());
  await userEvent.click(await screen.findByRole('button', { name: c.consent.send }));
  await screen.findByTestId('compare-view');
}

const radio = (name: string) => screen.getByRole('radio', { name });

describe('the entry on the review', () => {
  it('offers the server reading to a device draft, and the device reading to a server draft', async () => {
    await openDeviceReview();
    expect(await toServer()).toBeVisible();
    expect(screen.queryByRole('button', { name: rowName(sc.compareDevice) })).toBeNull();
  });

  it('is not offered to a device draft when no server scan is on', async () => {
    status.mockResolvedValue({ enabled: false });
    await openDeviceReview();
    expect(screen.queryByRole('button', { name: rowName(sc.compareServer) })).toBeNull();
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

describe("the server reading with this device's OCR lines", () => {
  it('sends the OCR lines of the device reading with the photos', async () => {
    const ocr = {
      lines: ['LATTE 3.50', 'TOTAL 3.50'],
      places: [
        { photo: 0, box: { x0: 0.1, y0: 0.1, x1: 0.9, y1: 0.2 } },
        { photo: 0, box: { x0: 0.1, y0: 0.3, x1: 0.9, y1: 0.4 } },
      ],
    };
    const read = deviceDone();
    const sent = serverDone();
    if (read.kind !== 'done' || sent.kind !== 'done') throw new Error('expected drafts');
    device.mockResolvedValueOnce({ ...read, ocr });
    renderScan();
    await userEvent.upload(await screen.findByTestId('scan-file-input'), [photo()]);
    await review();
    scan.mockResolvedValueOnce({ ...sent, itemLines: [[0]] });
    await userEvent.click(await toServer());
    await userEvent.click(await screen.findByRole('button', { name: c.consent.send }));
    await screen.findByTestId('compare-view');
    expect(scan).toHaveBeenCalledWith(expect.objectContaining({ ocr: ocr.lines }));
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
    expect(itemRowNames()).toHaveLength(2);
    expect(screen.queryByTestId('compare-view')).toBeNull();
  });

  it('goes back to the review when the member cancels the scan', async () => {
    await openDeviceReview();
    scan.mockImplementationOnce(() => new Promise(() => undefined));
    await userEvent.click(await toServer());
    await userEvent.click(await screen.findByRole('button', { name: c.consent.send }));
    await userEvent.click(await screen.findByRole('button', { name: s.progress.cancel }));
    await review();
    expect(itemRowNames()).toHaveLength(2);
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
    await userEvent.click(await screen.findByRole('button', { name: c.entry.toServer }));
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

  it('keeps what was typed in the form when the result is used', async () => {
    await openDeviceReview();
    await useItems();
    await userEvent.type(screen.getByLabelText(en.common.description), 'Tea shop');
    await backToScanned();
    scan.mockResolvedValueOnce(serverDone());
    await userEvent.click(await toServer());
    await userEvent.click(await screen.findByRole('button', { name: c.consent.send }));
    await screen.findByTestId('compare-view');
    await userEvent.click(radio(c.view.choiceName('Cake', c.view.useServer)));
    await userEvent.click(screen.getByRole('button', { name: c.view.use }));
    await review();
    expect(itemRowNames().map((n) => n.slice(-4))).toEqual(['5.00', '2.50']);
    await useItems();
    expect(screen.getByLabelText(en.common.description)).toHaveValue('Tea shop');
  });

  it('leaves the lines untouched on Back', async () => {
    await openCompareView();
    await userEvent.click(screen.getByRole('button', { name: c.view.useAllServer }));
    await userEvent.click(screen.getByRole('button', { name: en.common.back }));
    await review();
    expect(itemRowNames().map((n) => n.slice(-4))).toEqual(['5.00', '2.00']);
  });

  it('keeps the lines the member edited by hand when the result is used, with no question', async () => {
    await openDeviceReview();
    await renameFirst('My tea');
    scan.mockResolvedValueOnce(serverDone());
    await userEvent.click(await toServer());
    await userEvent.click(await screen.findByRole('button', { name: c.consent.send }));
    await screen.findByTestId('compare-view');
    await userEvent.click(radio(c.view.choiceName('Cake', c.view.useServer)));
    await userEvent.click(screen.getByRole('button', { name: c.view.use }));
    await review();
    expect(itemRowNames()[0]).toMatch(/^My tea /);
    expect(itemRowNames()[1]).toMatch(/ 2\.50$/);
  });

  it('does not ask when the member did not edit', async () => {
    await openCompareView();
    await userEvent.click(screen.getByRole('button', { name: c.view.use }));
    await review();
  });
});

describe('the flags after a compare (board ScanItemsFlags)', () => {
  /** The Scanned receipt after "Use this result" with the starting choices. */
  async function flagged() {
    await openCompareView();
    await userEvent.click(screen.getByRole('button', { name: c.view.use }));
    await review();
  }

  it('flags the lines the readers read differently, and shows a line only one found', async () => {
    await flagged();
    expect(itemRowNames()).toEqual(['Tea ×2 5.00', `Cake${sc.flags.differ} 2.00`]);
    // A line only the server found is not added: it shows dashed, with Add.
    expect(ghostRows()).toEqual([`Scone£ 1.50${sc.add}${sc.flags.onlyServer}`]);
  });

  it('shows what each reader found in the item sheet, and one tap uses a reading', async () => {
    await flagged();
    const user = userEvent.setup();
    const sheet = await openItem('Cake', user);
    const reads = within(sheet.getByRole('region', { name: sc.reads }));
    expect(reads.getAllByRole('listitem').map((li) => spaced(li.textContent))).toEqual([
      `${sc.readerDevice}${sc.readValue('£ 2.00')}${sc.useIt}`,
      `${sc.readerServer}${sc.readValue('£ 2.50')}${sc.useIt}`,
    ]);
    await user.click(reads.getByRole('button', { name: sc.useRead(sc.readerServer) }));
    await closeItem(user);
    expect(itemRowNames()[1]).toMatch(/ 2\.50$/);
  });

  it('adds a line only one reader found with Add', async () => {
    await flagged();
    await userEvent.click(screen.getByRole('button', { name: sc.addFound('Scone') }));
    expect(itemRowNames()).toHaveLength(3);
    expect(itemRowNames()[2]).toMatch(/^Scone.* 1\.50$/);
    expect(ghostRows()).toEqual([]);
  });

  it('flags the screen after Back from the compare view too', async () => {
    await openCompareView();
    await userEvent.click(screen.getByRole('button', { name: en.common.back }));
    await review();
    expect(itemRowNames()).toEqual(['Tea ×2 5.00', `Cake${sc.flags.differ} 2.00`]);
    expect(ghostRows()).toHaveLength(1);
  });

  it('takes the choices of the full view onto the screen', async () => {
    await openCompareView();
    await userEvent.click(radio(c.view.choiceName('Cake', c.view.useServer)));
    await userEvent.click(radio(c.view.choiceName('Scone', c.view.keepLine(c.serverLower))));
    await userEvent.click(screen.getByRole('button', { name: c.view.use }));
    await review();
    expect(itemRowNames()).toEqual([
      'Tea ×2 5.00',
      expect.stringMatching(/^Cake.* 2\.50$/),
      expect.stringMatching(/^Scone.* 1\.50$/),
    ]);
    expect(ghostRows()).toEqual([]);
  });
});

/** Text with the narrow gap after the currency symbol read as a plain space. */
const spaced = (text: string | null) => (text ?? '').replace(/\u202f/g, ' ');

/** The dashed lines only one reader found, as their text reads. */
function ghostRows(): string[] {
  return [...document.querySelectorAll('.ghost-line')].map((g) => spaced(g.textContent));
}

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
    await userEvent.click(
      screen.getByRole('button', {
        name: c.review.markName(c.review.totalsMark, en.common.totalsAndTaxTable),
      }),
    );
    await userEvent.click(screen.getByRole('button', { name: c.review.totalsServer }));
    // The tip and the printed total of the external LLM: the tip is a charge now, and both add up.
    expect(
      within(screen.getByRole('region', { name: sc.charges })).getByText('1.00'),
    ).toBeVisible();
    expect(footerText()).toBe('Items £ 9.40 · receipt total £ 9.40');
    expect(document.querySelector('.compare-mark')).toHaveAttribute('data-state', 'resolved');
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
    expect(itemRowNames()).toEqual(['Tea ×2 5.00', 'Cake 2.00']);
    expect(scan).not.toHaveBeenCalled();
  });
});
