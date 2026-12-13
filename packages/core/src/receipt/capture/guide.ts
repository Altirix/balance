/*
 * The guidance and the shutter of the receipt camera in its photo mode (02 Architecture 13.3).
 * Pure: a look in, a message code and "take the photo now" out. The time comes in as an argument.
 *
 * First photo: the tolerant trigger (trigger.ts) takes it when the paper is in view and the looks
 * are good enough against the session's own baselines, or, after a short while on paper, the
 * sharpest recent look. Next photos: the member moves down the receipt; the travel since the last
 * photo is measured on the row profiles, and the next photo is taken as soon as about a third of
 * the last one is still in view and a look is good enough, with no wait for stillness. With too
 * little in common the member is asked to go back up; after a while one photo is taken anyway and
 * placed by its lines. The end of a receipt cannot be told reliably, so the member taps Done.
 */

import type { FrameAnalysis } from './analyze';
import type { CaptureConfig } from './config';
import { copyProfile, trackTravel, type RowProfile, type TravelMatch } from './travel';
import {
  initialTriggerState,
  stepTrigger,
  triggerAfterShutter,
  type TriggerState,
  type TriggerStep,
  type TriggerWait,
} from './trigger';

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
  /** The tolerant trigger (trigger.ts). */
  readonly trigger: TriggerState;
}

export const initialCaptureState: CaptureState = {
  taken: 0,
  anchor: null,
  travel: null,
  trigger: initialTriggerState,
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
  /** Share of the way down to the next photo (0 to 1), or null before the first photo. */
  readonly progress: number | null;
  /** The trigger: which frame, the progress to the automatic photo, and its numbers. */
  readonly trigger: TriggerStep;
}

/** What is wrong with the framing of a look (no paper, light, glare, distance, tilt), or null. */
export function framingIssue(look: FrameAnalysis, config: CaptureConfig): GuidanceCode | null {
  if (look.brightness < config.darkLevel) return 'dark';
  const paper = look.paper;
  if (paper === null) return 'find';
  if (look.cover > config.coverMax) return 'covered';
  if (look.glare > config.glareMax) return 'glare';
  if (paper.fill < config.fillMin) return 'closer';
  if (paper.fill > config.fillMax || paper.touchesSides) return 'back';
  if (Math.abs(paper.skewDegrees) > config.skewMaxDegrees) return 'turn';
  if (paper.keystone > config.keystoneMax) return 'flat';
  return null;
}

/** The guidance for what holds the trigger back. */
function guidanceOf(
  wait: TriggerWait | null,
  framing: GuidanceCode | null,
  paper: boolean,
): GuidanceCode {
  if (!paper) return framing === 'dark' ? 'dark' : 'find';
  switch (wait) {
    case 'lost':
      return 'lost';
    case 'travel':
      return 'pan';
    case 'framing':
      return framing ?? 'hold';
    case 'steady':
      return 'still';
    case 'sharp':
      return 'blurred';
    default:
      // A framing issue the trigger let pass at a relaxed step is still worth saying.
      return framing ?? 'hold';
  }
}

/** How far down the receipt this look is from the last photo. */
interface TravelRead {
  readonly match: TravelMatch | null;
  /** Far enough down for the next photo; null when not known. */
  readonly moved: boolean | null;
  /** The overlap with the last photo is lost. */
  readonly lost: boolean;
  /** Share of the way to the next photo (0 to 1), or null. */
  readonly progress: number | null;
  readonly travel: number | null;
}

/** The travel of a look against the profile of the last photo. */
function travelOf(
  anchor: NonNullable<CaptureState['anchor']>,
  look: FrameAnalysis,
  travel: number | null,
  retake: boolean,
  config: CaptureConfig,
): TravelRead {
  const match = trackTravel(anchor, look.profile, travel, config);
  if (match === null || match.overlap < config.lostOverlap) {
    return { match, moved: null, lost: true, progress: null, travel: null };
  }
  const span = 1 - config.captureOverlapAim;
  return {
    match,
    moved: retake || (match.shift > 0 && match.overlap <= config.captureOverlapMax),
    lost: false,
    progress: Math.max(0, Math.min(1, (1 - match.overlap) / span)),
    travel: match.shift,
  };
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
  const framing = framingIssue(look, config);
  const paper = look.paper !== null;
  const { match, moved, lost, progress, travel } =
    state.anchor !== null && paper
      ? travelOf(state.anchor, look, state.travel, retake, config)
      : { match: null, moved: null, lost: false, progress: null, travel: state.travel };
  const full = !retake && state.taken >= max;
  const step = stepTrigger(
    state.trigger,
    {
      time: now,
      paper,
      framing: paper ? framing : null,
      sharpness: look.sharpness,
      motion: look.motion,
      moved: retake ? null : moved,
      lost: !retake && lost,
    },
    config,
    auto && !full,
  );
  return {
    state: { ...state, travel, trigger: step.state },
    guidance: full ? 'full' : guidanceOf(step.wait, framing, paper),
    capture: step.fire,
    travel: match,
    progress,
    trigger: step,
  };
}

/** The state after a photo was taken of this look: its profile is the new anchor. */
export function afterCapture(state: CaptureState, look: FrameAnalysis, now = 0): CaptureState {
  return {
    taken: state.taken + 1,
    anchor: copyProfile(look.profile),
    travel: 0,
    trigger: triggerAfterShutter(state.trigger, now),
  };
}
