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
/** A guidance message shows only after it stayed the same for this many looks. */
export const GUIDANCE_STABLE_LOOKS = 2;
/** Share of the height that a photo with no measured travel moves the next one in the preview. */
export const PREVIEW_DEFAULT_ADVANCE = 0.7;
/**
 * With the overlap lost this long while the phone stays on paper, one photo is taken anyway and
 * marked "placed by reading": the merge places it by its lines.
 */
export const LOST_CAPTURE_MS = 2_500;
/**
 * Fewest looks per second for a sweep. Below it the steps between looks are too long to follow
 * the travel, and the camera goes back to single photos, and says why.
 */
export const SWEEP_MIN_FPS = 4;

/** The thresholds as one object, so a test or a device profile can change one of them. */
const DEFAULTS = {
  /** The paper must be at least this share of the picture width: else "Move closer". */
  fillMin: 0.5,
  /** The paper may be at most this share of the picture width: else "Move back". */
  fillMax: 0.94,
  /** An edge of the paper this close to a side of the picture (share of the width) touches it. */
  sideMargin: 0.02,
  /**
   * Keystone: how much wider the paper is at one end of the picture than at the other, as a share
   * of its mean width. Above this the phone is tilted: "Hold the phone flat over the receipt".
   */
  keystoneMax: 0.14,
  /** Angle in degrees between the paper and the picture. Above this: "Turn the phone". */
  skewMaxDegrees: 7,
  /**
   * Sharpness is the variance of the Laplacian divided by the variance of the grey values, so the
   * light level does not change it; the trigger judges it against the session (`sharpRatio`).
   * Below this grey variance the square has no detail to judge, and counts as sharp.
   */
  sharpnessMinContrast: 40,
  /** Side in pixels of the tiny grey picture compared between two looks for motion. */
  motionThumbWidth: 64,
  /**
   * Mean grey difference (0 to 255) between two looks under which the phone is steady, whatever
   * the session's baseline (`steadyFactor`).
   */
  motionMax: 3.5,
  /** The cell of the light, glare, and cover maps, in pixels of the small picture. */
  exposureCell: 8,
  /** Brightest tenth of the picture below this grey level (0 to 255): "Too dark". */
  darkLevel: 70,
  /** A cell is a glare spot when its mean is at least this grey level... */
  glareLevel: 250,
  /** ...and at least this much brighter than the paper around it. */
  glareMargin: 12,
  /** Share of the paper in glare spots above which the member is told about glare. */
  glareMax: 0.03,
  /**
   * A cell of the paper is covered (a finger, a shadow, a phone) when the bright part of its
   * darkest colour channel is below this share of the paper level. Print leaves the paper between
   * the letters, so it does not count.
   */
  coverRatio: 0.62,
  /** Share of the paper covered above which the member is told to move their fingers. */
  coverMax: 0.04,
  /** Strips across the paper for the row profile that measures how far the phone moved. */
  profileStrips: 8,
  /** Share of the paper width left out at each side of the profile (edges, shadows). */
  profileInset: 0.06,
  /** A travel match needs at least this correlation (0 to 1). */
  travelMinScore: 0.7,
  /** A travel match needs at least this share of the picture height in common. */
  travelMinOverlap: 0.12,
  /** Between two looks the phone moves at most this share of the picture height. */
  travelStepMax: 0.3,
  /** A travel near the last one wins unless a travel further away scores this much more. */
  travelGuessMargin: 0.08,
  /** Below this variance per value (darkness squared) a profile is blank: nothing to match on. */
  travelMinVariance: 1,
  /** The phone may move up from the last photo by at most this share of the picture height. */
  travelBackMax: 0.5,
  /** The next photo is taken when at most this share of the last photo is still in view... */
  captureOverlapMax: 0.35,
  /** ...and the overlap is the aim: the guidance says "Hold still" from here. */
  captureOverlapAim: 0.3,
  /** Below this share in common the overlap is lost: "You moved too far, go back up a little". */
  lostOverlap: 0.15,
  // The tolerant trigger of the still mode (trigger.ts).
  /**
   * Milliseconds of recent looks that make the session baseline of sharpness and motion. About
   * 25 looks at the target rate: long enough to know the device and the light, short enough to
   * follow a change of light.
   */
  triggerWindowMs: 3_000,
  /**
   * The baseline sharpness is this quantile of the recent looks with paper: the sharp end of what
   * this phone gives here, not its best single look.
   */
  sharpQuantile: 0.8,
  /** A look is sharp when it reaches this share of the baseline (before any relaxation). */
  sharpRatio: 0.7,
  /** Each relaxation step lowers that share by this much... */
  sharpRatioStep: 0.15,
  /** ...down to this share. */
  sharpRatioFloor: 0.3,
  /**
   * Below this sharpness a look is never sharp, whatever the baseline: a picture with no detail at
   * all. Far under the synthetic pictures (0.3 and up) and the old absolute minimum (0.12).
   */
  sharpnessFloor: 0.02,
  /** The baseline motion is this quantile of the recent motion: the calmer half of the session. */
  steadyQuantile: 0.5,
  /** A look is steady when its motion is at most this times the baseline (or `motionMax`)... */
  steadyFactor: 1.5,
  /** ...plus this much per relaxation step. */
  steadyFactorStep: 0.75,
  /**
   * The relative steadiness never lets more motion pass than this many times `motionMax` before
   * the last step: a session that starts with a fast scroll must not make that its calm. Four
   * times lets hand tremor through (about 6 to 12 in the trigger tests) but not a scroll (25 up).
   */
  steadyCap: 4,
  /**
   * The hold: the share of good looks in the last `holdWindowMs` that takes the photo. A share,
   * not an unbroken run, so one noisy look does not start the hold again, and it does not depend
   * on the frame rate.
   */
  holdWindowMs: 500,
  holdShare: 0.6,
  /** Fewest looks in the hold window (a slow phone gives two or three looks in it). */
  holdMinLooks: 2,
  /** After the paper has been in view this long with no photo, the bar starts to come down... */
  relaxAfterMs: 1_500,
  /** ...one step every this many milliseconds... */
  relaxStepMs: 500,
  /**
   * ...and at this many steps the sharpest recent look is taken whatever it is. So with paper in
   * view a photo comes at most `relaxAfterMs + relaxSteps * relaxStepMs` (3 seconds) after
   * the last one.
   */
  relaxSteps: 3,
  /** From this step on, a framing issue other than "no paper" no longer holds the photo back. */
  relaxSoftStep: 2,
  /** The paper may drop out of view this long and still count as in view (one missed look). */
  paperGapMs: 400,
  /** The sharpest look of this many recent milliseconds is the one a relaxed photo takes. */
  bestWindowMs: 1_500,
  /** A look that is under this share of the best recent one takes the best one instead. */
  bestShare: 0.85,
  /** Fewest milliseconds between two automatic photos. */
  minGapMs: 700,
  lostCaptureMs: LOST_CAPTURE_MS,
  // The sweep (sweep.ts): a continuous pass down the receipt, frames kept as it goes.
  /**
   * Travel bands, as a share of the picture height: the sharpest frame of each band is kept. A
   * fifth of a picture: five candidates per picture height, so the choice at the end can keep the
   * overlap near its aim and still pick sharp frames.
   */
  sweepBand: 0.2,
  /** While the travel is not known, one frame of each this many milliseconds is kept instead. */
  sweepUnsureEveryMs: 600,
  /** Most frames kept during a sweep (each a compressed still): caps the memory, about 40 MB. */
  sweepMaxKept: 30,
  /** The overlap the chosen frames aim for between neighbours (a share of the picture height). */
  sweepOverlap: 0.35,
  /** The smallest step between two chosen frames (they add too little below that). */
  sweepMinStep: 0.15,
  /**
   * The first chosen frame may lie this far below the highest one (picture heights): about one
   * row of print on a 420-row picture's 20 rows of text, so no row at the top is lost.
   */
  sweepTopSlack: 0.02,
  /** Among frames in reach, the farthest one at least this share as sharp as the best is chosen. */
  sweepSharpKeep: 0.8,
  /**
   * Picture heights per second above which the sweep says "a little slower". A first guess: at
   * half a picture a second, a phone's exposure indoors smears text by a few pixels.
   */
  sweepMaxSpeed: 0.45,
  /** Share of blurred looks in the last second above which the sweep says "a little slower". */
  sweepBlurShare: 0.6,
  /** The sweep ends by itself when the paper is gone this long, after some travel... */
  sweepEndNoPaperMs: 1_000,
  /** ...or when the phone stays still this long after at least a picture height of travel. */
  sweepEndStillMs: 3_000,
  /** Picture heights per second under which the phone counts as still for the end of a sweep. */
  sweepStillSpeed: 0.03,
  sweepMinFps: SWEEP_MIN_FPS,
  /**
   * The camera picture should be at least this many pixels across (the short side). The reader
   * makes the paper 900 pixels wide (`STRAIGHT_PAPER_WIDTH`); the paper fills about seven tenths
   * of the width, so below about 960 the print is enlarged and loses detail. Below it the screen
   * says so and asks to hold the phone closer.
   */
  minStreamWidth: 960,
};

export type CaptureConfig = Readonly<typeof DEFAULTS>;

export const CAPTURE_CONFIG: CaptureConfig = DEFAULTS;
