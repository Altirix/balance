import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOST_CAPTURE_MS } from '@balance/receipt-reader';
import type { CameraSource } from '../src/features/scan/camera/source';
import { resetScanStatus } from '../src/features/scan/status';
import { en } from '../src/i18n/en';
import {
  fakeCamera,
  FRAME_HEIGHT,
  stopCameraClock,
  tick,
  until,
  type FakeCamera,
} from './camera-support';
import { resetAll } from './helpers';
import { itemRowNames } from './scanned-support';
import {
  deviceOcr,
  installBrowserPictures,
  receiptPage,
  scanServer,
  TEA_ROOM,
  HOSTED,
} from './scan-edges';
import { readOnServerOnly } from './scan-screen-support';
import { gbpDraft } from './scan-support';
import { renderAt } from './render-at';
import { world } from './world';

/*
 * The guided receipt camera on the scan screen. The edges are fakes: a camera that shows a drawn
 * receipt (the test moves the view down it), the OCR engine, the image pipeline and the scan
 * server. The real guidance of the receipt reader runs on the fake pictures, and the real scan
 * reads what the camera took. Camera time moves only when the test moves it.
 */

const holder = vi.hoisted(() => ({ camera: null as CameraSource | null }));

vi.mock('../src/features/scan/camera/browser', () => ({
  browserCamera: {
    available: () => holder.camera?.available() ?? false,
    open: () =>
      holder.camera === null ? Promise.reject(new Error('no camera')) : holder.camera.open(),
  },
}));
vi.mock('../src/api/scan', () => import('./scan-edges').then((m) => m.scanApi));
vi.mock('../src/features/scan/ocr/paddle-engine', () =>
  import('./scan-edges').then((m) => m.paddleModule),
);
vi.mock('../src/features/attachments/image', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/attachments/image')>()),
  prepareImage: (await import('./scan-edges')).fakePrepare,
}));

const c = en.scan.camera;
const cap = en.scan.capture;
let camera: FakeCamera;
/** The pictures the screen shows, by their object URL. */
const shown = new Map<string, Blob>();

beforeEach(async () => {
  await world().member('Dan', { joined: '2025-10-15' }).save();
  resetScanStatus();
  window.sessionStorage.clear();
  scanServer.reset({ enabled: false });
  deviceOcr.reset();
  installBrowserPictures();
  camera = fakeCamera();
  holder.camera = camera;
  shown.clear();
  URL.createObjectURL = vi.fn((blob: Blob) => {
    const url = `blob:test/${shown.size + 1}`;
    shown.set(url, blob);
    return url;
  });
  URL.revokeObjectURL = vi.fn();
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await resetAll();
});

/**
 * A tap. Not `userEvent`: it waits on a timer after each step, and the camera clock does not run
 * on its own.
 */
const tap = (element: Element) => fireEvent.click(element);

/** The line of guidance under the camera picture. */
const guidance = (text: string) => screen.getByText(text);

/** Moves the camera down to row `to` in small steps, like a hand, a look or so at each. */
async function panTo(from: number, to: number) {
  const steps = Math.max(1, Math.ceil(Math.abs(to - from) / 30));
  for (let i = 1; i <= steps; i += 1) {
    camera.moveTo(from + ((to - from) * i) / steps);
    await tick(60);
  }
}

/** Opens the guided camera; from here on camera time moves only when the test moves it. */
async function openCamera(mode: 'sweep' | 'photos' = 'photos') {
  const open = await screen.findByRole('button', { name: en.common.scanWithCamera });
  stopCameraClock();
  tap(open);
  await until(() => screen.getByRole('heading', { level: 1, name: en.common.scanWithCamera }));
  // The camera opens on the sweep; most tests here are about single photos.
  expect(screen.getByRole('radio', { name: c.modes.sweep })).toBeChecked();
  if (mode === 'photos') tap(screen.getByRole('radio', { name: c.modes.photos }));
}

/** Waits for "Photo n taken", as a screen reader hears it. */
const taken = (n: number) => until(() => screen.getByText(c.taken(n)));

/** Taps Done, and waits for the check of the photos. */
async function done() {
  tap(screen.getByRole('button', { name: en.common.done }));
  await until(() => screen.getByRole('heading', { level: 1, name: c.review.title }));
}

/** The photos on the check, top first. */
const checkPhotos = () =>
  within(screen.getByRole('region', { name: c.review.title })).getAllByRole('listitem');

/** Taps "Read the receipt" on the check, and waits for the scanned receipt. */
async function read() {
  tap(screen.getByRole('button', { name: c.review.read }));
  await until(() => screen.getByRole('heading', { level: 1, name: en.scan.scanned.title }), 10_000);
}

/** The row of the receipt at the top of each photo on the check, from its picture. */
async function checkPhotoRows(): Promise<number[]> {
  const pictures = checkPhotos().map((li) => within(li).getByRole('img'));
  const texts = await Promise.all(
    pictures.map((img) => shown.get(img.getAttribute('src') ?? '')?.text() ?? ''),
  );
  return texts.map((text) => Number(/at (\d+)/.exec(text)?.[1]));
}

/** The top of a long receipt, a middle that overlaps it, and its end. */
const TOP = receiptPage('FRESH MARKET', 'Milk 1.50', 'Bread 1.20', 'Eggs 3.00');
const MIDDLE = receiptPage('Bread 1.20', 'Eggs 3.00', 'Cheese 4.50');
const END = receiptPage('Eggs 3.00', 'Cheese 4.50', 'Butter 2.00', 'Total 12.20');

describe('entry', () => {
  it('offers the guided camera beside the existing inputs, which stay', async () => {
    renderAt('/group/scan');
    expect(await screen.findByRole('button', { name: en.common.scanWithCamera })).toBeVisible();
    expect(screen.getByRole('button', { name: cap.take })).toBeVisible();
    expect(screen.getByRole('button', { name: en.scan.pdf.choose })).toBeVisible();
    // The camera input is hidden behind "Take a photo" and shares its name.
    expect(screen.getByTestId('scan-camera-input')).toHaveAttribute('capture', 'environment');
  });

  it('says so and keeps the inputs when the browser has no camera access', async () => {
    camera.present = false;
    renderAt('/group/scan');
    expect(await screen.findByText(cap.cameraMissing)).toBeVisible();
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
      renderAt('/group/scan');
      await userEvent.click(await screen.findByRole('button', { name: en.common.scanWithCamera }));
      expect(await screen.findByRole('alert')).toHaveTextContent(text);
      expect(screen.getByRole('heading', { level: 1, name: en.scan.capture.title })).toBeVisible();
      expect(screen.getByRole('button', { name: cap.take })).toBeVisible();
      expect(screen.getByRole('button', { name: en.scan.pdf.choose })).toBeVisible();
    },
  );
});

describe('guided capture for the server scan', () => {
  it('sends its stills to the server as ordinary photos, and counts to the server limit', async () => {
    scanServer.reset({ ...HOSTED, max_photos: 5 });
    scanServer.reads(gbpDraft());
    renderAt('/group/scan');
    await readOnServerOnly();
    expect(screen.getByText(cap.cameraHint)).toBeVisible();
    await openCamera();
    await taken(1);
    expect(screen.getByText(c.count(1, 5))).toBeVisible();
    await panTo(0, 290);
    await taken(2);
    expect(screen.getByText(c.count(2, 5))).toBeVisible();
    await done();
    await read();
    // The stills, top first, as the camera took them.
    expect(scanServer.received.map((r) => r.photos)).toEqual([['still 1 at 0', 'still 2 at 290']]);
    expect(deviceOcr.pictures).toBe(0);
  });
});

describe('guided capture', () => {
  it('takes the first photo by itself, guides down the receipt, warns when the overlap is lost, and reads the photos as one receipt', async () => {
    deviceOcr.reads(TOP, MIDDLE, END);
    renderAt('/group/scan');
    await openCamera();
    // Photo 1 at the top, taken by itself.
    await taken(1);
    expect(screen.getByText(c.count(1, 12))).toBeVisible();
    await until(() => guidance(c.guidance.pan));

    // Down to about a third overlap: photo 2.
    await panTo(0, 290);
    await taken(2);

    // Too far in one move: the overlap is lost.
    camera.moveTo(290 + FRAME_HEIGHT - 20);
    await until(() => guidance(c.guidance.lost));
    // The last photo shows, to find its bottom line again.
    const last = screen.getByText(c.lastPiece).closest('figure') as HTMLElement;
    expect(within(last).getByRole('img', { name: c.thumbAlt(2) })).toBeVisible();
    // No photo is taken blindly.
    expect(camera.stills).toBe(2);

    // Back up a little: photo 3.
    await panTo(290 + FRAME_HEIGHT - 20, 290 + 285);
    await taken(3);
    expect(
      within(screen.getByRole('list', { name: c.stripLabel })).getAllByRole('listitem'),
    ).toHaveLength(3);

    // Done: the camera stops, and the check shows the photos.
    await done();
    expect(camera.stopped).toBe(camera.opened);
    expect(checkPhotos()).toHaveLength(3);

    await read();
    expect(deviceOcr.pictures).toBe(3);
    expect(screen.getByRole('region', { name: /^3 photos/ })).toBeVisible();
    expect(itemRowNames().map((n) => n.split(' ')[0])).toEqual([
      'Milk',
      'Bread',
      'Eggs',
      'Cheese',
      'Butter',
    ]);
  });

  it('takes a photo anyway once the place has been lost for a while', async () => {
    renderAt('/group/scan');
    await openCamera();
    await taken(1);
    await panTo(0, 290);
    await taken(2);
    camera.moveTo(290 + FRAME_HEIGHT - 20);
    const lostAt = performance.now();
    await taken(3);
    expect(performance.now() - lostAt).toBeGreaterThanOrEqual(LOST_CAPTURE_MS);
  });

  it('reads one camera photo the single photo way, with no joining', async () => {
    deviceOcr.reads(TEA_ROOM);
    renderAt('/group/scan');
    await openCamera();
    await taken(1);
    await done();
    await read();
    expect(itemRowNames()).toEqual(['Tea ×2 5.00', 'Cake 2.00']);
    expect(screen.queryByRole('region', { name: /\d photos?, \d+ items/ })).toBeNull();
  });

  it('takes no photo by itself with auto capture off; the shutter always works', async () => {
    renderAt('/group/scan');
    await openCamera();
    tap(screen.getByRole('checkbox', { name: c.auto }));
    await until(() => guidance(c.manual));
    // Long enough for several automatic photos.
    await tick(3_000);
    expect(camera.stills).toBe(0);
    tap(screen.getByRole('button', { name: c.shutter }));
    await taken(1);
    expect(camera.stills).toBe(1);
  });

  it('retakes one photo from the check, in place', async () => {
    renderAt('/group/scan');
    await openCamera();
    await taken(1);
    await panTo(0, 290);
    await taken(2);
    await done();
    expect(await checkPhotoRows()).toEqual([0, 290]);
    tap(screen.getByRole('button', { name: c.review.retake(2) }));
    await until(() => screen.getByText(c.retaking(2)));
    await panTo(290, 250);
    await until(() => screen.getByRole('heading', { level: 1, name: c.review.title }));
    expect(await checkPhotoRows()).toEqual([0, 250]);
    // Remove works too.
    tap(screen.getByRole('button', { name: c.review.remove(1) }));
    expect(await checkPhotoRows()).toEqual([250]);
  });

  it('turns the camera light on and off when the camera has one', async () => {
    camera.hasTorch = true;
    renderAt('/group/scan');
    await openCamera();
    await until(() => screen.getByRole('button', { name: c.torch }));
    const torch = screen.getByRole('button', { name: c.torch });
    expect(torch).toHaveAttribute('aria-pressed', 'false');
    tap(torch);
    await until(() => expect(torch).toHaveAttribute('aria-pressed', 'true'));
    tap(torch);
    await until(() => expect(torch).toHaveAttribute('aria-pressed', 'false'));
    expect(camera.torchCalls).toEqual([true, false]);
  });

  it('has labelled controls reachable by keyboard', async () => {
    renderAt('/group/scan');
    await openCamera('sweep');
    expect(screen.getByRole('button', { name: c.sweep.start })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: c.details.toggle })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    tap(screen.getByRole('radio', { name: c.modes.photos }));
    for (const name of [c.shutter, en.common.done]) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
    expect(screen.getByRole('checkbox', { name: c.auto })).toBeChecked();
    expect(screen.getByRole('button', { name: c.back })).toBeInTheDocument();
    vi.useRealTimers();
    await userEvent.tab();
    expect(document.activeElement?.tagName).toMatch(/BUTTON|INPUT|A/);
  });
});

// The sweeps run about 4 s of camera time with the real guidance on every frame: slow under
// coverage, so they get a longer budget.
describe('sweep', () => {
  /** The receipt the fake camera shows is 1600 rows tall. */
  const BOTTOM = 1600 - FRAME_HEIGHT;

  async function startSweep() {
    await openCamera('sweep');
    await until(() => guidance(c.sweep.ready));
    tap(screen.getByRole('button', { name: c.sweep.start }));
  }

  it('records a sweep down the receipt and reads the chosen frames', async () => {
    renderAt('/group/scan');
    await startSweep();
    await until(() => guidance(c.sweep.going));
    // Down the whole receipt, steadily.
    await panTo(0, BOTTOM);
    expect(screen.getByText(/pieces? kept/)).toBeVisible();
    await done();
    const rows = await checkPhotoRows();
    // About a third in common between neighbours: 1180 rows of travel on 420-row pictures.
    expect(rows.length).toBeGreaterThanOrEqual(4);
    expect(rows.length).toBeLessThanOrEqual(7);
    expect(rows).toEqual([...rows].sort((a, b) => a - b));
    // Every held frame is let go; no still came from the photo button.
    expect(camera.heldOpen).toBe(0);
    expect(camera.stills).toBe(0);
    tap(screen.getByRole('button', { name: c.review.read }));
    await until(() => expect(deviceOcr.pictures).toBe(rows.length));
  }, 60_000);

  it('keeps the bottom of the receipt when the sweep ends by itself on the newest frame', async () => {
    // A copy of a frame takes a moment, as on a phone: the sweep ends on the look that kept the
    // bottom frame, before its copy is made.
    camera.holdDelayMs = 30;
    renderAt('/group/scan');
    await startSweep();
    await panTo(0, BOTTOM);
    // Held still at the bottom: the sweep ends by itself.
    await until(() => screen.getByRole('heading', { level: 1, name: c.review.title }), 10_000);
    const rows = await checkPhotoRows();
    expect(rows).toEqual([...rows].sort((a, b) => a - b));
    expect(rows[0]).toBeLessThanOrEqual(30);
    expect(rows.at(-1)).toBe(BOTTOM);
    expect(camera.heldOpen).toBe(0);
  }, 60_000);

  it('goes to photos and says why when the phone looks too slowly', async () => {
    camera.frameDelayMs = 400;
    renderAt('/group/scan');
    await startSweep();
    await until(() => screen.getByText(c.sweep.slow), 8_000);
    expect(screen.getByRole('radio', { name: c.modes.photos })).toBeChecked();
    expect(screen.getByRole('button', { name: c.shutter })).toBeVisible();
    await until(() => expect(camera.heldOpen).toBe(0));
  });
});

describe('camera details', () => {
  /** The panel the "Details" button opens. */
  const panel = () => {
    const toggle = screen.getByRole('button', { name: c.details.toggle });
    return document.getElementById(toggle.getAttribute('aria-controls') ?? '');
  };
  /** The value beside a label in the panel. */
  const number = (key: keyof typeof c.details.labels) =>
    within(panel() as HTMLElement).getByText(c.details.labels[key]).nextElementSibling;

  it('are off by default, show the live numbers, and copy a short text without pictures', async () => {
    let copied = '';
    const writeText = (text: string) => {
      copied = text;
      return Promise.resolve();
    };
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderAt('/group/scan');
    await openCamera();
    expect(panel()).toBeNull();
    tap(screen.getByRole('button', { name: c.details.toggle }));
    await until(() => expect(number('fps')).toBeVisible());
    expect(number('stream')).toHaveTextContent('1080x1440');
    expect(number('analysis')).toHaveTextContent('320x420');
    expect(number('sharpBase')).toBeVisible();
    tap(within(panel() as HTMLElement).getByRole('button', { name: c.details.copy }));
    await until(() =>
      within(panel() as HTMLElement).getByText(c.details.copied, { selector: '[role=status]' }),
    );
    expect(copied).toMatch(/^Receipt camera numbers\n/);
    expect(copied).toMatch(/sharpness: [\d.]+ to [\d.]+, mean/);
    expect(copied).toMatch(/stream: 1080x1440/);
    expect(copied).not.toMatch(/blob|data:|still|held at/);
    expect(copied.split('\n').length).toBeLessThan(30);
  });

  it('warns when the camera picture is small', async () => {
    camera.streamWidth = 480;
    camera.streamHeight = 640;
    renderAt('/group/scan');
    await openCamera();
    await until(() => expect(screen.getByText(c.lowResolution)).toBeVisible());
  });
});

describe('the camera turns off', () => {
  it('on cancel, on leaving the route, and while the tab is hidden', async () => {
    const router = renderAt('/group/scan');
    await openCamera();
    await until(() => expect(camera.opened).toBe(1));
    // Hidden tab: off. Visible again: on.
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(camera.stopped).toBe(1);
    expect(guidance(c.paused)).toBeVisible();
    hidden.mockReturnValue(false);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await until(() => expect(camera.opened).toBe(2));
    hidden.mockRestore();

    // Cancel: off, back on the capture view.
    tap(screen.getByRole('button', { name: c.back }));
    await until(() => screen.getByRole('heading', { level: 1, name: en.scan.capture.title }));
    expect(camera.stopped).toBe(2);

    // Again, then leave the route.
    vi.useRealTimers();
    await openCamera();
    await until(() => expect(camera.opened).toBe(3));
    await act(async () => {
      await router.navigate('/group/add');
    });
    await until(() => expect(camera.stopped).toBe(3));
  });
});
