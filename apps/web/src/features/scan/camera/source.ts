import type { RgbaFrame } from '@balance/core';

/*
 * The camera behind a small interface (02 Architecture 13.3), so the screen does not care where
 * the pictures come from. The browser camera is in browser.ts. The tests give a fake one that
 * hands out drawn pictures. Nothing here sends a picture anywhere or stores one.
 */

/** Why the camera could not start. */
export type CameraErrorCode =
  /** The browser has no camera access here (no `getUserMedia`, or not a secure page). */
  | 'missing'
  /** The member or the browser refused access. */
  | 'refused'
  /** There is no camera, it is busy, or it failed. */
  | 'failed';

export class CameraError extends Error {
  readonly code: CameraErrorCode;

  constructor(code: CameraErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'CameraError';
    this.code = code;
  }
}

/** A copy of the live picture at full size, held until it is closed. */
export interface HeldFrame {
  /** The picture as a JPEG at full size. Rejects when it cannot make one. */
  still(): Promise<Blob>;
  /** A small picture `width` pixels wide, for the strip and the joined preview, or null. */
  preview(width: number): Promise<Blob | null>;
  /** Lets the picture memory go. Safe to call twice. */
  close(): void;
}

/** What the camera gives, as it reports it: the stream size and the features it has. */
export interface StreamSettings {
  /** Pixels across and down of the live picture (0 before the first picture). */
  readonly width: number;
  readonly height: number;
  /** The focus mode in use, or null when the camera does not say. */
  readonly focus: string | null;
  /** True when the camera lets the exposure time be read or set. */
  readonly exposure: boolean;
  /** True when the browser calls back on each new video frame (`requestVideoFrameCallback`). */
  readonly frameCallback: boolean;
}

/** An open camera. Every method is safe to call after `stop`: it does nothing then. */
export interface CameraSession {
  /** Shows the live picture in this video element (and reads the pictures from it). */
  attach(video: HTMLVideoElement | null): void;
  /** The live picture about `width` pixels wide, or null while there is none yet. */
  readFrame(width: number): RgbaFrame | null;
  /** A square of `side` pixels at full size from the middle of the picture, or null. */
  readDetail(side: number): RgbaFrame | null;
  /** A still at the best size the camera gives. Rejects when it cannot make one. */
  takeStill(): Promise<Blob>;
  /** A small picture of the live view `width` pixels wide, for the preview, or null. */
  takePreview(width: number): Promise<Blob | null>;
  /** A copy of the live picture at full size, or null while there is none. Cheap: no encoding. */
  holdFrame(): Promise<HeldFrame | null>;
  /**
   * Calls `callback` once, on the next new video frame where the browser says when one comes,
   * else after `fallbackMs`. Returns a function that cancels it.
   */
  onFrame(callback: () => void, fallbackMs: number): () => void;
  settings(): StreamSettings;
  /** True when the camera has a light that can stay on. */
  readonly torch: boolean;
  setTorch(on: boolean): Promise<void>;
  /** Stops every track. The camera light of the phone goes off. */
  stop(): void;
}

/** Where cameras come from. */
export interface CameraSource {
  /** False when this browser cannot use the camera from a page at all. */
  available(): boolean;
  /** Opens the back camera. Rejects with a `CameraError`. */
  open(): Promise<CameraSession>;
}
