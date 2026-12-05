/*
 * The guidance and the shutter of the receipt camera (02 Architecture 13.3). Pure: a look in, a
 * message code and "take the photo now" out. The time comes in as an argument.
 *
 * First photo: when the paper is found, well lit, flat, filling the width, sharp, and still for
 * `holdFirstMs`. Next photos: the member pans down the receipt; the travel since the last photo
 * is measured on the row profiles, and the next photo is taken when about a third of the last one
 * is still in view and the picture is good for `holdNextMs`. With too little in common the member
 * is asked to go back up. The end of a receipt cannot be told reliably, so the member taps Done.
 */

import type { FrameAnalysis } from './analyze';
import type { CaptureConfig } from './config';
import { copyProfile, trackTravel, type RowProfile, type TravelMatch } from './travel';

/** What the guidance asks of the member, most urgent first. */
export type GuidanceCode =
  /** No paper in the picture. */
  | 'find'
  | 'dark'
  | 'glare'
  /** Something covers the paper. */
  | 'covered'
  | 'closer'
  | 'back'
  /** The phone is tilted: hold it flat over the receipt. */
  | 'flat'
  /** The paper is turned in the picture. */
  | 'turn'
  | 'still'
  | 'blurred'
  /** All is good: the photo is about to be taken. */
  | 'hold'
  /** Move down the receipt. */
  | 'pan'
  /** The overlap with the last photo is lost: go back up a little. */
  | 'lost'
  /** The most photos are taken: tap Done. */
  | 'full';

/** Where the capture is. */
export interface CaptureState {
  /** Photos taken so far. */
  readonly taken: number;
  /** The row profile of the last photo, or null before the first. */
  readonly anchor: RowProfile | null;
  /** The last measured travel from the last photo, in rows, or null when not known. */
  readonly travel: number | null;
  /** Since when the picture has been good enough to take, or null. */
  readonly goodSince: number | null;
}

export const initialCaptureState: CaptureState = {
  taken: 0,
  anchor: null,
  travel: null,
  goodSince: null,
};

export interface CaptureOptions {
  readonly config: CaptureConfig;
  /** Take photos by themselves. When false the step never asks for one; the shutter still works. */
  readonly auto: boolean;
  /** Most photos. */
  readonly max: number;
  /**
   * `pan`: the normal way down a receipt. `retake`: one photo in place of another; it is taken
   * when the picture is good and it has enough in common with the photo before it (if any).
   */
  readonly mode?: 'pan' | 'retake';
}

/** The result of one step. */
export interface CaptureStep {
  readonly state: CaptureState;
  readonly guidance: GuidanceCode;
  /** True: take a photo now. */
  readonly capture: boolean;
  /** The travel from the last photo, when measured. */
  readonly travel: TravelMatch | null;
  /** Share of the way to the next photo (0 to 1), or null before the first photo. */
  readonly progress: number | null;
}

/**
 * What is wrong with the picture, or null when it can be taken. `steady` false leaves out the
 * motion and sharpness checks (while the member pans).
 */
export function pictureIssue(
  look: FrameAnalysis,
  config: CaptureConfig,
  steady = true,
): GuidanceCode | null {
  if (look.brightness < config.darkLevel) return 'dark';
  const paper = look.paper;
  if (paper === null) return 'find';
  if (look.cover > config.coverMax) return 'covered';
  if (look.glare > config.glareMax) return 'glare';
  if (paper.fill < config.fillMin) return 'closer';
  if (paper.fill > config.fillMax || paper.touchesSides) return 'back';
  if (Math.abs(paper.skewDegrees) > config.skewMaxDegrees) return 'turn';
  if (paper.keystone > config.keystoneMax) return 'flat';
  if (!steady) return null;
  if (look.motion !== null && look.motion > config.motionMax) return 'still';
  if (look.sharpness !== null && look.sharpness < config.sharpnessMin) return 'blurred';
  return null;
}

/** Holds the good time: starts it, keeps it, and says whether it is long enough. */
function hold(
  state: CaptureState,
  now: number,
  ms: number,
  auto: boolean,
): { goodSince: number; capture: boolean } {
  const goodSince = state.goodSince ?? now;
  return { goodSince, capture: auto && now - goodSince >= ms };
}

/** One look of the capture: the message to show and whether to take a photo now. */
export function stepCapture(
  state: CaptureState,
  look: FrameAnalysis,
  now: number,
  options: CaptureOptions,
): CaptureStep {
  const { config, auto, max } = options;
  const retake = options.mode === 'retake';
  const still = (guidance: GuidanceCode, extra: Partial<CaptureStep> = {}): CaptureStep => ({
    state: { ...state, goodSince: null },
    guidance,
    capture: false,
    travel: null,
    progress: null,
    ...extra,
  });
  if (!retake && state.taken >= max) return still('full');
  const anchor = state.anchor;
  if (anchor === null) {
    const issue = pictureIssue(look, config);
    if (issue !== null) return still(issue);
    const h = hold(state, now, config.holdFirstMs, auto);
    return {
      state: { ...state, goodSince: h.goodSince },
      guidance: 'hold',
      capture: h.capture,
      travel: null,
      progress: null,
    };
  }

  // After a photo: the travel first, so the member knows which way to go.
  const issue = pictureIssue(look, config, false);
  if (issue !== null) return still(issue, { state: { ...state, goodSince: null } });
  const match = trackTravel(anchor, look.profile, state.travel, config);
  if (match === null || match.overlap < config.lostOverlap) {
    return still('lost', { state: { ...state, travel: null, goodSince: null }, travel: match });
  }
  const moved: CaptureState = { ...state, travel: match.shift };
  const span = 1 - config.captureOverlapAim;
  const progress = Math.max(0, Math.min(1, (1 - match.overlap) / span));
  const inBand = retake || (match.shift > 0 && match.overlap <= config.captureOverlapMax);
  if (!inBand) {
    return {
      state: { ...moved, goodSince: null },
      guidance: 'pan',
      capture: false,
      travel: match,
      progress,
    };
  }
  const steady = pictureIssue(look, config);
  if (steady !== null) {
    return {
      state: { ...moved, goodSince: null },
      guidance: steady,
      capture: false,
      travel: match,
      progress,
    };
  }
  const h = hold(moved, now, config.holdNextMs, auto);
  return {
    state: { ...moved, goodSince: h.goodSince },
    guidance: 'hold',
    capture: h.capture,
    travel: match,
    progress,
  };
}

/** The state after a photo was taken of this look: its profile is the new anchor. */
export function afterCapture(state: CaptureState, look: FrameAnalysis): CaptureState {
  return { taken: state.taken + 1, anchor: copyProfile(look.profile), travel: 0, goodSince: null };
}
