/*
 * The guidance and the shutter of the receipt camera in its photo mode (02 Architecture 13.3).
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
  | 'find'
  | 'dark'
  | 'glare'
  | 'covered'
  | 'closer'
  | 'back'
  | 'flat'
  | 'turn'
  | 'still'
  | 'blurred'
  | 'hold'
  | 'pan'
  | 'lost'
  | 'full';

export interface CaptureState {
  readonly taken: number;
  readonly anchor: RowProfile | null;
  readonly travel: number | null;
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
  readonly auto: boolean;
  readonly max: number;
  readonly mode?: 'pan' | 'retake';
}

export interface CaptureStep {
  readonly state: CaptureState;
  readonly guidance: GuidanceCode;
  readonly capture: boolean;
  readonly travel: TravelMatch | null;
  readonly progress: number | null;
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
  let match: TravelMatch | null = null;
  let moved: boolean | null = null;
  let lost = false;
  let progress: number | null = null;
  let travel = state.travel;
  if (state.anchor !== null && paper) {
    match = trackTravel(state.anchor, look.profile, state.travel, config);
    lost = match === null || match.overlap < config.lostOverlap;
    if (!lost && match !== null) {
      travel = match.shift;
      const span = 1 - config.captureOverlapAim;
      progress = Math.max(0, Math.min(1, (1 - match.overlap) / span));
      moved = retake || (match.shift > 0 && match.overlap <= config.captureOverlapMax);
    } else travel = null;
    if (retake && lost) moved = null;
  }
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
