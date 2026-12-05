import type { RgbaFrame } from '@balance/core';
import {
  CAMERA_IDEAL_HEIGHT,
  CAMERA_IDEAL_WIDTH,
  PREVIEW_JPEG_QUALITY,
  STILL_JPEG_QUALITY,
} from './config';
import { CameraError, type CameraSession, type CameraSource } from './source';

/*
 * The camera of the browser (02 Architecture 13.3): `getUserMedia` with the back camera at the
 * largest size it gives, the live picture read through a canvas, and stills from
 * `ImageCapture.takePhoto` where the browser has it (Chrome on Android), else
 * `ImageCapture.grabFrame`, else the video drawn on a canvas (Safari on iOS). The pictures stay in
 * memory. Nothing is sent or stored.
 */

/** The part of `ImageCapture` used here. Not in every browser, and not in the DOM types. */
interface ImageCaptureLike {
  takePhoto(): Promise<Blob>;
  grabFrame?(): Promise<ImageBitmap>;
}
type ImageCaptureConstructor = new (track: MediaStreamTrack) => ImageCaptureLike;

/** Capabilities that the DOM types do not list. */
interface ExtraCapabilities {
  torch?: boolean;
  focusMode?: string[];
}

function constraints(): MediaStreamConstraints[] {
  return [
    {
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: CAMERA_IDEAL_WIDTH },
        height: { ideal: CAMERA_IDEAL_HEIGHT },
      },
    },
    { audio: false, video: { facingMode: { ideal: 'environment' } } },
    { audio: false, video: true },
  ];
}

const refused = (error: unknown): boolean =>
  error instanceof DOMException &&
  (error.name === 'NotAllowedError' || error.name === 'SecurityError');

function canvas(): { el: HTMLCanvasElement; ctx: CanvasRenderingContext2D | null } {
  const el = document.createElement('canvas');
  return { el, ctx: el.getContext('2d', { willReadFrequently: true }) };
}

function toBlob(el: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => el.toBlob(resolve, 'image/jpeg', quality));
}

function session(stream: MediaStream): CameraSession {
  const track = stream.getVideoTracks()[0] ?? null;
  const Capture = (globalThis as { ImageCapture?: ImageCaptureConstructor }).ImageCapture;
  let capture: ImageCaptureLike | null = null;
  try {
    capture = track !== null && Capture !== undefined ? new Capture(track) : null;
  } catch {
    capture = null;
  }
  const caps: ExtraCapabilities =
    track !== null && typeof track.getCapabilities === 'function'
      ? (track.getCapabilities() as ExtraCapabilities)
      : {};
  if (track !== null && caps.focusMode?.includes('continuous') === true) {
    // A receipt is close: keep the focus moving. Ignored where not supported.
    void track
      .applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] })
      .catch(() => undefined);
  }
  let video: HTMLVideoElement | null = null;
  let stopped = false;
  // Reused for every look, so the loop makes no new canvas.
  const small = canvas();
  const detail = canvas();

  const ready = (): HTMLVideoElement | null =>
    !stopped && video !== null && video.readyState >= 2 && video.videoWidth > 0 ? video : null;

  const draw = (
    target: { el: HTMLCanvasElement; ctx: CanvasRenderingContext2D | null },
    v: HTMLVideoElement,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    w: number,
    h: number,
  ): RgbaFrame | null => {
    const { el, ctx } = target;
    if (ctx === null) return null;
    if (el.width !== w) el.width = w;
    if (el.height !== h) el.height = h;
    ctx.drawImage(v, sx, sy, sw, sh, 0, 0, w, h);
    const pixels = ctx.getImageData(0, 0, w, h);
    return { width: w, height: h, data: pixels.data };
  };

  return {
    attach(el) {
      if (video !== null && video !== el) video.srcObject = null;
      video = el;
      if (el === null || stopped) return;
      el.muted = true;
      el.playsInline = true;
      el.srcObject = stream;
      void el.play().catch(() => undefined);
    },
    readFrame(width) {
      const v = ready();
      if (v === null) return null;
      const w = Math.min(width, v.videoWidth);
      const h = Math.max(1, Math.round((w * v.videoHeight) / v.videoWidth));
      return draw(small, v, 0, 0, v.videoWidth, v.videoHeight, w, h);
    },
    readDetail(side) {
      const v = ready();
      if (v === null) return null;
      const s = Math.min(side, v.videoWidth, v.videoHeight);
      const sx = Math.floor((v.videoWidth - s) / 2);
      const sy = Math.floor((v.videoHeight - s) / 2);
      return draw(detail, v, sx, sy, s, s, s, s);
    },
    async takeStill() {
      if (stopped) throw new CameraError('failed', 'stopped');
      if (capture !== null) {
        try {
          return await capture.takePhoto();
        } catch {
          // Some cameras refuse a photo while streaming: grab a frame instead.
        }
        if (typeof capture.grabFrame === 'function') {
          try {
            const bitmap = await capture.grabFrame();
            const c = document.createElement('canvas');
            try {
              c.width = bitmap.width;
              c.height = bitmap.height;
              c.getContext('2d')?.drawImage(bitmap, 0, 0);
              const blob = await toBlob(c, STILL_JPEG_QUALITY);
              if (blob !== null) return blob;
            } finally {
              bitmap.close();
              c.width = 0;
              c.height = 0;
            }
          } catch {
            // The video itself is the last way.
          }
        }
      }
      const v = ready();
      if (v === null) throw new CameraError('failed', 'no picture');
      const c = document.createElement('canvas');
      try {
        c.width = v.videoWidth;
        c.height = v.videoHeight;
        c.getContext('2d')?.drawImage(v, 0, 0);
        const blob = await toBlob(c, STILL_JPEG_QUALITY);
        if (blob === null) throw new CameraError('failed', 'no still');
        return blob;
      } finally {
        c.width = 0;
        c.height = 0;
      }
    },
    async takePreview(width) {
      const v = ready();
      if (v === null) return null;
      const c = document.createElement('canvas');
      try {
        c.width = Math.min(width, v.videoWidth);
        c.height = Math.max(1, Math.round((c.width * v.videoHeight) / v.videoWidth));
        c.getContext('2d')?.drawImage(v, 0, 0, c.width, c.height);
        return await toBlob(c, PREVIEW_JPEG_QUALITY);
      } finally {
        c.width = 0;
        c.height = 0;
      }
    },
    torch: caps.torch === true,
    async setTorch(on) {
      if (stopped || track === null || caps.torch !== true) return;
      await track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });
    },
    stop() {
      if (stopped) return;
      stopped = true;
      for (const t of stream.getTracks()) t.stop();
      if (video !== null) video.srcObject = null;
      video = null;
      capture = null;
      for (const c of [small, detail]) {
        c.el.width = 0;
        c.el.height = 0;
      }
    },
  };
}

/** The camera of this browser. */
export const browserCamera: CameraSource = {
  available() {
    return (
      typeof navigator !== 'undefined' &&
      typeof navigator.mediaDevices?.getUserMedia === 'function' &&
      (typeof window === 'undefined' || window.isSecureContext !== false)
    );
  },
  async open() {
    if (!this.available()) throw new CameraError('missing');
    let last: unknown = null;
    for (const c of constraints()) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia(c);
        return session(stream);
      } catch (error) {
        if (refused(error)) throw new CameraError('refused', String(error));
        last = error;
      }
    }
    throw new CameraError('failed', String(last));
  },
};
