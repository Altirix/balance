import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { getScanStatus } from '../src/api/scan';
import { prepareImage } from '../src/features/attachments/image';
import type { CameraSource } from '../src/features/scan/camera/source';
import { runOnDevice } from '../src/features/scan/ocr/run';
import { runScan } from '../src/features/scan/run';
import { runStitch, type StitchOutcome } from '../src/features/scan/stitch/run';
import { resetScanStatus } from '../src/features/scan/status';
import { en } from '../src/i18n/en';
import { fakePrepared } from './attachments-support';
import { fakeCamera, FRAME_HEIGHT, type FakeCamera } from './camera-support';
import { seedWithDan } from './expenses-support';
import { resetAll } from './helpers';
import { gbpDraft } from './scan-support';

/*
 * The guided receipt camera on the scan screen, with a fake camera that shows a drawn receipt.
 * The real guidance of core runs on the fake pictures; the test moves the view down the receipt.
 */

const holder = vi.hoisted(() => ({ camera: null as CameraSource | null }));

// The screen takes a photo anyway once the overlap has been lost for LOST_CAPTURE_MS (2.5 s, tested
// in core). A slow runner can spend that long between a pan and the check of the "lost" guidance,
// so here the wait is long enough never to fire.
vi.mock('@balance/core', async (importOriginal) => {
  const core = await importOriginal<typeof import('@balance/core')>();
  return { ...core, CAPTURE_CONFIG: { ...core.CAPTURE_CONFIG, lostCaptureMs: 600_000 } };
});
vi.mock('../src/features/scan/camera/browser', () => ({
  browserCamera: {
    available: () => holder.camera?.available() ?? false,
    open: () =>
      holder.camera === null ? Promise.reject(new Error('no camera')) : holder.camera.open(),
  },
}));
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
vi.mock('../src/features/scan/run', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/scan/run')>()),
  runScan: vi.fn(),
}));
vi.mock('../src/features/scan/stitch/run', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/scan/stitch/run')>()),
  runStitch: vi.fn(),
}));

const c = en.scan.camera;
const cap = en.scan.capture;
const stitch = vi.mocked(runStitch);
const device = vi.mocked(runOnDevice);
let camera: FakeCamera;

beforeEach(async () => {
  await seedWithDan();
  resetScanStatus();
  window.sessionStorage.clear();
  vi.mocked(getScanStatus).mockReset().mockResolvedValue({ enabled: false });
  vi.mocked(prepareImage)
    .mockReset()
    .mockImplementation(() => fakePrepared());
  stitch.mockReset();
  device.mockReset();
  camera = fakeCamera();
  holder.camera = camera;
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

const WAIT = { timeout: 5_000 };

const guidance = () => screen.getByTestId('camera-guidance');

/** Moves the fake camera down to row `to` in small steps, like a hand. */
async function panTo(from: number, to: number) {
  const steps = Math.max(1, Math.ceil(Math.abs(to - from) / 30));
  for (let i = 1; i <= steps; i += 1) {
    await act(async () => {
      camera.moveTo(from + ((to - from) * i) / steps);
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
  }
}

async function openCamera(mode: 'sweep' | 'photos' = 'photos') {
  await userEvent.click(await screen.findByRole('button', { name: en.common.scanWithCamera }));
  expect(
    await screen.findByRole('heading', { level: 1, name: en.common.scanWithCamera }),
  ).toBeVisible();
  // The camera opens on the sweep; most tests here are about single photos.
  expect(screen.getByRole('radio', { name: c.modes.sweep })).toBeChecked();
  if (mode === 'photos') await userEvent.click(screen.getByRole('radio', { name: c.modes.photos }));
}

const stitched = (photos: number): StitchOutcome => ({
  kind: 'done',
  draft: gbpDraft(),
  warnings: [],
  info: { checkItems: [], checkLines: [], notes: [], suggestServer: false },
  merge: { photos, unreadable: [], messages: [] },
});

describe('entry', () => {
  it('offers the guided camera beside the existing inputs, which stay', async () => {
    renderScan();
    expect(await screen.findByRole('button', { name: en.common.scanWithCamera })).toBeVisible();
    expect(screen.getByRole('button', { name: cap.take })).toBeVisible();
    expect(screen.getByRole('button', { name: en.scan.pdf.choose })).toBeVisible();
    expect(screen.getByTestId('scan-camera-input')).toHaveAttribute('capture', 'environment');
  });

  it('says so and keeps the inputs when the browser has no camera access', async () => {
    camera.present = false;
    renderScan();
    expect(await screen.findByTestId('scan-camera-missing')).toHaveTextContent(cap.cameraMissing);
    expect(screen.queryByRole('button', { name: en.common.scanWithCamera })).toBeNull();
    expect(screen.getByRole('button', { name: cap.take })).toBeVisible();
  });

  it.each([
    ['refused', cap.cameraRefused],
    ['failed', cap.cameraFailed],
  ] as const)(
    'goes back to the inputs with a message when the camera is %s',
    async (code, text) => {
      camera.failWith = code;
      renderScan();
      await userEvent.click(await screen.findByRole('button', { name: en.common.scanWithCamera }));
      expect(await screen.findByRole('alert')).toHaveTextContent(text);
      expect(screen.getByRole('heading', { level: 1, name: en.common.scanReceipt })).toBeVisible();
      expect(screen.getByRole('button', { name: cap.take })).toBeVisible();
      expect(screen.getByRole('button', { name: en.scan.pdf.choose })).toBeVisible();
    },
  );
});

describe('guided capture for the server scan', () => {
  it('hands its stills to the server as ordinary photos, and counts to the server limit', async () => {
    vi.mocked(getScanStatus).mockResolvedValue({
      enabled: true,
      max_image_bytes: 2_097_152,
      max_image_side: 4096,
      scans_per_group_per_day: 20,
      provider: 'anthropic',
      max_photos: 5,
      max_total_image_bytes: 8_000_000,
    });
    vi.mocked(runScan)
      .mockReset()
      .mockResolvedValue({ kind: 'done', draft: gbpDraft(), warnings: [] });
    renderScan();
    // External LLM only: turn it on, then turn on-device OCR off.
    await userEvent.click(await screen.findByRole('button', { name: 'External LLM' }));
    await userEvent.click(screen.getByRole('button', { name: 'On-device OCR' }));
    expect(screen.getByText(cap.cameraHint)).toBeVisible();
    await openCamera();
    await waitFor(
      () => expect(screen.getByTestId('camera-event')).toHaveTextContent(c.taken(1)),
      WAIT,
    );
    expect(screen.getByTestId('camera-count')).toHaveTextContent(c.count(1, 5));
    await userEvent.click(screen.getByRole('button', { name: en.common.done }));
    await userEvent.click(await screen.findByRole('button', { name: c.review.read }));
    expect(
      await screen.findByRole('heading', { level: 1, name: en.scan.review.heading }),
    ).toBeVisible();
    expect(stitch).not.toHaveBeenCalled();
    expect(device).not.toHaveBeenCalled();
    const files = vi.mocked(runScan).mock.calls[0]?.[0].files ?? [];
    expect(files.map((f) => (f as File).name)).toEqual(['receipt-camera-1.jpg']);
    expect((files[0] as File).type).toBe('image/jpeg');
  }, 30_000);
});

describe('guided capture', () => {
  it('takes the first photo by itself, guides down the receipt, warns when the overlap is lost, and hands the photos to the reader', async () => {
    stitch.mockResolvedValue(stitched(3));
    renderScan();
    await openCamera();
    // Photo 1 at the top, taken by itself.
    await waitFor(
      () => expect(screen.getByTestId('camera-event')).toHaveTextContent(c.taken(1)),
      WAIT,
    );
    expect(screen.getByTestId('camera-count')).toHaveTextContent(c.count(1, 12));
    expect(screen.getByTestId('camera-outline')).toBeInTheDocument();
    await waitFor(() => expect(guidance()).toHaveTextContent(c.guidance.pan), WAIT);

    // Down to about a third overlap: photo 2.
    await panTo(0, 290);
    await waitFor(
      () => expect(screen.getByTestId('camera-event')).toHaveTextContent(c.taken(2)),
      WAIT,
    );

    // Too far in one move: the overlap is lost. One jump, not small steps: on a slow machine two
    // looks can land on the same step, which reads as a steady phone and takes a photo mid-way.
    await act(async () => {
      camera.moveTo(290 + FRAME_HEIGHT - 20);
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
    await waitFor(() => expect(guidance()).toHaveTextContent(c.guidance.lost), WAIT);
    expect(guidance()).toHaveAttribute('role', 'status');
    // The last photo shows, to find its bottom line again; no photo is taken blindly.
    expect(screen.getByTestId('camera-last')).toHaveTextContent(c.lastPiece);
    expect(camera.stills).toBe(2);

    // Back up a little: photo 3.
    await panTo(290 + FRAME_HEIGHT - 20, 290 + 285);
    await waitFor(
      () => expect(screen.getByTestId('camera-event')).toHaveTextContent(c.taken(3)),
      WAIT,
    );
    expect(within(screen.getByTestId('camera-strip')).getAllByRole('listitem')).toHaveLength(3);

    // Done: the camera stops, and the check shows the photos.
    await userEvent.click(screen.getByRole('button', { name: en.common.done }));
    expect(await screen.findByRole('heading', { level: 1, name: c.review.title })).toBeVisible();
    expect(camera.stopped).toBe(camera.opened);
    expect(within(screen.getByTestId('camera-pieces')).getAllByRole('listitem')).toHaveLength(3);
    // No canvas in the test browser: the joined picture says so.
    expect(await screen.findByText(c.review.previewNone)).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: c.review.read }));
    expect(
      await screen.findByRole('heading', { level: 1, name: en.scan.review.heading }),
    ).toBeVisible();
    expect(stitch).toHaveBeenCalledTimes(1);
    const photos = stitch.mock.calls[0]?.[0].photos ?? [];
    expect(photos.map((p) => p.file.name)).toEqual([
      'receipt-camera-1.jpg',
      'receipt-camera-2.jpg',
      'receipt-camera-3.jpg',
    ]);
    expect(photos.every((p) => p.file.type === 'image/jpeg' && p.read === null)).toBe(true);
  }, 30_000);

  it('reads one camera photo the single photo way', async () => {
    device.mockResolvedValue({
      kind: 'done',
      draft: gbpDraft(),
      warnings: [],
      info: { checkItems: [], checkLines: [], notes: [], suggestServer: false },
    });
    renderScan();
    await openCamera();
    await waitFor(
      () => expect(screen.getByTestId('camera-event')).toHaveTextContent(c.taken(1)),
      WAIT,
    );
    await userEvent.click(screen.getByRole('button', { name: en.common.done }));
    await userEvent.click(await screen.findByRole('button', { name: c.review.read }));
    expect(
      await screen.findByRole('heading', { level: 1, name: en.scan.review.heading }),
    ).toBeVisible();
    expect(device).toHaveBeenCalledTimes(1);
    expect(stitch).not.toHaveBeenCalled();
  }, 20_000);

  it('takes no photo by itself with auto capture off; the shutter always works', async () => {
    renderScan();
    await openCamera();
    await userEvent.click(screen.getByRole('checkbox', { name: c.auto }));
    await waitFor(() => expect(guidance()).toHaveTextContent(c.manual), WAIT);
    await act(() => new Promise((resolve) => setTimeout(resolve, 900)));
    expect(camera.stills).toBe(0);
    await userEvent.click(screen.getByRole('button', { name: c.shutter }));
    await waitFor(
      () => expect(screen.getByTestId('camera-event')).toHaveTextContent(c.taken(1)),
      WAIT,
    );
    expect(camera.stills).toBe(1);
  }, 20_000);

  it('retakes one photo from the check, in place', async () => {
    renderScan();
    await openCamera();
    await waitFor(() => expect(camera.stills).toBe(1), WAIT);
    await panTo(0, 290);
    await waitFor(() => expect(camera.stills).toBe(2), WAIT);
    await userEvent.click(screen.getByRole('button', { name: en.common.done }));
    await userEvent.click(await screen.findByRole('button', { name: c.review.retake(2) }));
    expect(await screen.findByText(c.retaking(2))).toBeVisible();
    await panTo(290, 250);
    await waitFor(() => expect(camera.stills).toBe(3), WAIT);
    expect(await screen.findByRole('heading', { level: 1, name: c.review.title })).toBeVisible();
    expect(within(screen.getByTestId('camera-pieces')).getAllByRole('listitem')).toHaveLength(2);
    // Remove works too.
    await userEvent.click(screen.getByRole('button', { name: c.review.remove(1) }));
    expect(within(screen.getByTestId('camera-pieces')).getAllByRole('listitem')).toHaveLength(1);
  }, 30_000);

  it('turns the camera light on and off when the camera has one', async () => {
    camera.hasTorch = true;
    renderScan();
    await openCamera();
    const torch = await screen.findByRole('button', { name: c.torch });
    expect(torch).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(torch);
    await waitFor(() => expect(torch).toHaveAttribute('aria-pressed', 'true'));
    await userEvent.click(torch);
    await waitFor(() => expect(torch).toHaveAttribute('aria-pressed', 'false'));
    expect(camera.torchCalls).toEqual([true, false]);
  });

  it('has labelled controls reachable by keyboard', async () => {
    renderScan();
    await openCamera('sweep');
    expect(screen.getByRole('button', { name: c.sweep.start })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: c.details.toggle })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await userEvent.click(screen.getByRole('radio', { name: c.modes.photos }));
    for (const name of [c.shutter, en.common.done]) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
    expect(screen.getByRole('checkbox', { name: c.auto })).toBeChecked();
    expect(screen.getByRole('button', { name: c.back })).toBeInTheDocument();
    await userEvent.tab();
    expect(document.activeElement?.tagName).toMatch(/BUTTON|INPUT|A/);
  });
});

describe('sweep', () => {
  it('records a sweep down the receipt and hands the chosen frames to the reader', async () => {
    stitch.mockResolvedValue(stitched(3));
    renderScan();
    await openCamera('sweep');
    await waitFor(() => expect(guidance()).toHaveTextContent(c.sweep.ready), WAIT);
    await userEvent.click(screen.getByRole('button', { name: c.sweep.start }));
    await waitFor(() => expect(guidance()).toHaveTextContent(c.sweep.going), WAIT);
    // Down the whole receipt, steadily.
    await panTo(0, 1600 - FRAME_HEIGHT);
    expect(screen.getByTestId('camera-sweep-kept')).toHaveTextContent(/pieces? kept/);
    await userEvent.click(screen.getByRole('button', { name: en.common.done }));
    expect(
      await screen.findByRole('heading', { level: 1, name: c.review.title }, WAIT),
    ).toBeVisible();
    const pieces = within(screen.getByTestId('camera-pieces')).getAllByRole('listitem');
    // About a third in common between neighbours: 1180 rows of travel on 420-row pictures.
    expect(pieces.length).toBeGreaterThanOrEqual(4);
    expect(pieces.length).toBeLessThanOrEqual(7);
    // Every held frame is let go; no still came from the photo button.
    expect(camera.heldOpen).toBe(0);
    expect(camera.stills).toBe(0);
    await userEvent.click(screen.getByRole('button', { name: c.review.read }));
    expect(
      await screen.findByRole('heading', { level: 1, name: en.scan.review.heading }),
    ).toBeVisible();
    const photos = stitch.mock.calls[0]?.[0].photos ?? [];
    expect(photos).toHaveLength(pieces.length);
    expect(camera.heldStills).toBeGreaterThanOrEqual(pieces.length);
  }, 60_000);

  it('keeps the bottom of the receipt when the sweep ends by itself on the newest frame', async () => {
    // A copy of a frame takes a moment, as on a phone: the sweep ends on the look that kept the
    // bottom frame, before its copy is made.
    camera.holdDelayMs = 30;
    stitch.mockResolvedValue(stitched(3));
    renderScan();
    await openCamera('sweep');
    await waitFor(() => expect(guidance()).toHaveTextContent(c.sweep.ready), WAIT);
    await userEvent.click(screen.getByRole('button', { name: c.sweep.start }));
    await panTo(0, 1600 - FRAME_HEIGHT);
    // Held still at the bottom: the sweep ends by itself.
    expect(
      await screen.findByRole('heading', { level: 1, name: c.review.title }, { timeout: 10_000 }),
    ).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: c.review.read }));
    await screen.findByRole('heading', { level: 1, name: en.scan.review.heading });
    // The type of each still names its row: the pieces run down to the bottom.
    const rows = (stitch.mock.calls[0]?.[0].photos ?? []).map((p) =>
      Number(/row=(\d+)/.exec(p.file.type)?.[1]),
    );
    expect(rows).toEqual([...rows].sort((a, b) => a - b));
    expect(rows[0]).toBeLessThanOrEqual(30);
    expect(rows.at(-1)).toBe(1600 - FRAME_HEIGHT);
    expect(camera.heldOpen).toBe(0);
  }, 60_000);

  it('goes to photos and says why when the phone looks too slowly', async () => {
    camera.frameDelayMs = 400;
    renderScan();
    await openCamera('sweep');
    await waitFor(() => expect(guidance()).toHaveTextContent(c.sweep.ready), WAIT);
    await userEvent.click(screen.getByRole('button', { name: c.sweep.start }));
    expect(await screen.findByText(c.sweep.slow, {}, { timeout: 8_000 })).toBeVisible();
    expect(screen.getByRole('radio', { name: c.modes.photos })).toBeChecked();
    expect(screen.getByRole('button', { name: c.shutter })).toBeVisible();
    expect(camera.heldOpen).toBe(0);
  }, 30_000);
});

describe('camera details', () => {
  it('are off by default, show the live numbers, and copy a short text without pictures', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderScan();
    await openCamera();
    expect(screen.queryByTestId('camera-details')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: c.details.toggle }));
    const panel = screen.getByTestId('camera-details');
    await waitFor(() => expect(screen.getByTestId('camera-number-fps')).toBeVisible(), WAIT);
    expect(within(panel).getByTestId('camera-number-stream')).toHaveTextContent('1080x1440');
    expect(within(panel).getByTestId('camera-number-analysis')).toHaveTextContent('320x420');
    expect(within(panel).getByTestId('camera-number-sharpBase')).toBeVisible();
    await userEvent.click(within(panel).getByRole('button', { name: c.details.copy }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const text = (writeText.mock.calls[0] as unknown as [string])[0];
    expect(text).toMatch(/^Receipt camera numbers\n/);
    expect(text).toMatch(/sharpness: [\d.]+ to [\d.]+, mean/);
    expect(text).toMatch(/stream: 1080x1440/);
    expect(text).not.toMatch(/blob|data:|still|held at/);
    expect(text.split('\n').length).toBeLessThan(30);
    expect(
      await within(panel).findByText(c.details.copied, { selector: '[role=status]' }),
    ).toBeInTheDocument();
  }, 20_000);

  it('warns when the camera picture is small', async () => {
    camera.streamWidth = 480;
    camera.streamHeight = 640;
    renderScan();
    await openCamera();
    expect(await screen.findByTestId('camera-lowres')).toHaveTextContent(c.lowResolution);
  });

  it('shows the ring on the way to the automatic photo', async () => {
    renderScan();
    await openCamera();
    expect(await screen.findByTestId('camera-ring', {}, WAIT)).toBeInTheDocument();
  });
});

describe('the camera turns off', () => {
  it('on cancel, on leaving the route, and while the tab is hidden', async () => {
    const router = renderScan();
    await openCamera();
    await waitFor(() => expect(camera.opened).toBe(1));
    // Hidden tab: off. Visible again: on.
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(camera.stopped).toBe(1);
    expect(guidance()).toHaveTextContent(c.paused);
    hidden.mockReturnValue(false);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => expect(camera.opened).toBe(2));
    hidden.mockRestore();

    // Cancel: off, back on the capture view.
    await userEvent.click(screen.getByRole('button', { name: c.back }));
    expect(
      await screen.findByRole('heading', { level: 1, name: en.common.scanReceipt }),
    ).toBeVisible();
    expect(camera.stopped).toBe(2);

    // Again, then leave the route.
    await openCamera();
    await waitFor(() => expect(camera.opened).toBe(3));
    await act(async () => {
      await router.navigate('/group/add');
    });
    await waitFor(() => expect(camera.stopped).toBe(3));
  });
});
