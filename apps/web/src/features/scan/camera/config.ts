/*
 * Settings of the guided receipt camera in the app (02 Architecture 13.3): the camera stream and
 * the pictures it makes. The thresholds of the guidance itself are in core
 * (`packages/core/src/receipt/capture/config.ts`). None of these was tried on a real phone.
 */

export {
  ANALYSIS_INTERVAL_MS,
  ANALYSIS_WIDTH,
  DETAIL_SIDE,
  GUIDANCE_STABLE_LOOKS,
  PREVIEW_DEFAULT_ADVANCE,
} from '@balance/core';

/** The camera is asked for this size (4K). A browser gives the nearest it can. */
export const CAMERA_IDEAL_WIDTH = 3_840;
export const CAMERA_IDEAL_HEIGHT = 2_160;

/** JPEG quality of a still made from the video, when the browser cannot take a photo itself. */
export const STILL_JPEG_QUALITY = 0.92;

/** Width in pixels of the small picture of each photo, for the strip and the joined preview. */
export const PREVIEW_WIDTH = 360;
/** JPEG quality of those small pictures. */
export const PREVIEW_JPEG_QUALITY = 0.8;

/** Milliseconds the screen shows that a photo was just taken. */
export const SHUTTER_FLASH_MS = 400;

/**
 * Least milliseconds between two looks during a sweep. The sweep looks at every new video frame
 * where the browser says when one comes, up to about 20 a second: enough to follow a hand, and
 * the analysis of a small picture takes a few milliseconds.
 */
export const SWEEP_LOOK_MS = 50;
/**
 * Milliseconds of a sweep before its frame rate is judged against `SWEEP_MIN_FPS` (core): the
 * first looks of a camera are often slow.
 */
export const SWEEP_FPS_GRACE_MS = 1_500;
/** Milliseconds of the short vibration when a photo is taken, where the phone can vibrate. */
export const CAPTURE_VIBRATE_MS = 30;
/** Milliseconds over which the looks per second are measured for the details. */
export const FPS_WINDOW_MS = 2_000;
