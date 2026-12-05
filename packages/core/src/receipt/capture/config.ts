/*
 * Every threshold of the guided receipt camera in one place (02 Architecture 13.3). Pure numbers.
 *
 * None of these was measured on a phone. They were chosen on synthetic pictures and on the fake
 * camera of the end-to-end test, so each one is a first guess to tune on real devices. The
 * analysis runs on a small copy of the camera picture (`ANALYSIS_WIDTH` pixels wide), so a value
 * in pixels or rows is at that size.
 */

/** Width in pixels of the small copy of the camera picture that the guidance looks at. */
export const ANALYSIS_WIDTH = 320;
/** Milliseconds between two looks at the camera picture. */
export const ANALYSIS_INTERVAL_MS = 120;
/** Side in pixels of the full size square from the middle of the picture used for sharpness. */
export const DETAIL_SIDE = 256;

/** The paper must be at least this share of the picture width: else "Move closer". */
export const FILL_MIN = 0.5;
/** The paper may be at most this share of the picture width: else "Move back". */
export const FILL_MAX = 0.94;
/** An edge of the paper this close to a side of the picture (share of the width) touches it. */
export const SIDE_MARGIN = 0.02;

/**
 * Keystone: how much wider the paper is at one end of the picture than at the other, as a share
 * of its mean width. Above this the phone is tilted: "Hold the phone flat over the receipt".
 */
export const KEYSTONE_MAX = 0.14;
/** Angle in degrees between the paper and the picture. Above this: "Turn the phone". */
export const SKEW_MAX_DEGREES = 7;

/**
 * Sharpness: the variance of the Laplacian divided by the variance of the grey values, so the
 * light level does not change it. Below this the picture is blurred.
 */
export const SHARPNESS_MIN = 0.12;
/** Below this grey variance the square has no detail to judge, and counts as sharp. */
export const SHARPNESS_MIN_CONTRAST = 40;

/** Side in pixels of the tiny grey picture compared between two looks for motion. */
export const MOTION_THUMB_WIDTH = 64;
/** Mean grey difference (0 to 255) between two looks above which the phone is moving. */
export const MOTION_MAX = 3.5;

/** The cell of the light, glare, and cover maps, in pixels of the small picture. */
export const EXPOSURE_CELL = 8;
/** Brightest tenth of the picture below this grey level (0 to 255): "Too dark". */
export const DARK_LEVEL = 70;
/** A cell is a glare spot when its mean is at least this grey level... */
export const GLARE_LEVEL = 250;
/** ...and at least this much brighter than the paper around it. */
export const GLARE_MARGIN = 12;
/** Share of the paper in glare spots above which the member is told about glare. */
export const GLARE_MAX = 0.03;
/**
 * A cell of the paper is covered (a finger, a shadow, a phone) when the bright part of its
 * darkest colour channel is below this share of the paper level. Print leaves the paper between
 * the letters, so it does not count.
 */
export const COVER_RATIO = 0.62;
/** Share of the paper covered above which the member is told to move their fingers. */
export const COVER_MAX = 0.04;

/** Strips across the paper for the row profile that measures how far the phone moved. */
export const PROFILE_STRIPS = 8;
/** Share of the paper width left out at each side of the profile (edges, shadows). */
export const PROFILE_INSET = 0.06;
/** A travel match needs at least this correlation (0 to 1). */
export const TRAVEL_MIN_SCORE = 0.7;
/** A travel match needs at least this share of the picture height in common. */
export const TRAVEL_MIN_OVERLAP = 0.12;
/** Between two looks the phone moves at most this share of the picture height. */
export const TRAVEL_STEP_MAX = 0.3;
/** A travel near the last one wins unless a travel further away scores this much more. */
export const TRAVEL_GUESS_MARGIN = 0.08;
/** Below this variance per value (darkness squared) a profile is blank: nothing to match on. */
export const TRAVEL_MIN_VARIANCE = 1;
/** The phone may move up from the last photo by at most this share of the picture height. */
export const TRAVEL_BACK_MAX = 0.5;

/** The next photo is taken when at most this share of the last photo is still in view... */
export const CAPTURE_OVERLAP_MAX = 0.35;
/** ...and the overlap is the aim: the guidance says "Hold still" from here. */
export const CAPTURE_OVERLAP_AIM = 0.3;
/** Below this share in common the overlap is lost: "You moved too far, go back up a little". */
export const LOST_OVERLAP = 0.15;

/** The picture must be good for this long before the first photo is taken by itself. */
export const HOLD_FIRST_MS = 500;
/** The picture must be good for this long before a next photo is taken by itself. */
export const HOLD_NEXT_MS = 300;
/** A guidance message shows only after it stayed the same for this many looks. */
export const GUIDANCE_STABLE_LOOKS = 2;

/** Share of the height that a photo with no measured travel moves the next one in the preview. */
export const PREVIEW_DEFAULT_ADVANCE = 0.7;

/** The thresholds as one object, so a test or a device profile can change one of them. */
export interface CaptureConfig {
  readonly fillMin: number;
  readonly fillMax: number;
  readonly sideMargin: number;
  readonly keystoneMax: number;
  readonly skewMaxDegrees: number;
  readonly sharpnessMin: number;
  readonly sharpnessMinContrast: number;
  readonly motionThumbWidth: number;
  readonly motionMax: number;
  readonly exposureCell: number;
  readonly darkLevel: number;
  readonly glareLevel: number;
  readonly glareMargin: number;
  readonly glareMax: number;
  readonly coverRatio: number;
  readonly coverMax: number;
  readonly profileStrips: number;
  readonly profileInset: number;
  readonly travelMinScore: number;
  readonly travelMinOverlap: number;
  readonly travelStepMax: number;
  readonly travelGuessMargin: number;
  readonly travelMinVariance: number;
  readonly travelBackMax: number;
  readonly captureOverlapMax: number;
  readonly captureOverlapAim: number;
  readonly lostOverlap: number;
  readonly holdFirstMs: number;
  readonly holdNextMs: number;
}

export const CAPTURE_CONFIG: CaptureConfig = {
  fillMin: FILL_MIN,
  fillMax: FILL_MAX,
  sideMargin: SIDE_MARGIN,
  keystoneMax: KEYSTONE_MAX,
  skewMaxDegrees: SKEW_MAX_DEGREES,
  sharpnessMin: SHARPNESS_MIN,
  sharpnessMinContrast: SHARPNESS_MIN_CONTRAST,
  motionThumbWidth: MOTION_THUMB_WIDTH,
  motionMax: MOTION_MAX,
  exposureCell: EXPOSURE_CELL,
  darkLevel: DARK_LEVEL,
  glareLevel: GLARE_LEVEL,
  glareMargin: GLARE_MARGIN,
  glareMax: GLARE_MAX,
  coverRatio: COVER_RATIO,
  coverMax: COVER_MAX,
  profileStrips: PROFILE_STRIPS,
  profileInset: PROFILE_INSET,
  travelMinScore: TRAVEL_MIN_SCORE,
  travelMinOverlap: TRAVEL_MIN_OVERLAP,
  travelStepMax: TRAVEL_STEP_MAX,
  travelGuessMargin: TRAVEL_GUESS_MARGIN,
  travelMinVariance: TRAVEL_MIN_VARIANCE,
  travelBackMax: TRAVEL_BACK_MAX,
  captureOverlapMax: CAPTURE_OVERLAP_MAX,
  captureOverlapAim: CAPTURE_OVERLAP_AIM,
  lostOverlap: LOST_OVERLAP,
  holdFirstMs: HOLD_FIRST_MS,
  holdNextMs: HOLD_NEXT_MS,
};
