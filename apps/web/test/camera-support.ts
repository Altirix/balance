import type { RgbaFrame } from '@balance/receipt-reader';
import { act } from '@testing-library/react';
import { vi } from 'vitest';
import type { CameraSession, CameraSource } from '../src/features/scan/camera/source';
import { CameraError, type CameraErrorCode } from '../src/features/scan/camera/source';

/*
 * A fake camera for the screen tests: no MediaStream, no canvas. It shows a drawn receipt (a dark
 * table, a long sheet, rows of dark bars of different lengths) and the test moves it with
 * `moveTo`, as a member moves the phone down the receipt.
 */

/** Size of the fake camera picture. */
const FRAME_WIDTH = 320;
export const FRAME_HEIGHT = 420;

/** A small deterministic sequence, so the print is the same in every run. */
function sequence(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** A tall drawn receipt, 320 pixels wide. */
function receiptScene(height = 1600): RgbaFrame {
  const width = FRAME_WIDTH;
  const next = sequence(11);
  const pitch = 12;
  const words: [number, number][][] = [];
  for (let r = 0; r * pitch < height; r += 1) {
    const row: [number, number][] = [];
    let x = 50;
    const count = 1 + Math.floor(next() * 4);
    for (let w = 0; w < count && x < 190; w += 1) {
      const len = 10 + Math.floor(next() * 40);
      row.push([x, Math.min(200, x + len)]);
      x += len + 8;
    }
    if (next() > 0.3) row.push([230 - Math.floor(next() * 20), 268]);
    words.push(row);
  }
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const inBar = y % pitch < 5 && y > 20 && y < height - 20;
    const row = words[Math.floor(y / pitch)] ?? [];
    for (let x = 0; x < width; x += 1) {
      let c = [60, 55, 50];
      if (x >= 40 && x < 280) {
        c = [235, 232, 228];
        if (inBar && row.some(([a, b]) => x >= a && x < b)) c = [25, 25, 25];
      }
      const i = (y * width + x) * 4;
      data[i] = c[0] ?? 0;
      data[i + 1] = c[1] ?? 0;
      data[i + 2] = c[2] ?? 0;
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

export interface FakeCamera extends CameraSource {
  /** Moves the view down the receipt to row `y`. */
  moveTo(y: number): void;
  /** Sessions opened so far, and how many were stopped. */
  opened: number;
  stopped: number;
  /** Stills handed out so far. */
  stills: number;
  /** Torch calls. */
  torchCalls: boolean[];
  /** Make the next `open` fail with this code. */
  failWith: CameraErrorCode | null;
  /** Whether `available` says yes. */
  present: boolean;
  /** Whether the session has a torch. */
  hasTorch: boolean;
  /** Frames held (for a sweep or the sharpest recent look), and how many are still open. */
  held: number;
  heldOpen: number;
  /** Stills made from held frames. */
  heldStills: number;
  /** Milliseconds between frames, or null for what the screen asks. */
  frameDelayMs: number | null;
  /** Milliseconds a held copy of a frame takes, as a copy of a large frame does on a phone. */
  holdDelayMs: number;
  /** The stream size the session reports. */
  streamWidth: number;
  streamHeight: number;
}

/** A fake camera over a drawn receipt. */
export function fakeCamera(scene: RgbaFrame = receiptScene()): FakeCamera {
  let y = 0;
  const frame = (): RgbaFrame => {
    const start = y * scene.width * 4;
    const end = start + FRAME_HEIGHT * scene.width * 4;
    return {
      width: scene.width,
      height: FRAME_HEIGHT,
      data: (scene.data as Uint8ClampedArray).subarray(start, end),
    };
  };
  const camera: FakeCamera = {
    opened: 0,
    stopped: 0,
    stills: 0,
    torchCalls: [],
    failWith: null,
    present: true,
    hasTorch: false,
    held: 0,
    heldOpen: 0,
    heldStills: 0,
    frameDelayMs: null,
    holdDelayMs: 0,
    streamWidth: 1080,
    streamHeight: 1440,
    moveTo(next) {
      y = Math.max(0, Math.min(scene.height - FRAME_HEIGHT, Math.round(next)));
    },
    available() {
      return camera.present;
    },
    open() {
      if (camera.failWith !== null) {
        const code = camera.failWith;
        return Promise.reject(new CameraError(code));
      }
      camera.opened += 1;
      let stopped = false;
      const session: CameraSession = {
        attach() {},
        readFrame: () => (stopped ? null : frame()),
        readDetail: () => null,
        takeStill: () => {
          camera.stills += 1;
          return Promise.resolve(
            new Blob([`still ${camera.stills} at ${y}`], { type: 'image/jpeg' }),
          );
        },
        takePreview: () => Promise.resolve(new Blob([`preview at ${y}`], { type: 'image/jpeg' })),
        holdFrame: () => {
          if (stopped) return Promise.resolve(null);
          camera.held += 1;
          camera.heldOpen += 1;
          const at = y;
          let closed = false;
          const frame = {
            // The type names the row the still shows, so a test can tell where it is.
            still: () => {
              camera.heldStills += 1;
              return Promise.resolve(new Blob([`held at ${at}`], { type: `image/jpeg;row=${at}` }));
            },
            preview: () => Promise.resolve(new Blob([`preview at ${at}`], { type: 'image/jpeg' })),
            close: () => {
              if (closed) return;
              closed = true;
              camera.heldOpen -= 1;
            },
          };
          return new Promise((resolve) => setTimeout(() => resolve(frame), camera.holdDelayMs));
        },
        onFrame: (callback, fallbackMs) => {
          const timer = setTimeout(callback, camera.frameDelayMs ?? fallbackMs);
          return () => clearTimeout(timer);
        },
        settings: () => ({
          width: camera.streamWidth,
          height: camera.streamHeight,
          focus: 'continuous',
          exposure: false,
          frameCallback: false,
        }),
        torch: camera.hasTorch,
        setTorch: (on) => {
          camera.torchCalls.push(on);
          return Promise.resolve();
        },
        stop() {
          if (stopped) return;
          stopped = true;
          camera.stopped += 1;
        },
      };
      return Promise.resolve(session);
    },
  };
  return camera;
}

/*
 * The camera's clock. The screen looks at a frame when the session calls back, and times its
 * automatic photo, its "lost" photo and a slow sweep by `performance.now()`. With this clock all
 * of those move only when the test moves time, so a slow machine never takes a photo mid-step.
 */

/** Hands timers and the clock to the test. Undo with `vi.useRealTimers()`. */
export function stopCameraClock(): void {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] });
}

/** Lets `ms` of camera time pass: frames are looked at and timers run. */
export async function tick(ms: number): Promise<void> {
  await act(() => vi.advanceTimersByTimeAsync(ms));
}

/** One look of the camera at the screen's pace. */
const LOOK_MS = 50;

/**
 * Lets camera time pass, a look at a time, until `check` holds; then once more to throw its
 * error when `limitMs` of camera time has gone by.
 */
export async function until(check: () => void, limitMs = 5_000): Promise<void> {
  for (let spent = 0; spent < limitMs; spent += LOOK_MS) {
    try {
      check();
      return;
    } catch {
      await tick(LOOK_MS);
    }
  }
  check();
}
