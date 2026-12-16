/*
 * The tolerant trigger of the receipt camera (02 Architecture 13.3, 04 Algorithms 3.15). Pure: a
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

/** The paper in view, forgiving one missed look. */
function paperSpan(
  state: TriggerState,
  look: TriggerLook,
  config: CaptureConfig,
): { paperSince: number | null; paperSeen: number | null } {
  const now = look.time;
  if (look.paper) return { paperSince: state.paperSince ?? now, paperSeen: now };
  const gone = state.paperSeen === null || now - state.paperSeen > config.paperGapMs;
  return { paperSince: gone ? null : state.paperSince, paperSeen: state.paperSeen };
}

/** Sharpness and motion baselines of the recent looks and this one. */
function baselines(
  recent: readonly TriggerSample[],
  look: TriggerLook,
  config: CaptureConfig,
): { sharpBase: number | null; motionBase: number | null } {
  const sharpValues = recent.flatMap((s) => (s.paper && s.sharpness !== null ? [s.sharpness] : []));
  if (look.paper && look.sharpness !== null) sharpValues.push(look.sharpness);
  const motionValues = recent.flatMap((s) => (s.motion === null ? [] : [s.motion]));
  if (look.motion !== null) motionValues.push(look.motion);
  return {
    sharpBase: quantile(sharpValues, config.sharpQuantile),
    motionBase: quantile(motionValues, config.steadyQuantile),
  };
}

/** The relaxation: time with paper in view and no photo, and the step it reached. */
function relaxation(
  paperSince: number | null,
  lastCapture: number | null,
  now: number,
  config: CaptureConfig,
): { level: number; elapsed: number } {
  const since = Math.max(paperSince ?? now, lastCapture ?? Number.NEGATIVE_INFINITY);
  const elapsed = paperSince === null ? 0 : now - since;
  if (elapsed < config.relaxAfterMs) return { level: 0, elapsed };
  const steps = 1 + Math.floor((elapsed - config.relaxAfterMs) / config.relaxStepMs);
  return { level: Math.min(config.relaxSteps, steps), elapsed };
}

/** The sharpness a look needs and the motion it may have at a relaxation step. */
function limits(
  effective: number,
  base: { sharpBase: number | null; motionBase: number | null },
  config: CaptureConfig,
): { sharpMin: number | null; motionMax: number } {
  const ratio = Math.max(
    config.sharpRatioFloor,
    config.sharpRatio - effective * config.sharpRatioStep,
  );
  const sharpMin =
    base.sharpBase === null ? null : Math.max(config.sharpnessFloor, base.sharpBase * ratio);
  const motionMax = Math.max(
    config.motionMax,
    Math.min(
      config.motionMax * config.steadyCap,
      (base.motionBase ?? 0) * (config.steadyFactor + effective * config.steadyFactorStep),
    ),
  );
  return { sharpMin, motionMax };
}

/** Whether this look is framed, steady and sharp enough. */
interface LookQuality {
  readonly framingOk: boolean;
  readonly steady: boolean;
  readonly sharp: boolean;
}

function lookQuality(
  look: TriggerLook,
  effective: number,
  limit: { sharpMin: number | null; motionMax: number },
  config: CaptureConfig,
): LookQuality {
  const { sharpMin, motionMax } = limit;
  const sharpness = look.sharpness;
  return {
    framingOk: look.framing === null || effective >= config.relaxSoftStep,
    steady: look.moved === true || look.motion === null || look.motion <= motionMax,
    sharp: sharpness === null || sharpness >= (sharpMin ?? config.sharpnessFloor),
  };
}

/** The sharpest recent look with paper. */
function sharpest(
  samples: readonly TriggerSample[],
  now: number,
  config: CaptureConfig,
): TriggerSample | null {
  let best: TriggerSample | null = null;
  for (const s of samples) {
    if (!s.paper || now - s.time > config.bestWindowMs) continue;
    if (best === null || (s.sharpness ?? 0) > (best.sharpness ?? 0)) best = s;
  }
  return best;
}

/** What holds the photo back for this look itself, most urgent first. */
function lookWait(look: TriggerLook, q: LookQuality, held: boolean): TriggerWait | null {
  if (!look.paper) return 'paper';
  if (look.lost) return 'lost';
  if (look.moved === false) return 'travel';
  if (!q.framingOk) return 'framing';
  if (!q.steady) return 'steady';
  if (!q.sharp) return 'sharp';
  return held ? null : 'hold';
}

/** Whether to take the photo now, and whether it is a photo taken while lost. */
function fireNow(
  look: TriggerLook,
  lost: { since: number | null; shot: boolean },
  ready: boolean,
  config: CaptureConfig,
): { fire: boolean; placedByReading: boolean } {
  if (!look.lost) return { fire: look.moved !== false && ready, placedByReading: false };
  // Lost: one photo after a while on paper, placed by its lines.
  const fire = lost.since !== null && !lost.shot && look.time - lost.since >= config.lostCaptureMs;
  return { fire, placedByReading: fire };
}

/** Share of the way to the automatic photo (0 to 1): 1 once it fires. */
function progressOf(
  fire: boolean,
  goodShare: number,
  elapsed: number,
  config: CaptureConfig,
): number {
  if (fire) return 1;
  const relaxTotal = config.relaxAfterMs + config.relaxSteps * config.relaxStepMs;
  return Math.min(0.99, Math.max(goodShare / config.holdShare, elapsed / relaxTotal));
}

/** The share of good looks in the hold window, and whether they are enough to fire. */
function holdOf(
  samples: readonly TriggerSample[],
  now: number,
  config: CaptureConfig,
): { goodShare: number; held: boolean } {
  const hold = samples.filter((s) => now - s.time <= config.holdWindowMs);
  const goodShare = hold.length === 0 ? 0 : hold.filter((s) => s.good).length / hold.length;
  return { goodShare, held: hold.length >= config.holdMinLooks && goodShare >= config.holdShare };
}

/** The sharpest recent look is clearly sharper than this one: use its frame. */
function betterBest(
  best: TriggerSample | null,
  id: number,
  look: TriggerLook,
  config: CaptureConfig,
): boolean {
  if (best === null || best.id === id) return false;
  return (look.sharpness ?? 0) < (best.sharpness ?? 0) * config.bestShare;
}

/** What holds back a good look: the gap after the last photo, or the shutter button. */
function armedWait(auto: boolean, armed: boolean): TriggerWait | null {
  if (armed) return null;
  return auto ? 'gap' : 'manual';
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
  const { paperSince, paperSeen } = paperSpan(state, look, config);
  const lost = look.lost
    ? { since: state.lostSince ?? now, shot: state.lostShot }
    : { since: null, shot: false };

  const recent = state.samples.filter((s) => now - s.time <= config.triggerWindowMs);
  const base = baselines(recent, look, config);
  const { level, elapsed } = relaxation(paperSince, state.lastCapture, now, config);
  // A move far enough down the receipt counts as one step of relaxation: no wait for stillness.
  const effective = Math.min(config.relaxSteps, level + (look.moved === true ? 1 : 0));
  const limit = limits(effective, base, config);
  const q = lookQuality(look, effective, limit, config);
  const good = look.paper && q.framingOk && q.steady && q.sharp;
  const samples = [
    ...recent,
    { id, time: now, paper: look.paper, sharpness: look.sharpness, motion: look.motion, good },
  ];
  const best = sharpest(samples, now, config);

  const { goodShare, held } = holdOf(samples, now, config);

  const gapOk = state.lastCapture === null || now - state.lastCapture >= config.minGapMs;
  const armed = auto && gapOk;
  const shot =
    armed && paperSince !== null
      ? fireNow(look, lost, held || level >= config.relaxSteps, config)
      : { fire: false, placedByReading: false };
  const fire = shot.fire;
  const wait = fire ? null : (lookWait(look, q, held) ?? armedWait(auto, armed));
  const useBest = betterBest(best, id, look, config);
  const counting = auto && look.moved !== false && !look.lost && paperSince !== null;
  const progress = counting ? progressOf(fire, goodShare, elapsed, config) : 0;
  return {
    state: {
      samples,
      paperSince,
      paperSeen,
      lastCapture: fire ? now : state.lastCapture,
      lostSince: lost.since,
      lostShot: lost.shot || shot.placedByReading,
      nextId: id + 1,
    },
    id,
    fire,
    frame: fire && useBest ? 'best' : 'now',
    bestId: best?.id ?? null,
    keep: best !== null && best.id === id,
    placedByReading: shot.placedByReading,
    wait,
    progress,
    numbers: {
      sharpBase: base.sharpBase,
      sharpMin: limit.sharpMin,
      motionBase: base.motionBase,
      motionMax: limit.motionMax,
      level,
      goodShare,
    },
  };
}

/** The state after a photo taken by hand: the relaxation starts again from now. */
export function triggerAfterShutter(state: TriggerState, now: number): TriggerState {
  return { ...state, lastCapture: now, lostShot: state.lostSince !== null };
}
