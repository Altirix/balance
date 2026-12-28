import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SCAN_QUOTA_CODE, type ScanDraft } from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/api/client';
import { saveReviewDraft } from '../src/features/scan/draft-slot';
import { reviewFromScan } from '../src/features/scan/review';
import type { ScanLimits } from '../src/features/scan/run';
import { resetScanStatus } from '../src/features/scan/status';
import { en } from '../src/i18n/en';
import { resetAll } from './helpers';
import {
  deviceOcr,
  HOSTED,
  installBrowserPictures,
  ONE_PHOTO,
  scanServer,
  serverAnswers,
  TEA_ROOM,
  useScanClock,
} from './scan-edges';
import { choosePhotos, photo, readOnServerOnly } from './scan-screen-support';
import { gbpDraft } from './scan-support';
import {
  backToScanned,
  closeItem,
  flaggedRowNames,
  footerText,
  itemRowNames,
  openItem,
  renameFirst,
  sc,
  useItems,
} from './scanned-support';
import { renderAt } from './render-at';
import { type WithDan, world } from './world';

/*
 * Compare of the two readings (device and server): the entry in both directions, the missing
 * photos, the words before the photos go to the server, the choices and the footer sums, the
 * marks of the review, and the failure and cancel of the second reading. Only the edges are
 * fakes: the scan server, the OCR engine of the device, and the image pipeline. The alignment
 * and the checks are tested in core.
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
const c = s.compare;

/** What an older Claude API server, which sends no `sent_to`, is named. */
const CLAUDE = "Anthropic's Claude API";

const LOCAL: ScanLimits = { ...ONE_PHOTO, provider: 'example', max_photos: 1 };

/** The device reading (the tea room receipt): 5.00 + 2.00 + 1.40 tax = 8.40. It balances. */
const DEVICE_PAGE = TEA_ROOM;
/** The server reading: Cake costs 2.50, and it has a Scone. It does not balance. */
const SERVER: ScanDraft = gbpDraft({
  items: [
    { name: 'Tea', quantity: 2, unit_minor: 250, line_minor: 500 },
    { name: 'Cake', quantity: 1, unit_minor: 250, line_minor: 250 },
    { name: 'Scone', quantity: 1, unit_minor: 150, line_minor: 150 },
  ],
});

let flat: WithDan;

beforeEach(async () => {
  flat = await world().member('Dan', { joined: '2025-10-15' }).save();
  resetScanStatus();
  window.localStorage.clear();
  window.sessionStorage.clear();
  scanServer.reset(HOSTED);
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

async function review() {
  await screen.findByRole('heading', { level: 1, name: en.scan.scanned.title });
}

/** The review of a device reading, with the server scan on. */
async function openDeviceReview() {
  deviceOcr.reads(DEVICE_PAGE);
  const router = renderAt('/group/scan');
  await choosePhotos(photo());
  await review();
  return router;
}

/** The review of a server reading, from a server that reads one photo. */
async function openServerReview() {
  scanServer.reset(LOCAL);
  scanServer.reads(SERVER);
  renderAt('/group/scan');
  await readOnServerOnly();
  await choosePhotos(photo());
  await serverAnswers();
  await review();
}

/** The compare view, open. */
const compareView = () => screen.findByRole('region', { name: c.view.title });

/** Sends the photos after the words, and waits for the server's reading. */
async function sendForCompare() {
  await userEvent.click(await screen.findByRole('button', { name: c.consent.send }));
  await serverAnswers();
}

const rowName = (label: string) => new RegExp(`^${label}`);
const toServer = () => screen.findByRole('button', { name: rowName(sc.compareServer) });
const toDevice = () => screen.findByRole('button', { name: rowName(sc.compareDevice) });

/** Opens the compare view of the device review, sending the photos after the words. */
async function openCompareView() {
  await openDeviceReview();
  scanServer.reads(SERVER);
  await userEvent.click(await toServer());
  await sendForCompare();
  await compareView();
}

const radio = (name: string) => screen.getByRole('radio', { name });

/** The row of the compare view about this line. */
const lineGroup = (name: string) =>
  screen.getByRole('group', { name: new RegExp(`\\b${name}\\b`) });

/** The live sum under the compare view: the lines against the printed total. */
const compareFooter = () => screen.getByText(/lines add up to/);

describe('the entry on the review', () => {
  it('offers the server reading to a device draft, and the device reading to a server draft', async () => {
    await openDeviceReview();
    expect(await toServer()).toBeVisible();
    expect(screen.queryByRole('button', { name: rowName(sc.compareDevice) })).toBeNull();
  });

  it('is not offered to a device draft when no server scan is on', async () => {
    scanServer.reset({ enabled: false });
    await openDeviceReview();
    expect(screen.queryByRole('button', { name: rowName(sc.compareServer) })).toBeNull();
  });

  it('offers the device reading to a server draft and reads on the device with no consent step', async () => {
    await openServerReview();
    deviceOcr.reads(DEVICE_PAGE);
    await userEvent.click(await toDevice());
    expect(await compareView()).toBeVisible();
    expect(screen.queryByRole('region', { name: c.consent.title })).toBeNull();
    expect(scanServer.received).toHaveLength(1);
  });
});

describe("the server reading with this device's OCR lines", () => {
  it('sends the OCR lines of the device reading with the photos', async () => {
    scanServer.reset({ ...HOSTED, reads_ocr: true });
    await openDeviceReview();
    scanServer.reads(SERVER, [], [[0, 1], [2], []]);

    await userEvent.click(await toServer());
    await sendForCompare();

    await compareView();
    expect(scanServer.received).toEqual([
      { photos: ['receipt.jpg'], ocr: DEVICE_PAGE.lines.map((l) => l.text) },
    ]);
  });
});

describe('before the photos go to the server', () => {
  it('shows the hosted words and sends nothing until the tap', async () => {
    await openDeviceReview();
    await userEvent.click(await toServer());
    const consent = await screen.findByRole('region', { name: c.consent.title });
    expect(within(consent).getByText(s.capture.privacyHosted(CLAUDE))).toBeVisible();
    await userEvent.click(within(consent).getByRole('button', { name: en.common.notNow }));
    await review();
    expect(scanServer.received).toEqual([]);
  });

  it('keeps the generic words for a provider other than the Claude API', async () => {
    scanServer.reset({ ...LOCAL, max_photos: 2 });
    await openDeviceReview();
    await userEvent.click(await toServer());
    expect(await screen.findByText(s.capture.privacy)).toBeVisible();
    expect(screen.queryByText(/Anthropic/)).toBeNull();
  });

  it('sends the photos as a normal scan, then opens the compare view', async () => {
    await openDeviceReview();
    scanServer.upload.close();
    scanServer.reads(SERVER);
    await userEvent.click(await toServer());

    await userEvent.click(await screen.findByRole('button', { name: c.consent.send }));

    expect(await screen.findByText(s.progress.uploading)).toBeVisible();
    scanServer.upload.open();
    await serverAnswers();
    expect(await compareView()).toBeVisible();
    expect(scanServer.received.map((scan) => scan.photos)).toEqual([['receipt.jpg']]);
  });

  it('says so when the server takes fewer photos than were taken', async () => {
    scanServer.reset({ ...HOSTED, max_photos: 2 });
    deviceOcr.reads(DEVICE_PAGE, DEVICE_PAGE, DEVICE_PAGE);
    renderAt('/group/scan');
    await choosePhotos(photo('a.jpg'), photo('b.jpg'), photo('c.jpg'));
    await review();
    scanServer.reads(SERVER);
    await userEvent.click(await toServer());
    expect(await screen.findByText(c.consent.fewer(2))).toBeVisible();
    await sendForCompare();
    await compareView();
    expect(scanServer.received.map((scan) => scan.photos)).toEqual([['a.jpg', 'b.jpg']]);
    expect(screen.getByText(s.stitch.limitDropped(2, 2))).toBeVisible();
  });
});

describe('a failure or a cancel of the second reading', () => {
  it('goes back to the review as it was and names the reason', async () => {
    await openDeviceReview();
    // An answer the app cannot read.
    scanServer.refuses(new ApiError('response', 200, 'bad_response'));
    await userEvent.click(await toServer());
    await userEvent.click(await screen.findByRole('button', { name: c.consent.send }));
    await review();
    expect(await screen.findByText(new RegExp(s.failure.unknown.title))).toBeVisible();
    expect(itemRowNames()).toHaveLength(2);
    expect(screen.queryByRole('region', { name: c.view.title })).toBeNull();
  });

  it('goes back to the review when the member cancels the scan', async () => {
    await openDeviceReview();
    scanServer.holds();
    await userEvent.click(await toServer());
    await userEvent.click(await screen.findByRole('button', { name: c.consent.send }));
    await userEvent.click(await screen.findByRole('button', { name: s.progress.cancel }));
    await review();
    expect(itemRowNames()).toHaveLength(2);
  });

  it('counts a refusal of the server like any scan (the quota)', async () => {
    await openDeviceReview();
    scanServer.refuses(new ApiError('http', 429, SCAN_QUOTA_CODE, 60));
    await userEvent.click(await toServer());
    await userEvent.click(await screen.findByRole('button', { name: c.consent.send }));
    await review();
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(screen.queryByRole('region', { name: c.view.title })).toBeNull();
  });
});

describe('photos that are gone after a reload', () => {
  it('says so, offers to pick them again, and reads both ways', async () => {
    const state = reviewFromScan(
      gbpDraft(),
      [],
      { date: '2026-01-01', payerId: 'm1', currency: 'GBP' },
      {
        checkItems: [],
        checkLines: [],
        notes: [],
        suggestServer: false,
      },
    );
    saveReviewDraft(flat.groupId, state);
    renderAt('/group/scan');
    await review();
    await userEvent.click(await screen.findByRole('button', { name: c.entry.toServer }));
    expect(await screen.findByText(c.entry.gone)).toBeVisible();
    deviceOcr.reads(DEVICE_PAGE);
    scanServer.reads(SERVER);
    // The input is hidden behind "Choose the photos again".
    await userEvent.upload(screen.getByTestId('compare-photos-input'), photo());
    await sendForCompare();
    expect(await compareView()).toBeVisible();
    expect(screen.getByRole('region', { name: en.common.onDeviceOcr })).toHaveTextContent(
      c.view.lines(2),
    );
    expect(scanServer.received).toHaveLength(1);
  });
});

describe('the compare view', () => {
  it('shows a header for each reading with its lines, sums, and balance', async () => {
    await openCompareView();
    const dev = screen.getByRole('region', { name: en.common.onDeviceOcr });
    expect(dev).toHaveTextContent(c.view.lines(2));
    expect(dev).toHaveTextContent(c.view.balanced);
    const srv = screen.getByRole('region', { name: en.common.externalLlm });
    expect(srv).toHaveTextContent(c.view.lines(3));
    expect(srv).toHaveTextContent(/Printed total .*8\.40/);
    expect(srv).toHaveTextContent(/Off by .*2\.00/);
    expect(screen.getByText(c.view.suggestA)).toBeVisible();
  });

  it('collapses the lines that agree and keeps the differences visible', async () => {
    await openCompareView();
    const toggle = screen.getByRole('button', { name: c.view.agree(1) });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(lineGroup('Cake')).toBeVisible();
    expect(lineGroup('Scone')).toBeVisible();
    expect(screen.queryByRole('group', { name: /\bTea\b/ })).toBeNull();
    expect(screen.getByText('Tea')).not.toBeVisible();
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Tea')).toBeVisible();
  });

  it('marks differing fields with an icon and words, and one-sided rows by where they are', async () => {
    await openCompareView();
    const cake = within(lineGroup('Cake'));
    expect(cake.getByText(en.common.readersDiffer)).toBeVisible();
    // Both sides mark the price: an icon and the words.
    const marks = cake.getAllByText((_, el) =>
      el?.children.length === 0 ? false : (el?.textContent ?? '').startsWith(`≠`),
    );
    expect(marks.map((m) => m.textContent)).toEqual([
      expect.stringContaining(c.fields.price),
      expect.stringContaining(c.fields.price),
    ]);
    const scone = within(lineGroup('Scone'));
    expect(scone.getByText(c.view.onlyServer)).toBeVisible();
    expect(scone.getByText(c.notFound(c.deviceLower))).toBeVisible();
  });

  it('starts on the side that balances, with accessible radios, and a live footer', async () => {
    await openCompareView();
    expect(radio(c.view.choiceName('Cake', c.view.useDevice))).toBeChecked();
    expect(radio(c.view.choiceName('Scone', c.view.leaveLine))).toBeChecked();
    const footer = compareFooter();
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
    expect(compareFooter()).toHaveTextContent(/lines add up to .*10\.40\./);
    await userEvent.click(screen.getByRole('button', { name: c.view.useAllDevice }));
    expect(radio(c.view.choiceName('Cake', c.view.useDevice))).toBeChecked();
    expect(compareFooter()).toHaveTextContent(/lines add up to .*8\.40\./);
  });

  it('keeps what was typed in the form when the result is used', async () => {
    await openDeviceReview();
    await useItems();
    await userEvent.type(screen.getByLabelText(en.common.description), 'Tea shop');
    await backToScanned();
    scanServer.reads(SERVER);
    await userEvent.click(await toServer());
    await sendForCompare();
    await compareView();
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
    scanServer.reads(SERVER);
    await userEvent.click(await toServer());
    await sendForCompare();
    await compareView();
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
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(itemRowNames().map((n) => n.slice(-4))).toEqual(['5.00', '2.00']);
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
    expect(itemRowNames()).toEqual(['Tea ×2 5.00', 'Cake 2.00']);
    expect(flaggedRowNames(sc.flags.differ)).toEqual(['Cake 2.00']);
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
    expect(itemRowNames()).toEqual(['Tea ×2 5.00', 'Cake 2.00']);
    expect(flaggedRowNames(sc.flags.differ)).toEqual(['Cake 2.00']);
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

/** The dashed lines only one reader found (each with its Add), as their text reads. */
function ghostRows(): string[] {
  // Each has a button that reads "Add" and is named "Add <line>".
  const adds = screen.queryAllByRole('button').filter((b) => b.textContent === sc.add);
  return adds.map((add) => spaced(add.closest('li')?.textContent ?? ''));
}

describe('the totals and the tax table', () => {
  const SERVER_TOTALS: ScanDraft = {
    ...SERVER,
    items: gbpDraft().items,
    tip_minor: 100,
    total_minor: 940,
  };

  it('marks the totals when they differ and switches them in place', async () => {
    await openDeviceReview();
    scanServer.reads(SERVER_TOTALS);
    await userEvent.click(await toServer());
    await sendForCompare();
    await compareView();
    expect(screen.getByRole('group', { name: en.common.totalsAndTaxTable })).toHaveTextContent(
      c.view.totalsDiffer,
    );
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
    expect(
      screen.getByRole('button', {
        name: c.review.markName(c.review.checked, en.common.totalsAndTaxTable),
      }),
    ).toBeVisible();
  });
});

describe('both readers on: read both ways and compare', () => {
  const pressed = (name: string) =>
    screen.getByRole('button', { name }).getAttribute('aria-pressed');

  it('starts with on-device OCR only, and is shown only when the server scan is on', async () => {
    renderAt('/group/scan');
    await screen.findByRole('button', { name: en.common.externalLlm });
    expect(pressed(en.common.onDeviceOcr)).toBe('true');
    expect(pressed(en.common.externalLlm)).toBe('false');
    expect(screen.getByRole('group', { name: s.capture.modeLegend })).toBeVisible();
  });

  it('is not shown when the server scan is off', async () => {
    scanServer.reset({ enabled: false });
    renderAt('/group/scan');
    expect(await screen.findByText(s.capture.modeDeviceHint)).toBeVisible();
    expect(screen.queryByRole('button', { name: en.common.externalLlm })).toBeNull();
  });

  it('never has no reader: the last one on stays on when pressed', async () => {
    renderAt('/group/scan');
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
    renderAt('/group/scan');
    const server = await screen.findByRole('button', { name: en.common.externalLlm });
    expect(screen.getByText(s.capture.modeDeviceHint)).toBeVisible();
    await userEvent.click(server);
    expect(screen.getByText(s.capture.modeBothHintHosted(CLAUDE))).toBeVisible();
    expect(screen.queryByText(s.capture.modeDeviceHint)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: en.common.onDeviceOcr }));
    expect(screen.getByText(s.capture.modeServerHintHosted(CLAUDE))).toBeVisible();
  });

  it('uses the generic words for both on when the server reads the photos itself', async () => {
    scanServer.reset(ONE_PHOTO);
    renderAt('/group/scan');
    await userEvent.click(await screen.findByRole('button', { name: en.common.externalLlm }));
    expect(screen.getByText(s.capture.modeBothHint)).toBeVisible();
    expect(screen.queryByText(/Anthropic/)).toBeNull();
  });

  it('reads on the device first, asks after the same words, then opens the compare view', async () => {
    deviceOcr.reads(DEVICE_PAGE);
    scanServer.reads(SERVER);
    renderAt('/group/scan');
    await userEvent.click(await screen.findByRole('button', { name: en.common.externalLlm }));
    await choosePhotos(photo());
    const consent = await screen.findByRole('region', { name: c.consent.title });
    expect(scanServer.received).toEqual([]);
    expect(within(consent).getByText(s.capture.privacyHosted(CLAUDE))).toBeVisible();
    await userEvent.click(within(consent).getByRole('button', { name: c.consent.send }));
    await serverAnswers();
    expect(await compareView()).toBeVisible();
    expect(screen.getByRole('region', { name: en.common.onDeviceOcr })).toHaveTextContent(
      c.view.lines(2),
    );
    expect(scanServer.received).toHaveLength(1);
  });

  it('keeps the device reading when the member says not now', async () => {
    deviceOcr.reads(DEVICE_PAGE);
    renderAt('/group/scan');
    await userEvent.click(await screen.findByRole('button', { name: en.common.externalLlm }));
    await choosePhotos(photo());
    await userEvent.click(await screen.findByRole('button', { name: en.common.notNow }));
    await review();
    expect(itemRowNames()).toEqual(['Tea ×2 5.00', 'Cake 2.00']);
    expect(scanServer.received).toEqual([]);
  });
});
