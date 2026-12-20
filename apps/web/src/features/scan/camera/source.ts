import type { RgbaFrame } from '@balance/receipt-reader';

// The camera behind a small interface: the browser camera is in browser.ts, the tests give a fake.

/** `missing`: no `getUserMedia`, or not a secure page. `failed`: no camera, busy, or failed. */
export type CameraErrorCode = 'missing' | 'refused' | 'failed';

export class CameraError extends Error {
  readonly code: CameraErrorCode;

  constructor(code: CameraErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'CameraError';
    this.code = code;
  }
}

/** A copy of the live picture at full size, held until it is closed (safe to close twice). */
export interface HeldFrame {
  still(): Promise<Blob>;
  preview(width: number): Promise<Blob | null>;
  close(): void;
}

export interface StreamSettings {
  /** 0 before the first picture. */
  readonly width: number;
  readonly height: number;
  readonly focus: string | null;
  readonly exposure: boolean;
  /** The browser calls back on each new video frame (`requestVideoFrameCallback`). */
  readonly frameCallback: boolean;
}

/** An open camera. Every method is safe to call after `stop`: it does nothing then. */
export interface CameraSession {
  attach(video: HTMLVideoElement | null): void;
  readFrame(width: number): RgbaFrame | null;
  readDetail(side: number): RgbaFrame | null;
  takeStill(): Promise<Blob>;
  takePreview(width: number): Promise<Blob | null>;
  /** Cheap: no encoding. */
  holdFrame(): Promise<HeldFrame | null>;
  /** Calls back once, on the next new video frame, else after `fallbackMs`. Returns a cancel. */
  onFrame(callback: () => void, fallbackMs: number): () => void;
  settings(): StreamSettings;
  readonly torch: boolean;
  setTorch(on: boolean): Promise<void>;
  stop(): void;
}

export interface CameraSource {
  available(): boolean;
  /** Opens the back camera. Rejects with a `CameraError`. */
  open(): Promise<CameraSession>;
}
