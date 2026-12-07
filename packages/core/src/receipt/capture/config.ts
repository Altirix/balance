/*
 * Every threshold of the guided receipt camera in one place (02 Architecture 13.3). Pure numbers.
 *
 * None of these was measured on a phone. They were chosen on synthetic pictures and on the fake
 * camera of the end-to-end test, so each one is a first guess to tune on real devices. The
 * analysis runs on a small copy of the camera picture (`ANALYSIS_WIDTH` pixels wide), so a value
 * in pixels or rows is at that size.
 *
 * The first trigger used absolute numbers for sharpness and motion and needed every check good
 * for an unbroken hold. On a phone those numbers depend on the device, the light, and the
 * paper, and one noisy look broke the hold, so it could stay silent for ever. The trigger now
 * judges sharpness and motion against the session's own recent looks, counts a share of good
 * looks in a short window instead of an unbroken run, and lowers its bar step by step while the
 * paper stays in view, until it takes the sharpest recent look (trigger.ts). The numbers in the
 * "Details" panel of the camera screen are the ones to send back for tuning.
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
 * Sharpness is the variance of the Laplacian divided by the variance of the grey values, so the
 * light level does not change it; the trigger judges it against the session (`SHARP_RATIO`).
 * Below this grey variance the square has no detail to judge, and counts as sharp.
 */
export const SHARPNESS_MIN_CONTRAST = 40;

/** Side in pixels of the tiny grey picture compared between two looks for motion. */
export const MOTION_THUMB_WIDTH = 64;
/**
 * Mean grey difference (0 to 255) between two looks under which the phone is steady, whatever
 * the session's baseline (`STEADY_FACTOR`).
 */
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

/** A guidance message shows only after it stayed the same for this many looks. */
export const GUIDANCE_STABLE_LOOKS = 2;

/** Share of the height that a photo with no measured travel moves the next one in the preview. */
export const PREVIEW_DEFAULT_ADVANCE = 0.7;

// The tolerant trigger of the still mode (trigger.ts).

/**
 * Milliseconds of recent looks that make the session baseline of sharpness and motion. About
 * 25 looks at the target rate: long enough to know the device and the light, short enough to
 * follow a change of light.
 */
export const TRIGGER_WINDOW_MS = 3_000;
/**
 * The baseline sharpness is this quantile of the recent looks with paper: the sharp end of what
 * this phone gives here, not its best single look.
 */
export const SHARP_QUANTILE = 0.8;
/** A look is sharp when it reaches this share of the baseline (before any relaxation). */
export const SHARP_RATIO = 0.7;
/** Each relaxation step lowers that share by this much... */
export const SHARP_RATIO_STEP = 0.15;
/** ...down to this share. */
export const SHARP_RATIO_FLOOR = 0.3;
/**
 * Below this sharpness a look is never sharp, whatever the baseline: a picture with no detail at
 * all. Far under the synthetic pictures (0.3 and up) and the old absolute minimum (0.12).
 */
export const SHARPNESS_FLOOR = 0.02;
/** The baseline motion is this quantile of the recent motion: the calmer half of the session. */
export const STEADY_QUANTILE = 0.5;
/** A look is steady when its motion is at most this times the baseline (or `MOTION_MAX`)... */
export const STEADY_FACTOR = 1.5;
/** ...plus this much per relaxation step. */
export const STEADY_FACTOR_STEP = 0.75;
/**
 * The relative steadiness never lets more motion pass than this many times `MOTION_MAX` before
 * the last step: a session that starts with a fast scroll must not make that its calm. Four
 * times lets hand tremor through (about 6 to 12 in the trigger tests) but not a scroll (25 up).
 */
export const STEADY_CAP = 4;
/**
 * The hold: the share of good looks in the last `HOLD_WINDOW_MS` that takes the photo. A share,
 * not an unbroken run, so one noisy look does not start the hold again, and it does not depend
 * on the frame rate.
 */
export const HOLD_WINDOW_MS = 500;
export const HOLD_SHARE = 0.6;
/** Fewest looks in the hold window (a slow phone gives two or three looks in it). */
export const HOLD_MIN_LOOKS = 2;
/** After the paper has been in view this long with no photo, the bar starts to come down... */
export const RELAX_AFTER_MS = 1_500;
/** ...one step every this many milliseconds... */
export const RELAX_STEP_MS = 500;
/**
 * ...and at this many steps the sharpest recent look is taken whatever it is. So with paper in
 * view a photo comes at most `RELAX_AFTER_MS + RELAX_STEPS * RELAX_STEP_MS` (3 seconds) after
 * the last one.
 */
export const RELAX_STEPS = 3;
/** From this step on, a framing issue other than "no paper" no longer holds the photo back. */
export const RELAX_SOFT_STEP = 2;
/** The paper may drop out of view this long and still count as in view (one missed look). */
export const PAPER_GAP_MS = 400;
/** The sharpest look of this many recent milliseconds is the one a relaxed photo takes. */
export const BEST_WINDOW_MS = 1_500;
/** A look that is under this share of the best recent one takes the best one instead. */
export const BEST_SHARE = 0.85;
/** Fewest milliseconds between two automatic photos. */
export const MIN_GAP_MS = 700;
/**
 * With the overlap lost this long while the phone stays on paper, one photo is taken anyway and
 * marked "placed by reading": the merge places it by its lines.
 */
export const LOST_CAPTURE_MS = 2_500;

// The sweep (sweep.ts): a continuous pass down the receipt, frames kept as it goes.

/**
 * Travel bands, as a share of the picture height: the sharpest frame of each band is kept. A
 * fifth of a picture: five candidates per picture height, so the choice at the end can keep the
 * overlap near its aim and still pick sharp frames.
 */
export const SWEEP_BAND = 0.2;
/** While the travel is not known, one frame of each this many milliseconds is kept instead. */
export const SWEEP_UNSURE_EVERY_MS = 600;
/** Most frames kept during a sweep (each a compressed still): caps the memory, about 40 MB. */
export const SWEEP_MAX_KEPT = 30;
/** The overlap the chosen frames aim for between neighbours (a share of the picture height). */
export const SWEEP_OVERLAP = 0.35;
/** The smallest step between two chosen frames (they add too little below that). */
export const SWEEP_MIN_STEP = 0.15;
/**
 * The first chosen frame may lie this far below the highest one (picture heights): about one
 * row of print on a 420-row picture's 20 rows of text, so no row at the top is lost.
 */
export const SWEEP_TOP_SLACK = 0.02;
/** Among frames in reach, the farthest one at least this share as sharp as the best is chosen. */
export const SWEEP_SHARP_KEEP = 0.8;
/**
 * Picture heights per second above which the sweep says "a little slower". A first guess: at
 * half a picture a second, a phone's exposure indoors smears text by a few pixels.
 */
export const SWEEP_MAX_SPEED = 0.45;
/** Share of blurred looks in the last second above which the sweep says "a little slower". */
export const SWEEP_BLUR_SHARE = 0.6;
/** The sweep ends by itself when the paper is gone this long, after some travel... */
export const SWEEP_END_NO_PAPER_MS = 1_000;
/** ...or when the phone stays still this long after at least a picture height of travel. */
export const SWEEP_END_STILL_MS = 3_000;
/** Picture heights per second under which the phone counts as still for the end of a sweep. */
export const SWEEP_STILL_SPEED = 0.03;
/**
 * Fewest looks per second for a sweep. Below it the steps between looks are too long to follow
 * the travel, and the camera goes back to single photos, and says why.
 */
export const SWEEP_MIN_FPS = 4;
/**
 * The camera picture should be at least this many pixels across (the short side). The reader
 * makes the paper 900 pixels wide (`STRAIGHT_PAPER_WIDTH`); the paper fills about seven tenths
 * of the width, so below about 960 the print is enlarged and loses detail. Below it the screen
 * says so and asks to hold the phone closer.
 */
export const MIN_STREAM_WIDTH = 960;

/** The thresholds as one object, so a test or a device profile can change one of them. */
export interface CaptureConfig {
  readonly fillMin: number;
  readonly fillMax: number;
  readonly sideMargin: number;
  readonly keystoneMax: number;
  readonly skewMaxDegrees: number;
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
  readonly triggerWindowMs: number;
  readonly sharpQuantile: number;
  readonly sharpRatio: number;
  readonly sharpRatioStep: number;
  readonly sharpRatioFloor: number;
  readonly sharpnessFloor: number;
  readonly steadyQuantile: number;
  readonly steadyFactor: number;
  readonly steadyFactorStep: number;
  readonly steadyCap: number;
  readonly holdWindowMs: number;
  readonly holdShare: number;
  readonly holdMinLooks: number;
  readonly relaxAfterMs: number;
  readonly relaxStepMs: number;
  readonly relaxSteps: number;
  readonly relaxSoftStep: number;
  readonly paperGapMs: number;
  readonly bestWindowMs: number;
  readonly bestShare: number;
  readonly minGapMs: number;
  readonly lostCaptureMs: number;
  readonly sweepBand: number;
  readonly sweepUnsureEveryMs: number;
  readonly sweepMaxKept: number;
  readonly sweepOverlap: number;
  readonly sweepMinStep: number;
  readonly sweepTopSlack: number;
  readonly sweepSharpKeep: number;
  readonly sweepMaxSpeed: number;
  readonly sweepBlurShare: number;
  readonly sweepEndNoPaperMs: number;
  readonly sweepEndStillMs: number;
  readonly sweepStillSpeed: number;
  readonly sweepMinFps: number;
  readonly minStreamWidth: number;
}

export const CAPTURE_CONFIG: CaptureConfig = {
  fillMin: FILL_MIN,
  fillMax: FILL_MAX,
  sideMargin: SIDE_MARGIN,
  keystoneMax: KEYSTONE_MAX,
  skewMaxDegrees: SKEW_MAX_DEGREES,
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
  triggerWindowMs: TRIGGER_WINDOW_MS,
  sharpQuantile: SHARP_QUANTILE,
  sharpRatio: SHARP_RATIO,
  sharpRatioStep: SHARP_RATIO_STEP,
  sharpRatioFloor: SHARP_RATIO_FLOOR,
  sharpnessFloor: SHARPNESS_FLOOR,
  steadyQuantile: STEADY_QUANTILE,
  steadyFactor: STEADY_FACTOR,
  steadyFactorStep: STEADY_FACTOR_STEP,
  steadyCap: STEADY_CAP,
  holdWindowMs: HOLD_WINDOW_MS,
  holdShare: HOLD_SHARE,
  holdMinLooks: HOLD_MIN_LOOKS,
  relaxAfterMs: RELAX_AFTER_MS,
  relaxStepMs: RELAX_STEP_MS,
  relaxSteps: RELAX_STEPS,
  relaxSoftStep: RELAX_SOFT_STEP,
  paperGapMs: PAPER_GAP_MS,
  bestWindowMs: BEST_WINDOW_MS,
  bestShare: BEST_SHARE,
  minGapMs: MIN_GAP_MS,
  lostCaptureMs: LOST_CAPTURE_MS,
  sweepBand: SWEEP_BAND,
  sweepUnsureEveryMs: SWEEP_UNSURE_EVERY_MS,
  sweepMaxKept: SWEEP_MAX_KEPT,
  sweepOverlap: SWEEP_OVERLAP,
  sweepMinStep: SWEEP_MIN_STEP,
  sweepTopSlack: SWEEP_TOP_SLACK,
  sweepSharpKeep: SWEEP_SHARP_KEEP,
  sweepMaxSpeed: SWEEP_MAX_SPEED,
  sweepBlurShare: SWEEP_BLUR_SHARE,
  sweepEndNoPaperMs: SWEEP_END_NO_PAPER_MS,
  sweepEndStillMs: SWEEP_END_STILL_MS,
  sweepStillSpeed: SWEEP_STILL_SPEED,
  sweepMinFps: SWEEP_MIN_FPS,
  minStreamWidth: MIN_STREAM_WIDTH,
};
