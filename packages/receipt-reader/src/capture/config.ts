/*
 * Every threshold of the guided receipt camera (02 Architecture 13.3).
 */

export const ANALYSIS_WIDTH = 320;
export const ANALYSIS_INTERVAL_MS = 120;
/** Side of the full size square from the middle of the picture used for sharpness. */
export const DETAIL_SIDE = 256;
export const GUIDANCE_STABLE_LOOKS = 2;
export const PREVIEW_DEFAULT_ADVANCE = 0.7;
/** With the overlap lost this long on paper, a photo is taken anyway and placed by its lines. */
export const LOST_CAPTURE_MS = 2_500;
/** Below this the steps between looks are too long to follow a sweep: photos instead. */
export const SWEEP_MIN_FPS = 4;

const DEFAULTS = {
  // Framing, as shares of the picture width.
  fillMin: 0.5, // else "Move closer"
  fillMax: 0.94, // else "Move back"
  sideMargin: 0.02,
  keystoneMax: 0.14, // the paper wider at one end: "Hold the phone flat"
  skewMaxDegrees: 7, // "Turn the phone"
  // Sharpness is the Laplacian variance over the grey variance, so light does not change it.
  sharpnessMinContrast: 40, // below this grey variance there is no detail: counts as sharp
  motionThumbWidth: 64,
  motionMax: 3.5, // mean grey difference of two looks under which the phone is steady anyway
  exposureCell: 8,
  darkLevel: 70, // brightest tenth below this: "Too dark"
  glareLevel: 250,
  glareMargin: 12, // a glare cell is this much brighter than the paper around it
  glareMax: 0.03,
  // A cell is covered (finger, shadow) when its darkest channel stays under this share of the
  // paper level; print leaves paper between the letters, so it does not count.
  coverRatio: 0.62,
  coverMax: 0.04,
  // Travel: a row profile of the paper matched between looks.
  profileStrips: 8,
  profileInset: 0.06,
  travelMinScore: 0.7,
  travelMinOverlap: 0.12,
  travelStepMax: 0.3,
  travelGuessMargin: 0.08, // a farther travel must score this much more than one near the last
  travelMinVariance: 1,
  travelBackMax: 0.5,
  captureOverlapMax: 0.35, // the next photo when at most this much of the last is in view
  captureOverlapAim: 0.3,
  lostOverlap: 0.15, // "You moved too far, go back up a little"
  // The tolerant trigger (trigger.ts) judges sharpness and motion against the session's own
  // recent looks, counts a share of good looks, and lowers its bar while the paper stays in view:
  // fixed numbers depend on the phone and the light, and one noisy look broke an unbroken hold.
  triggerWindowMs: 3_000,
  sharpQuantile: 0.8,
  sharpRatio: 0.7,
  sharpRatioStep: 0.15,
  sharpRatioFloor: 0.3,
  sharpnessFloor: 0.02, // never sharp below this: a picture with no detail at all
  steadyQuantile: 0.5,
  steadyFactor: 1.5,
  steadyFactorStep: 0.75,
  // A session that starts with a fast scroll must not make that its calm: 4 times `motionMax`
  // lets hand tremor through (6 to 12 in the tests) but not a scroll (25 up).
  steadyCap: 4,
  holdWindowMs: 500,
  holdShare: 0.6,
  holdMinLooks: 2,
  // A photo comes at most relaxAfterMs + relaxSteps * relaxStepMs (3 s) after the last one.
  relaxAfterMs: 1_500,
  relaxStepMs: 500,
  relaxSteps: 3,
  relaxSoftStep: 2, // from here only "no paper" holds the photo back
  paperGapMs: 400,
  bestWindowMs: 1_500,
  bestShare: 0.85,
  minGapMs: 700,
  lostCaptureMs: LOST_CAPTURE_MS,
  // The sweep (sweep.ts): the sharpest frame of each band of travel is kept.
  sweepBand: 0.2,
  sweepUnsureEveryMs: 600,
  sweepMaxKept: 30, // caps the memory at about 40 MB
  sweepOverlap: 0.35,
  sweepMinStep: 0.15,
  sweepTopSlack: 0.02, // about one row of print, so no row at the top is lost
  sweepSharpKeep: 0.8,
  sweepMaxSpeed: 0.45, // pictures a second: "A little slower"
  sweepBlurShare: 0.6,
  sweepEndNoPaperMs: 1_000,
  sweepEndStillMs: 3_000,
  sweepStillSpeed: 0.03,
  sweepMinFps: SWEEP_MIN_FPS,
  // The reader makes the paper 900 px wide and the paper fills about 0.7 of the stream: below
  // this short side the print is enlarged and loses detail, so the screen asks to come closer.
  minStreamWidth: 960,
};

export type CaptureConfig = Readonly<typeof DEFAULTS>;

export const CAPTURE_CONFIG: CaptureConfig = DEFAULTS;
