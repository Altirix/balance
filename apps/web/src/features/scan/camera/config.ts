// Settings of the guided receipt camera in the app. The guidance thresholds are in the receipt
// reader (`capture/config.ts`). None of these was tried on a real phone.

/** The camera is asked for 4K. A browser gives the nearest it can. */
export const CAMERA_IDEAL_WIDTH = 3_840;
export const CAMERA_IDEAL_HEIGHT = 2_160;

/** JPEG quality of a still made from the video, when the browser cannot take a photo itself. */
export const STILL_JPEG_QUALITY = 0.92;

/** The small picture of each photo, for the strip and the joined preview. */
export const PREVIEW_WIDTH = 360;
export const PREVIEW_JPEG_QUALITY = 0.8;

export const SHUTTER_FLASH_MS = 400;

/** Least milliseconds between two looks during a sweep: about 20 a second follows a hand. */
export const SWEEP_LOOK_MS = 50;
/** Before the sweep's frame rate is judged: the first looks of a camera are often slow. */
export const SWEEP_FPS_GRACE_MS = 1_500;
export const CAPTURE_VIBRATE_MS = 30;
/** Window over which the looks per second are measured for the details. */
export const FPS_WINDOW_MS = 2_000;
