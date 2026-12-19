import type { RgbaFrame } from '@balance/receipt-reader';
import {
  CAMERA_IDEAL_HEIGHT,
  CAMERA_IDEAL_WIDTH,
  PREVIEW_JPEG_QUALITY,
  STILL_JPEG_QUALITY,
} from './config';
import { canvasBlob, releaseCanvas } from '../canvas';
import {
  CameraError,
  type CameraSession,
  type CameraSource,
  type HeldFrame,
  type StreamSettings,
} from './source';

/*
 * The camera of the browser: `getUserMedia` with the back camera at the
 * largest size it gives, the live picture read through a canvas, and stills from
 * `ImageCapture.takePhoto` where the browser has it (Chrome on Android), else
 * `ImageCapture.grabFrame`, else the video drawn on a canvas (Safari on iOS). The pictures stay in
 * memory. Nothing is sent or stored.
 */

/** The part of `ImageCapture` used here. Not in every browser. */
interface ImageCaptureLike {
  takePhoto(): Promise<Blob>;
  grabFrame?(): Promise<ImageBitmap>;
}

/** Capabilities and settings of the track that the DOM types do not list. */
interface TrackExtras {
  torch: boolean;
  continuousFocus: boolean;
  exposure: boolean;
}

function trackExtras(track: MediaStreamTrack | null): TrackExtras {
  const caps: object =
    track !== null && typeof track.getCapabilities === 'function' ? track.getCapabilities() : {};
  return {
    torch: 'torch' in caps && caps.torch === true,
    continuousFocus:
      'focusMode' in caps && Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous'),
    exposure: 'exposureTime' in caps && caps.exposureTime !== undefined,
  };
}

/** The focus mode the track runs with, or null where the browser does not say. */
function focusModeOf(settings: object | undefined): string | null {
  return settings !== undefined && 'focusMode' in settings && typeof settings.focusMode === 'string'
    ? settings.focusMode
    : null;
}

/** A constraint that the DOM types do not list (focus mode, torch). */
const extraConstraint = (extra: Record<string, unknown>): MediaTrackConstraintSet =>
  Object.assign<MediaTrackConstraintSet, Record<string, unknown>>({}, extra);

/** `ImageCapture` of the track where the browser has it, else null. */
function imageCaptureOf(track: MediaStreamTrack | null): ImageCaptureLike | null {
  if (track === null || typeof globalThis.ImageCapture !== 'function') return null;
  try {
    return new globalThis.ImageCapture(track);
  } catch {
    return null;
  }
}

/** Whether the browser calls back on each new video frame (not in every browser). */
const hasFrameCallback = (v: HTMLVideoElement | null): v is HTMLVideoElement =>
  v !== null && typeof v.requestVideoFrameCallback === 'function';

type Size = { width: number; height: number };

const videoSize = (v: HTMLVideoElement): Size => ({ width: v.videoWidth, height: v.videoHeight });

/** The picture drawn `width` pixels wide (at most its own size) as a JPEG, or null. */
async function jpeg(
  source: CanvasImageSource,
  size: Size,
  width: number,
  quality: number,
): Promise<Blob | null> {
  const c = document.createElement('canvas');
  try {
    c.width = Math.max(1, Math.min(width, size.width));
    c.height = Math.max(1, Math.round((c.width * size.height) / size.width));
    c.getContext('2d')?.drawImage(source, 0, 0, c.width, c.height);
    return await canvasBlob(c, 'image/jpeg', quality);
  } finally {
    releaseCanvas(c);
  }
}

/** A full size JPEG of the picture. Rejects when none can be made. */
async function fullJpeg(source: CanvasImageSource, size: Size): Promise<Blob> {
  const blob = await jpeg(source, size, size.width, STILL_JPEG_QUALITY);
  if (blob === null) throw new CameraError('failed', 'no still');
  return blob;
}

/** A held picture: an `ImageBitmap` where the browser makes one from video, else a canvas. */
function heldFrame(source: ImageBitmap | HTMLCanvasElement): HeldFrame {
  let closed = false;
  return {
    async still() {
      if (closed) throw new CameraError('failed', 'no still');
      return fullJpeg(source, source);
    },
    preview: async (width) => (closed ? null : jpeg(source, source, width, PREVIEW_JPEG_QUALITY)),
    close() {
      if (closed) return;
      closed = true;
      if (source instanceof HTMLCanvasElement) releaseCanvas(source);
      else source.close();
    },
  };
}

/** Tried in order: the back camera at 4K, the back camera, any camera. */
const CONSTRAINTS: readonly MediaStreamConstraints[] = [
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

const refused = (error: unknown): boolean =>
  error instanceof DOMException &&
  (error.name === 'NotAllowedError' || error.name === 'SecurityError');

function canvas(): { el: HTMLCanvasElement; ctx: CanvasRenderingContext2D | null } {
  const el = document.createElement('canvas');
  return { el, ctx: el.getContext('2d', { willReadFrequently: true }) };
}

function session(stream: MediaStream): CameraSession {
  const track = stream.getVideoTracks()[0] ?? null;
  let capture = imageCaptureOf(track);
  const caps = trackExtras(track);
  if (track !== null && caps.continuousFocus) {
    // A receipt is close: keep the focus moving. Ignored where not supported.
    track
      .applyConstraints({ advanced: [extraConstraint({ focusMode: 'continuous' })] })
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
      el.play().catch(() => undefined);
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
            try {
              return await fullJpeg(bitmap, bitmap);
            } finally {
              bitmap.close();
            }
          } catch {
            // The video itself is the last way.
          }
        }
      }
      const v = ready();
      if (v === null) throw new CameraError('failed', 'no picture');
      return fullJpeg(v, videoSize(v));
    },
    async takePreview(width) {
      const v = ready();
      return v === null ? null : jpeg(v, videoSize(v), width, PREVIEW_JPEG_QUALITY);
    },
    async holdFrame() {
      const v = ready();
      if (v === null) return null;
      if (typeof createImageBitmap === 'function') {
        try {
          return heldFrame(await createImageBitmap(v));
        } catch {
          // Some browsers make no bitmap of a video: a canvas copy instead.
        }
      }
      const c = document.createElement('canvas');
      c.width = v.videoWidth;
      c.height = v.videoHeight;
      const ctx = c.getContext('2d');
      if (ctx === null) {
        releaseCanvas(c);
        return null;
      }
      ctx.drawImage(v, 0, 0);
      return heldFrame(c);
    },
    onFrame(callback, fallbackMs) {
      const v = video;
      if (stopped || !hasFrameCallback(v)) {
        const timer = setTimeout(callback, fallbackMs);
        return () => clearTimeout(timer);
      }
      let done = false;
      const cancel = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (typeof v.cancelVideoFrameCallback === 'function') v.cancelVideoFrameCallback(handle);
      };
      const once = () => {
        if (done) return;
        cancel();
        callback();
      };
      const handle = v.requestVideoFrameCallback(once);
      // A video that has no new frame (a paused stream) still gets a look now and then.
      const timer = setTimeout(once, fallbackMs * 4);
      return cancel;
    },
    settings(): StreamSettings {
      const s = typeof track?.getSettings === 'function' ? track.getSettings() : undefined;
      return {
        width: video?.videoWidth || s?.width || 0,
        height: video?.videoHeight || s?.height || 0,
        focus: focusModeOf(s),
        exposure: caps.exposure,
        frameCallback: hasFrameCallback(video),
      };
    },
    torch: caps.torch,
    async setTorch(on) {
      if (stopped || track === null || !caps.torch) return;
      await track.applyConstraints({ advanced: [extraConstraint({ torch: on })] });
    },
    stop() {
      if (stopped) return;
      stopped = true;
      for (const t of stream.getTracks()) t.stop();
      if (video !== null) video.srcObject = null;
      video = null;
      capture = null;
      for (const c of [small, detail]) releaseCanvas(c.el);
    },
  };
}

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
    for (const c of CONSTRAINTS) {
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
