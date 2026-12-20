/*
 * The sweep of the receipt camera (02 Architecture 13.3, 04 Algorithms 3.15).
 */

import type { FrameAnalysis } from './analyze';
import type { CaptureConfig } from './config';
import { quantile } from './trigger';
import { copyProfile, trackTravel, type RowProfile } from './travel';

/** One kept frame, or one candidate for the choice at the end. */
export interface SweepFrame {
  readonly id: number;
  readonly time: number;
  readonly travel: number | null;
  readonly sharpness: number;
  readonly coverage: number;
}

export interface SweepLook {
  readonly time: number;
  readonly paper: boolean;
  readonly framed: boolean;
  readonly sharpness: number | null;
  readonly step: number | null;
}

export type SweepPace = 'ok' | 'slower';
export type SweepEnd = 'paper_gone' | 'still';

export interface SweepState {
  readonly started: number | null;
  readonly travel: number;
  readonly reach: number;
  readonly kept: readonly SweepFrame[];
  readonly looks: number;
  readonly dropped: number;
  readonly recent: readonly { time: number; travel: number; sharpness: number | null }[];
  readonly paperSeen: number | null;
  readonly stillSince: number | null;
  readonly lost: boolean;
  readonly sharpMin: number | null;
  readonly sharpMax: number | null;
  readonly nextId: number;
  readonly firstId: number | null;
  readonly tailId: number | null;
  readonly profile: RowProfile | null;
  readonly shift: number | null;
}

export const initialSweepState: SweepState = {
  started: null,
  travel: 0,
  reach: 0,
  kept: [],
  looks: 0,
  dropped: 0,
  recent: [],
  paperSeen: null,
  stillSince: null,
  lost: false,
  sharpMin: null,
  sharpMax: null,
  nextId: 1,
  firstId: null,
  tailId: null,
  profile: null,
  shift: null,
};

export interface SweepStep {
  readonly state: SweepState;
  readonly id: number;
  readonly keep: boolean;
  readonly release: readonly number[];
  readonly pace: SweepPace;
  readonly speed: number | null;
  readonly fps: number | null;
  readonly end: SweepEnd | null;
}

function quality(f: SweepFrame): number {
  return f.sharpness * f.coverage;
}

function bandOf(f: SweepFrame, config: CaptureConfig, firstId: number, tailId: number): string {
  if (f.id === firstId) return 'first';
  if (f.id === tailId) return 'tail';
  return f.travel === null
    ? `t${Math.floor(f.time / config.sweepUnsureEveryMs)}`
    : `d${Math.floor(f.travel / config.sweepBand)}`;
}

function leastNeeded(
  kept: readonly SweepFrame[],
  config: CaptureConfig,
  stay: ReadonlySet<number> = new Set(),
): SweepFrame | null {
  const sure = kept.filter((f) => f.travel !== null).sort((a, b) => a.travel! - b.travel!);
  const unsure = kept.filter((f) => f.travel === null).sort((a, b) => a.time - b.time);
  let worst: SweepFrame | null = null;
  let gap = Number.POSITIVE_INFINITY;
  const consider = (
    list: readonly SweepFrame[],
    metric: (f: SweepFrame) => number,
    scale: number,
  ) => {
    for (let k = 1; k < list.length - 1; k += 1) {
      if (stay.has(list[k]!.id)) continue;
      const g = (metric(list[k + 1]!) - metric(list[k - 1]!)) * scale;
      // On a tie the less sharp one goes.
      if (g < gap || (g === gap && worst !== null && quality(list[k]!) < quality(worst))) {
        gap = g;
        worst = list[k]!;
      }
    }
  };
  consider(sure, (f) => f.travel!, 1);
  consider(unsure, (f) => f.time, config.sweepBand / config.sweepUnsureEveryMs);
  if (worst === null) {
    // Too few to have a middle: the oldest unsure frame, else the least sharp.
    const free = kept.filter((f) => !stay.has(f.id));
    worst =
      free.find((f) => f.travel === null) ??
      [...free].sort((a, b) => quality(a) - quality(b))[0] ??
      null;
  }
  return worst;
}

type RecentLook = SweepState['recent'][number];

function sweepRates(
  recent: readonly RecentLook[],
  lastSecond: readonly RecentLook[],
  now: number,
  travel: number,
): { speed: number | null; fps: number | null } {
  const first = lastSecond[0]!;
  const span = (now - first.time) / 1_000;
  const fpsSpan = (now - recent[0]!.time) / 1_000;
  return {
    speed: span >= 0.25 ? (travel - first.travel) / span : null,
    fps: recent.length >= 4 && fpsSpan > 0 ? (recent.length - 1) / fpsSpan : null,
  };
}

function sweepPace(
  recent: readonly RecentLook[],
  lastSecond: readonly RecentLook[],
  speed: number | null,
  config: CaptureConfig,
): SweepPace {
  const sharpValues = recent.flatMap((r) => (r.sharpness === null ? [] : [r.sharpness]));
  const base = quantile(sharpValues, config.sharpQuantile);
  const blurred = lastSecond.filter(
    (r) => r.sharpness !== null && base !== null && r.sharpness < base * config.sharpRatio,
  ).length;
  const blurShare = lastSecond.length >= 3 ? blurred / lastSecond.length : 0;
  const fast = speed !== null && speed > config.sweepMaxSpeed;
  return fast || blurShare > config.sweepBlurShare ? 'slower' : 'ok';
}

function tailLoser(
  kept: readonly SweepFrame[],
  tailId: number | null,
  firstId: number,
  config: CaptureConfig,
): SweepFrame | null {
  const tail = kept.find((f) => f.id === tailId && f.id !== firstId);
  if (tail === undefined) return null;
  const band = bandOf(tail, config, firstId, -1);
  const rival = kept.find((f) => f.id !== tail.id && bandOf(f, config, firstId, -1) === band);
  if (rival === undefined) return null;
  return quality(tail) > quality(rival) ? rival : tail;
}

function keepFrame(
  state: SweepState,
  frame: SweepFrame,
  config: CaptureConfig,
): { kept: SweepFrame[]; release: number[] } {
  const firstId = state.firstId ?? frame.id;
  const release: number[] = [];
  let kept = [...state.kept];
  const loser = tailLoser(kept, state.tailId, firstId, config);
  if (loser !== null) {
    release.push(loser.id);
    kept = kept.filter((f) => f.id !== loser.id);
  }
  kept.push(frame);
  while (kept.length > config.sweepMaxKept) {
    const out = leastNeeded(kept, config, new Set([firstId, frame.id]));
    if (out === null) break;
    release.push(out.id);
    kept = kept.filter((f) => f.id !== out.id);
  }
  return { kept, release };
}

function sweepEnd(
  keptAny: boolean,
  paperSeen: number | null,
  stillSince: number | null,
  reach: number,
  now: number,
  config: CaptureConfig,
): SweepEnd | null {
  if (keptAny && paperSeen !== null && now - paperSeen >= config.sweepEndNoPaperMs) {
    return 'paper_gone';
  }
  if (reach >= 1 && stillSince !== null && now - stillSince >= config.sweepEndStillMs) {
    return 'still';
  }
  return null;
}

function sharpRange(
  state: SweepState,
  sharp: number | null,
): { sharpMin: number | null; sharpMax: number | null } {
  if (sharp === null) return { sharpMin: state.sharpMin, sharpMax: state.sharpMax };
  return {
    sharpMin: Math.min(state.sharpMin ?? sharp, sharp),
    sharpMax: Math.max(state.sharpMax ?? sharp, sharp),
  };
}

export function stepSweep(state: SweepState, look: SweepLook, config: CaptureConfig): SweepStep {
  const now = look.time;
  const id = state.nextId;
  const step = look.paper ? look.step : null;
  const sure = step !== null;
  const travel = state.travel + (step ?? 0);
  const reach = Math.max(state.reach, travel);
  const recent = [
    ...state.recent.filter((r) => now - r.time <= 2_000),
    { time: now, travel, sharpness: look.paper ? look.sharpness : null },
  ];
  const lastSecond = recent.filter((r) => now - r.time <= 1_000);
  const { speed, fps } = sweepRates(recent, lastSecond, now, travel);
  const pace = sweepPace(recent, lastSecond, speed, config);

  // Keep the best frame of its band.
  const keep = look.paper;
  const frame: SweepFrame = {
    id,
    time: now,
    travel: sure || state.looks === 0 ? travel : null,
    sharpness: look.sharpness ?? 0,
    coverage: look.framed ? 1 : 0.5,
  };
  const { kept, release } = keep
    ? keepFrame(state, frame, config)
    : { kept: [...state.kept], release: [] };
  const released = release.filter((r) => r !== id).length;

  const paperSeen = look.paper ? now : state.paperSeen;
  const still = speed !== null && Math.abs(speed) < config.sweepStillSpeed && look.paper;
  const stillSince = still ? (state.stillSince ?? now) : null;
  return {
    state: {
      ...state,
      started: state.started ?? now,
      travel,
      reach,
      kept,
      looks: state.looks + 1,
      dropped: state.dropped + released,
      recent,
      paperSeen,
      stillSince,
      lost: look.paper && look.step === null && state.looks > 0,
      ...sharpRange(state, look.paper ? look.sharpness : null),
      nextId: id + 1,
      firstId: state.firstId ?? (keep ? id : null),
      tailId: keep ? id : state.tailId,
    },
    id,
    keep,
    release,
    pace,
    speed,
    fps,
    end: sweepEnd(kept.length > 0, paperSeen, stillSince, reach, now, config),
  };
}

/**
 * One look of the sweep from the analysis of a picture: the step down from the last look is
 * measured on the row profiles. `framed` is true when the framing has no issue.
 */
export function stepSweepLook(
  state: SweepState,
  look: FrameAnalysis,
  framed: boolean,
  now: number,
  config: CaptureConfig,
): SweepStep {
  const paper = look.paper !== null;
  let step: number | null = null;
  let shift: number | null = null;
  if (paper && state.profile !== null) {
    const match = trackTravel(state.profile, look.profile, state.shift, config);
    if (match !== null) {
      shift = match.shift;
      step = match.shift / Math.max(1, look.profile.rows);
    }
  } else if (paper) step = 0;
  const out = stepSweep(
    state,
    { time: now, paper, framed, sharpness: look.sharpness, step },
    config,
  );
  return {
    ...out,
    state: { ...out.state, profile: paper ? copyProfile(look.profile) : state.profile, shift },
  };
}

/**
 * The frames to read, out of the candidates of a sweep: the fewest that cover the travel from the
 * top to the bottom with about `sweepOverlap` in common between neighbours, sharp ones first, and
 * every frame whose travel is not sure (the merge places those by their lines).
 */
export function chooseSweepFrames(
  candidates: readonly SweepFrame[],
  config: CaptureConfig,
  max: number = config.sweepMaxKept,
): SweepFrame[] {
  const usable = candidates.filter((f) => f.coverage > 0);
  const sure = usable
    .filter((f) => f.travel !== null)
    .sort((a, b) => a.travel! - b.travel! || a.time - b.time);
  const chosen = sure.length > 0 ? coverTravel(sure, config) : [];
  const unsure = usable.filter((f) => f.travel === null);
  let out = [...chosen, ...unsure];
  while (out.length > max) {
    const worst = leastNeeded(out, config);
    if (worst === null) break;
    out = out.filter((f) => f.id !== worst.id);
  }
  return out.sort((a, b) => a.time - b.time);
}

function pickSharp(list: readonly SweepFrame[], far: boolean, config: CaptureConfig): SweepFrame {
  const best = Math.max(...list.map(quality));
  const good = list.filter((f) => quality(f) >= best * config.sweepSharpKeep);
  return (far ? good[good.length - 1] : good[0])!;
}

function coverTravel(sure: readonly SweepFrame[], config: CaptureConfig): SweepFrame[] {
  const top = sure[0]!.travel!;
  const bottom = sure[sure.length - 1]!.travel!;
  // The top: a frame at most a few rows below the highest one, so no row above is lost.
  let current = pickSharp(
    sure.filter((f) => f.travel! <= top + config.sweepTopSlack),
    false,
    config,
  );
  const chosen = [current];
  while (current.travel! < bottom) {
    current = nextFrame(sure, current.travel!, bottom, config);
    chosen.push(current);
  }
  return chosen;
}

function nextFrame(
  sure: readonly SweepFrame[],
  from: number,
  bottom: number,
  config: CaptureConfig,
): SweepFrame {
  const reach = 1 - config.sweepOverlap;
  const ahead = sure.filter((f) => f.travel! > from);
  const inReach = ahead.filter(
    (f) => f.travel! >= from + config.sweepMinStep && f.travel! <= from + reach,
  );
  if (inReach.length > 0) {
    // The bottom frame itself when it is in reach: the last piece must show the end.
    const last = inReach.filter((f) => f.travel! >= bottom - config.sweepMinStep);
    return pickSharp(last.length > 0 ? last : inReach, true, config);
  }
  const beyond = ahead.filter((f) => f.travel! > from + reach);
  // A gap wider than a picture: the nearest frame past it. Or only small steps are left: the last
  // one, so the bottom rows are not lost.
  return beyond.length > 0 ? beyond[0]! : pickSharp(ahead.slice(-1), true, config);
}
