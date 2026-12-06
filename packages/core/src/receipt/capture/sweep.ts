/*
 * The sweep of the receipt camera (02 Architecture 13.4, 04 Algorithms 3.15). Pure. The member
 * taps Start and moves the phone down the receipt without stopping; every look is scored, and the
 * sharpest look of each short stretch of travel is kept. At the end the fewest kept frames that
 * cover the receipt with some overlap are chosen, sharp ones first, and go to the reader like
 * photos.
 *
 * The travel is followed from look to look on the row profiles (travel.ts). When a look cannot be
 * matched to the one before (a fast move, a hand over the paper), the travel is unsure: the sweep
 * keeps going and keeps one frame every so often instead, so the reader still sees every part and
 * the merge places those frames by their lines.
 */

import type { FrameAnalysis } from './analyze';
import type { CaptureConfig } from './config';
import { quantile } from './trigger';
import { copyProfile, trackTravel, type RowProfile } from './travel';

/** One kept frame, or one candidate for the choice at the end. */
export interface SweepFrame {
  readonly id: number;
  readonly time: number;
  /** Travel down the receipt in picture heights since the start, or null when not sure. */
  readonly travel: number | null;
  readonly sharpness: number;
  /** How well the paper is framed: 1 well, a half with a framing issue, 0 no paper. */
  readonly coverage: number;
}

/** One look as the sweep sees it. */
export interface SweepLook {
  readonly time: number;
  readonly paper: boolean;
  /** True when the framing has no issue (light, glare, distance, tilt). */
  readonly framed: boolean;
  readonly sharpness: number | null;
  /** Picture heights moved down since the last look, or null when the move is not known. */
  readonly step: number | null;
}

export type SweepPace = 'ok' | 'slower';
export type SweepEnd = 'paper_gone' | 'still';

export interface SweepState {
  readonly started: number | null;
  /** Travel since the start, in picture heights (only the sure steps add up). */
  readonly travel: number;
  /** The farthest travel reached. */
  readonly reach: number;
  readonly kept: readonly SweepFrame[];
  /** Frames looked at and frames released (kept for a while, then replaced or over the cap). */
  readonly looks: number;
  readonly dropped: number;
  /** Recent looks: time, travel, sharpness (for pace, fps and the end). */
  readonly recent: readonly { time: number; travel: number; sharpness: number | null }[];
  readonly paperSeen: number | null;
  readonly stillSince: number | null;
  /** True while the last look could not be matched to the one before. */
  readonly lost: boolean;
  readonly sharpMin: number | null;
  readonly sharpMax: number | null;
  readonly nextId: number;
  /** The first kept frame and the newest one: both stay, so the ends are always shown. */
  readonly firstId: number | null;
  readonly tailId: number | null;
  /** For `stepSweepLook`: the last profile and shift in rows. */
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
  /** True: keep this look's frame (as a compressed still), under `id`. */
  readonly keep: boolean;
  /** Ids of kept frames to release now. */
  readonly release: readonly number[];
  readonly pace: SweepPace;
  /** Speed in picture heights per second over the last second, or null. */
  readonly speed: number | null;
  /** Looks per second over the last two seconds, or null with too few. */
  readonly fps: number | null;
  /** Set when the sweep should end by itself. */
  readonly end: SweepEnd | null;
}

/** The quality of a frame for the choice: sharpness, less when the framing is not right. */
function quality(f: SweepFrame): number {
  return f.sharpness * f.coverage;
}

/**
 * The band of a frame: a stretch of travel, or a stretch of time when the travel is not sure.
 * The first frame and the newest one have a band of their own, so the ends are always kept.
 */
function bandOf(f: SweepFrame, config: CaptureConfig, firstId: number, tailId: number): string {
  if (f.id === firstId) return 'first';
  if (f.id === tailId) return 'tail';
  return f.travel === null
    ? `t${Math.floor(f.time / config.sweepUnsureEveryMs)}`
    : `d${Math.floor(f.travel / config.sweepBand)}`;
}

/**
 * The kept frame whose loss leaves the smallest gap: in travel for sure frames, in time (as
 * travel bands) for unsure ones. The first and the last kept frames stay.
 */
function leastNeeded(
  kept: readonly SweepFrame[],
  config: CaptureConfig,
  stay: ReadonlySet<number> = new Set(),
): SweepFrame | null {
  const sure = kept.filter((f) => f.travel !== null).sort((a, b) => a.travel! - b.travel!);
  const unsure = kept.filter((f) => f.travel === null).sort((a, b) => a.time - b.time);
  let worst: SweepFrame | null = null;
  let gap = Number.POSITIVE_INFINITY;
  const consider = (list: readonly SweepFrame[], at: (f: SweepFrame) => number, scale: number) => {
    for (let k = 1; k < list.length - 1; k += 1) {
      if (stay.has(list[k]!.id)) continue;
      const g = (at(list[k + 1]!) - at(list[k - 1]!)) * scale;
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

/** One look of the sweep. */
export function stepSweep(state: SweepState, look: SweepLook, config: CaptureConfig): SweepStep {
  const now = look.time;
  const id = state.nextId;
  const started = state.started ?? now;
  const sure = look.paper && look.step !== null;
  const travel = state.travel + (sure ? (look.step as number) : 0);
  const reach = Math.max(state.reach, travel);
  const recent = [
    ...state.recent.filter((r) => now - r.time <= 2_000),
    { time: now, travel, sharpness: look.paper ? look.sharpness : null },
  ];
  const lastSecond = recent.filter((r) => now - r.time <= 1_000);
  const first = lastSecond[0]!;
  const span = (now - first.time) / 1_000;
  const speed = span >= 0.25 ? (travel - first.travel) / span : null;
  const fpsSpan = (now - recent[0]!.time) / 1_000;
  const fps = recent.length >= 4 && fpsSpan > 0 ? (recent.length - 1) / fpsSpan : null;

  // Blurred looks against the sweep's own sharp end.
  const sharpValues = recent.flatMap((r) => (r.sharpness === null ? [] : [r.sharpness]));
  const base = quantile(sharpValues, config.sharpQuantile);
  const blurred = lastSecond.filter(
    (r) => r.sharpness !== null && base !== null && r.sharpness < base * config.sharpRatio,
  ).length;
  const blurShare = lastSecond.length >= 3 ? blurred / lastSecond.length : 0;
  const pace: SweepPace =
    (speed !== null && speed > config.sweepMaxSpeed) || blurShare > config.sweepBlurShare
      ? 'slower'
      : 'ok';

  // Keep the best frame of its band.
  let kept = [...state.kept];
  const release: number[] = [];
  let keep = false;
  if (look.paper) {
    const frame: SweepFrame = {
      id,
      time: now,
      travel: sure || state.looks === 0 ? travel : null,
      sharpness: look.sharpness ?? 0,
      coverage: look.framed ? 1 : 0.5,
    };
    const firstId = state.firstId ?? id;
    // The newest frame so far gives up its own band: it stays only as the best of its stretch.
    const tail = kept.find((f) => f.id === state.tailId && f.id !== firstId);
    if (tail !== undefined) {
      const band = bandOf(tail, config, firstId, -1);
      const rival = kept.find((f) => f.id !== tail.id && bandOf(f, config, firstId, -1) === band);
      const loser = rival === undefined ? null : quality(tail) > quality(rival) ? rival : tail;
      if (loser !== null) {
        release.push(loser.id);
        kept = kept.filter((f) => f.id !== loser.id);
      }
    }
    keep = true;
    kept.push(frame);
    while (kept.length > config.sweepMaxKept) {
      const out = leastNeeded(kept, config, new Set([firstId, id]));
      if (out === null) break;
      release.push(out.id);
      kept = kept.filter((f) => f.id !== out.id);
    }
  }
  const released = release.filter((r) => r !== id).length;

  // The end: the paper gone, or the phone still, after some way down.
  const paperSeen = look.paper ? now : state.paperSeen;
  const still = speed !== null && Math.abs(speed) < config.sweepStillSpeed && look.paper;
  const stillSince = still ? (state.stillSince ?? now) : null;
  let end: SweepEnd | null = null;
  if (kept.length > 0 && paperSeen !== null && now - paperSeen >= config.sweepEndNoPaperMs) {
    end = 'paper_gone';
  } else if (reach >= 1 && stillSince !== null && now - stillSince >= config.sweepEndStillMs) {
    end = 'still';
  }

  const sharp = look.paper ? look.sharpness : null;
  return {
    state: {
      ...state,
      started,
      travel,
      reach,
      kept,
      looks: state.looks + 1,
      dropped: state.dropped + released + (look.paper && !keep ? 1 : 0),
      recent,
      paperSeen,
      stillSince,
      lost: look.paper && look.step === null && state.looks > 0,
      sharpMin: sharp === null ? state.sharpMin : Math.min(state.sharpMin ?? sharp, sharp),
      sharpMax: sharp === null ? state.sharpMax : Math.max(state.sharpMax ?? sharp, sharp),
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
    end,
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
 * every frame whose travel is not sure (the merge places those by their lines). At most `max`, in
 * the order they were taken. The travel may go back and forth: only where it reached counts.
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
  const chosen: SweepFrame[] = [];
  if (sure.length > 0) {
    const top = sure[0]!.travel!;
    const bottom = sure[sure.length - 1]!.travel!;
    const reach = 1 - config.sweepOverlap;
    /** The sharp enough frame of a list farthest down (or, for the top, nearest the top). */
    const pick = (list: readonly SweepFrame[], far: boolean): SweepFrame => {
      const best = Math.max(...list.map(quality));
      const good = list.filter((f) => quality(f) >= best * config.sweepSharpKeep);
      return (far ? good[good.length - 1] : good[0])!;
    };
    // The top: a frame at most a few rows below the highest one, so no row above is lost.
    let at = pick(
      sure.filter((f) => f.travel! <= top + config.sweepTopSlack),
      false,
    );
    chosen.push(at);
    while (at.travel! < bottom) {
      const from = at.travel!;
      const ahead = sure.filter((f) => f.travel! > from);
      const inReach = ahead.filter(
        (f) => f.travel! >= from + config.sweepMinStep && f.travel! <= from + reach,
      );
      let next: SweepFrame;
      if (inReach.length > 0) {
        // The bottom frame itself when it is in reach: the last piece must show the end.
        const last = inReach.filter((f) => f.travel! >= bottom - config.sweepMinStep);
        next = last.length > 0 ? pick(last, true) : pick(inReach, true);
      } else {
        const beyond = ahead.filter((f) => f.travel! > from + reach);
        // A gap wider than a picture: the nearest frame past it. Or only small steps are left:
        // the last one, so the bottom rows are not lost.
        next = beyond.length > 0 ? beyond[0]! : pick(ahead.slice(-1), true);
      }
      chosen.push(next);
      at = next;
    }
  }
  const unsure = usable.filter((f) => f.travel === null);
  let out = [...chosen, ...unsure];
  while (out.length > max) {
    const worst = leastNeeded(out, config);
    if (worst === null) break;
    out = out.filter((f) => f.id !== worst.id);
  }
  return out.sort((a, b) => a.time - b.time);
}

/** What the diagnostics show of a sweep. */
export interface SweepNumbers {
  readonly looks: number;
  readonly kept: number;
  readonly dropped: number;
  readonly travel: number;
  readonly sharpMin: number | null;
  readonly sharpMax: number | null;
}

export function sweepNumbers(state: SweepState): SweepNumbers {
  return {
    looks: state.looks,
    kept: state.kept.length,
    dropped: state.dropped,
    travel: state.reach,
    sharpMin: state.sharpMin,
    sharpMax: state.sharpMax,
  };
}
