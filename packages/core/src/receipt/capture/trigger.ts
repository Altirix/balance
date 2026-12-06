/*
 * The tolerant trigger of the receipt camera (02 Architecture 13.3, 04 Algorithms 3.14). Pure: a
 * few numbers of each look in, "take a photo now" out. The time comes in with each look.
 *
 * Nothing here is an absolute bar that a phone may never reach:
 *
 * - Sharpness is judged against the session's own recent looks: a look is sharp when it reaches
 *   a share of the sharp end (a high quantile) of the last few seconds.
 * - Steadiness is judged against the session's recent motion: a look is steady when it moves
 *   no more than a little over the calmer half of the session, or under the old fixed bar.
 * - The hold counts the share of good looks in a short window, so one noisy look does not start
 *   it again, and slow phones are not held to a frame count.
 * - While paper stays in view with no photo, the bar comes down step by step; at the last step
 *   the sharpest recent look is taken whatever it is. So a photo always comes within a bounded
 *   time while paper is in view.
 * - After the first photo, a move far enough down the receipt takes the next one as soon as a
 *   look is good enough, with no wait for stillness.
 */

import type { CaptureConfig } from './config';

/** One look as the trigger sees it. */
export interface TriggerLook {
  readonly time: number;
  /** True when paper is in view. */
  readonly paper: boolean;
  /**
   * What is wrong with the framing (light, glare, cover, distance, tilt, turn), or null. "No
   * paper" is `paper` false.
   */
  readonly framing: string | null;
  /** Sharpness of the look, or null when the picture had no detail to judge. */
  readonly sharpness: number | null;
  /** Motion since the last look, or null for the first. */
  readonly motion: number | null;
  /**
   * After a photo: true when the view has moved far enough down the receipt for the next one,
   * false while it has not. Null for the first photo and a retake.
   */
  readonly moved: boolean | null;
  /** True when the overlap with the last photo is lost. */
  readonly lost: boolean;
}

/** A recent look, kept for the baselines and the choice of the best one. */
export interface TriggerSample {
  readonly id: number;
  readonly time: number;
  readonly paper: boolean;
  readonly sharpness: number | null;
  readonly motion: number | null;
  readonly good: boolean;
}

export interface TriggerState {
  readonly samples: readonly TriggerSample[];
  /** Since when paper has been in view, or null. */
  readonly paperSince: number | null;
  readonly paperSeen: number | null;
  readonly lastCapture: number | null;
  /** Since when the overlap has been lost, or null; and whether a photo was taken while lost. */
  readonly lostSince: number | null;
  readonly lostShot: boolean;
  readonly nextId: number;
}

export const initialTriggerState: TriggerState = {
  samples: [],
  paperSince: null,
  paperSeen: null,
  lastCapture: null,
  lostSince: null,
  lostShot: false,
  nextId: 1,
};

/** What holds the photo back now, most urgent first. Null: nothing, the photo is coming. */
export type TriggerWait =
  'paper' | 'framing' | 'lost' | 'travel' | 'steady' | 'sharp' | 'hold' | 'gap' | 'manual';

/** The numbers the trigger used for this look, for the diagnostics. */
export interface TriggerNumbers {
  /** Sharpness baseline (the quantile of recent looks), or null with none yet. */
  readonly sharpBase: number | null;
  /** Sharpness a look needs now, or null with no baseline yet. */
  readonly sharpMin: number | null;
  /** Motion baseline, or null with none yet. */
  readonly motionBase: number | null;
  /** Motion a look may have now. */
  readonly motionMax: number;
  /** Relaxation step (0 to `relaxSteps`). */
  readonly level: number;
  /** Share of good looks in the hold window. */
  readonly goodShare: number;
}

export interface TriggerStep {
  readonly state: TriggerState;
  /** Id of this look: the web keeps the frame of a look by it. */
  readonly id: number;
  readonly fire: boolean;
  /** Which frame to use: this look, or the sharpest recent one (`bestId`). */
  readonly frame: 'now' | 'best';
  readonly bestId: number | null;
  /** True when this look is now the sharpest recent one: keep its frame in case it is chosen. */
  readonly keep: boolean;
  /** True when the photo is taken while the overlap is lost: the merge places it by reading. */
  readonly placedByReading: boolean;
  readonly wait: TriggerWait | null;
  /** Share of the way to the automatic photo (0 to 1), for the progress ring. */
  readonly progress: number;
  readonly numbers: TriggerNumbers;
}

/** The value with `share` of the values below it (nearest rank), or null for none. */
export function quantile(values: readonly number[], share: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = Math.min(sorted.length - 1, Math.max(0, Math.ceil(share * sorted.length) - 1));
  return sorted[at] as number;
}

/** One look of the trigger. `auto` false: it never fires (the shutter button still works). */
export function stepTrigger(
  state: TriggerState,
  look: TriggerLook,
  config: CaptureConfig,
  auto = true,
): TriggerStep {
  const now = look.time;
  const id = state.nextId;
  // The paper in view, forgiving one missed look.
  let paperSince = state.paperSince;
  let paperSeen = state.paperSeen;
  if (look.paper) {
    paperSeen = now;
    paperSince ??= now;
  } else if (paperSeen === null || now - paperSeen > config.paperGapMs) paperSince = null;
  let lostSince = look.lost ? (state.lostSince ?? now) : null;
  let lostShot = look.lost ? state.lostShot : false;

  const recent = state.samples.filter((s) => now - s.time <= config.triggerWindowMs);
  const sharpValues = recent.flatMap((s) => (s.paper && s.sharpness !== null ? [s.sharpness] : []));
  if (look.paper && look.sharpness !== null) sharpValues.push(look.sharpness);
  const motionValues = recent.flatMap((s) => (s.motion === null ? [] : [s.motion]));
  if (look.motion !== null) motionValues.push(look.motion);
  const sharpBase = quantile(sharpValues, config.sharpQuantile);
  const motionBase = quantile(motionValues, config.steadyQuantile);

  // The relaxation: time with paper in view and no photo.
  const since = Math.max(paperSince ?? now, state.lastCapture ?? Number.NEGATIVE_INFINITY);
  const elapsed = paperSince === null ? 0 : now - since;
  const level =
    elapsed < config.relaxAfterMs
      ? 0
      : Math.min(
          config.relaxSteps,
          1 + Math.floor((elapsed - config.relaxAfterMs) / config.relaxStepMs),
        );
  // A move far enough down the receipt counts as one step of relaxation: no wait for stillness.
  const travelling = look.moved === true;
  const effective = Math.min(config.relaxSteps, level + (travelling ? 1 : 0));
  const ratio = Math.max(
    config.sharpRatioFloor,
    config.sharpRatio - effective * config.sharpRatioStep,
  );
  const sharpMin = sharpBase === null ? null : Math.max(config.sharpnessFloor, sharpBase * ratio);
  const motionMax = Math.max(
    config.motionMax,
    Math.min(
      config.motionMax * config.steadyCap,
      (motionBase ?? 0) * (config.steadyFactor + effective * config.steadyFactorStep),
    ),
  );

  const framingOk = look.framing === null || effective >= config.relaxSoftStep;
  const steady = travelling || look.motion === null || look.motion <= motionMax;
  const sharp =
    look.sharpness === null ||
    (sharpMin === null ? look.sharpness >= config.sharpnessFloor : look.sharpness >= sharpMin);
  const good = look.paper && framingOk && steady && sharp;
  const sample: TriggerSample = {
    id,
    time: now,
    paper: look.paper,
    sharpness: look.sharpness,
    motion: look.motion,
    good,
  };
  const samples = [...recent, sample];

  // The sharpest recent look with paper.
  const window = samples.filter((s) => s.paper && now - s.time <= config.bestWindowMs);
  let best: TriggerSample | null = null;
  for (const s of window) {
    if (best === null || (s.sharpness ?? 0) > (best.sharpness ?? 0)) best = s;
  }
  const keep = best !== null && best.id === id;

  const hold = samples.filter((s) => now - s.time <= config.holdWindowMs);
  const goodShare = hold.length === 0 ? 0 : hold.filter((s) => s.good).length / hold.length;
  const held = hold.length >= config.holdMinLooks && goodShare >= config.holdShare;

  let wait: TriggerWait | null = null;
  if (!look.paper) wait = 'paper';
  else if (look.lost) wait = 'lost';
  else if (look.moved === false) wait = 'travel';
  else if (!framingOk) wait = 'framing';
  else if (!steady) wait = 'steady';
  else if (!sharp) wait = 'sharp';
  else if (!held) wait = 'hold';
  const gapOk = state.lastCapture === null || now - state.lastCapture >= config.minGapMs;

  let fire = false;
  let placedByReading = false;
  if (auto && gapOk && paperSince !== null) {
    if (look.lost) {
      // Lost: one photo after a while on paper, placed by its lines.
      if (lostSince !== null && !lostShot && now - lostSince >= config.lostCaptureMs) {
        fire = true;
        placedByReading = true;
        lostShot = true;
      }
    } else if (look.moved !== false) {
      fire = held || level >= config.relaxSteps;
    }
  }
  if (auto && !gapOk && wait === null) wait = 'gap';
  if (!auto && wait === null) wait = 'manual';
  const useBest =
    best !== null &&
    best.id !== id &&
    (look.sharpness ?? 0) < (best.sharpness ?? 0) * config.bestShare;
  const relaxTotal = config.relaxAfterMs + config.relaxSteps * config.relaxStepMs;
  const progress =
    !auto || look.moved === false || look.lost || paperSince === null
      ? 0
      : fire
        ? 1
        : Math.min(0.99, Math.max(goodShare / config.holdShare, elapsed / relaxTotal));
  if (fire) {
    lostSince = look.lost ? lostSince : null;
    wait = null;
  }
  return {
    state: {
      samples,
      paperSince,
      paperSeen,
      lastCapture: fire ? now : state.lastCapture,
      lostSince,
      lostShot,
      nextId: id + 1,
    },
    id,
    fire,
    frame: fire && useBest ? 'best' : 'now',
    bestId: best?.id ?? null,
    keep,
    placedByReading,
    wait,
    progress,
    numbers: { sharpBase, sharpMin, motionBase, motionMax, level, goodShare },
  };
}

/** The state after a photo taken by hand: the relaxation starts again from now. */
export function triggerAfterShutter(state: TriggerState, now: number): TriggerState {
  return { ...state, lastCapture: now, lostShot: state.lostSince !== null };
}
