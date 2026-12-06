import { describe, expect, it } from 'vitest';
import {
  CAPTURE_CONFIG,
  chooseSweepFrames,
  initialSweepState,
  stepSweep,
  type SweepFrame,
  type SweepLook,
  type SweepState,
  type SweepStep,
} from '../../src/receipt/index';

/*
 * The sweep of the receipt camera: the choice of frames at the end (tables and a property), and
 * the recorder that keeps the sharpest frame of each stretch of travel as the phone moves.
 */

const config = CAPTURE_CONFIG;

/** Seeded numbers in [0, 1). */
function seeded(seed: number): () => number {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const frame = (id: number, travel: number | null, sharpness = 1, coverage = 1): SweepFrame => ({
  id,
  time: id * 100,
  travel,
  sharpness,
  coverage,
});

/** The parts of the travel from `top` to `bottom + 1` that no chosen frame shows. */
function uncovered(chosen: readonly SweepFrame[], top: number, bottom: number): number {
  const spans = chosen
    .flatMap((f) => (f.travel === null ? [] : [[f.travel, f.travel + 1] as const]))
    .sort((a, b) => a[0] - b[0]);
  let at = top;
  let missing = 0;
  for (const [a, b] of spans) {
    if (a > at) missing += a - at;
    at = Math.max(at, b);
  }
  return missing + Math.max(0, bottom + 1 - at);
}

/** Least overlap of two neighbours (by travel) among the chosen frames. */
function leastOverlap(chosen: readonly SweepFrame[]): number {
  const t = chosen.flatMap((f) => (f.travel === null ? [] : [f.travel])).sort((a, b) => a - b);
  let least = 1;
  for (let k = 1; k < t.length; k += 1) least = Math.min(least, 1 - (t[k]! - t[k - 1]!));
  return least;
}

describe('choice of sweep frames', () => {
  it.each([
    ['one frame', [frame(1, 0)], [1]],
    ['a still phone: one frame', [frame(1, 0), frame(2, 0.01), frame(3, 0.02)], [1, 3]],
    [
      'a steady sweep of 3 heights: about 0.65 apart',
      Array.from({ length: 31 }, (_v, i) => frame(i + 1, i / 10)),
      [1, 7, 13, 19, 25, 31],
    ],
    [
      'a sharper frame a little higher wins over a blurred one at the reach',
      [frame(1, 0), frame(2, 0.5, 1), frame(3, 0.65, 0.3), frame(4, 1.1), frame(5, 1.6)],
      [1, 2, 4, 5],
    ],
    [
      'frames with no paper are never chosen',
      [frame(1, 0), frame(2, 0.6, 1, 0), frame(3, 0.6), frame(4, 1.2)],
      [1, 3, 4],
    ],
    [
      'unsure frames are all kept',
      [frame(1, 0), frame(2, null), frame(3, null), frame(4, 0.5)],
      [1, 2, 3, 4],
    ],
  ] as const)('%s', (_name, frames, ids) => {
    expect(chooseSweepFrames(frames, config).map((f) => f.id)).toEqual(ids);
  });

  it('the first small frames at the top give way to the sharpest near the top', () => {
    const frames = [frame(1, 0, 0.3), frame(2, 0.01, 1), frame(3, 0.6), frame(4, 1.0)];
    expect(chooseSweepFrames(frames, config)[0]?.id).toBe(2);
  });

  it('keeps the bottom: the last piece shows the end of the travel', () => {
    const frames = [frame(1, 0), frame(2, 0.6), frame(3, 0.7)];
    const chosen = chooseSweepFrames(frames, config);
    expect(chosen.at(-1)?.id).toBe(3);
  });

  it('bridges a gap wider than a picture with the nearest frame past it', () => {
    const frames = [frame(1, 0), frame(2, 0.5), frame(3, 2.5), frame(4, 3)];
    expect(chooseSweepFrames(frames, config).map((f) => f.id)).toEqual([1, 2, 3, 4]);
  });

  it('never chooses more than the cap', () => {
    const frames = [
      ...Array.from({ length: 40 }, (_v, i) => frame(i + 1, i * 0.6)),
      ...Array.from({ length: 10 }, (_v, i) => frame(100 + i, null)),
    ];
    expect(chooseSweepFrames(frames, config, 12)).toHaveLength(12);
  });

  it('property: covers the travel with overlap, prefers sharp frames, under the cap', () => {
    let chosenQuality = 0;
    let offeredQuality = 0;
    for (let seed = 1; seed <= 300; seed += 1) {
      const random = seeded(seed);
      const length = 1 + random() * 6;
      const frames: SweepFrame[] = [];
      let travel = 0;
      let id = 1;
      // A sweep down with jitter and the odd step back: travel is not monotonic.
      while (travel < length) {
        frames.push({
          id,
          time: id * 33,
          travel,
          sharpness: 0.2 + random(),
          coverage: random() < 0.1 ? 0.5 : 1,
        });
        id += 1;
        travel += random() < 0.1 ? -random() * 0.1 : random() * 0.06;
        travel = Math.max(0, travel);
      }
      const top = Math.min(...frames.map((f) => f.travel!));
      const bottom = Math.max(...frames.map((f) => f.travel!));
      const chosen = chooseSweepFrames(frames, config);
      expect(chosen.length).toBeLessThanOrEqual(config.sweepMaxKept);
      // Every part shows (the first frame may start a row below the top); neighbours share at
      // least the aim.
      expect(uncovered(chosen, top + config.sweepTopSlack, bottom)).toBeCloseTo(0, 6);
      expect(leastOverlap(chosen)).toBeGreaterThanOrEqual(config.sweepOverlap - 1e-9);
      // Few: about one per (1 - overlap) of travel, plus the ends.
      expect(chosen.length).toBeLessThanOrEqual(
        Math.ceil((bottom - top) / config.sweepMinStep) + 1,
      );
      expect(chosen.length).toBeLessThanOrEqual(
        Math.ceil((bottom - top) / ((1 - config.sweepOverlap) / 2)) + 2,
      );
      // Sharp: over all seeds the chosen frames are sharper than the frames on offer.
      const q = (f: SweepFrame) => f.sharpness * f.coverage;
      chosenQuality += chosen.reduce((t, f) => t + q(f), 0) / chosen.length;
      offeredQuality += frames.reduce((t, f) => t + q(f), 0) / frames.length;
      // Taken order.
      expect(chosen.map((f) => f.time)).toEqual(
        [...chosen.map((f) => f.time)].sort((a, b) => a - b),
      );
    }
    expect(chosenQuality / offeredQuality).toBeGreaterThan(1.15);
  });
});

/** Runs looks through the recorder. */
function run(looks: readonly SweepLook[], state: SweepState = initialSweepState) {
  const steps: SweepStep[] = [];
  let s = state;
  for (const look of looks) {
    const step = stepSweep(s, look, config);
    steps.push(step);
    s = step.state;
  }
  return { state: s, steps };
}

/** Looks of a sweep at `fps` for `ms`, moving `speed` picture heights per second. */
function sweepLooks(options: {
  ms: number;
  fps: number;
  speed: number;
  sharp?: (k: number) => number;
  lose?: (k: number) => boolean;
  paper?: (k: number) => boolean;
  start?: number;
}): SweepLook[] {
  const n = Math.floor((options.ms * options.fps) / 1000);
  return Array.from({ length: n }, (_v, k) => ({
    time: (options.start ?? 0) + (k * 1000) / options.fps,
    paper: options.paper?.(k) ?? true,
    framed: true,
    sharpness: options.sharp?.(k) ?? 0.5,
    step: k === 0 ? 0 : options.lose?.(k) === true ? null : options.speed / options.fps,
  }));
}

describe('sweep recorder', () => {
  it('keeps the sharpest frame of each band and releases the others', () => {
    const { state, steps } = run(
      sweepLooks({ ms: 4000, fps: 15, speed: 0.25, sharp: (k) => 0.3 + ((k * 7) % 5) / 10 }),
    );
    // One frame per band, and the first and newest frames.
    const bands = Math.ceil(state.reach / config.sweepBand) + 2;
    expect(state.kept.length).toBeLessThanOrEqual(bands);
    const released = steps.flatMap((s) => s.release);
    expect(new Set(released).size).toBe(released.length);
    expect(state.looks).toBe(state.kept.length + state.dropped);
    for (const f of state.kept) expect(released).not.toContain(f.id);
  });

  it('never keeps more than the cap', () => {
    const { state } = run(sweepLooks({ ms: 30_000, fps: 15, speed: 0.4 }));
    expect(state.kept.length).toBeLessThanOrEqual(config.sweepMaxKept);
    // The cap thins evenly: the kept frames still reach both ends.
    const t = state.kept.map((f) => f.travel!).sort((a, b) => a - b);
    expect(t[0]).toBe(0);
    expect(t.at(-1)!).toBeGreaterThan(state.reach - 2 * config.sweepBand);
  });

  it('keeps going when the travel is lost, with a frame every so often', () => {
    const { state, steps } = run(
      sweepLooks({ ms: 3000, fps: 15, speed: 0.3, lose: (k) => k >= 15 && k < 30 }),
    );
    expect(steps[20]?.state.lost).toBe(true);
    expect(steps[40]?.state.lost).toBe(false);
    const unsure = state.kept.filter((f) => f.travel === null);
    expect(unsure.length).toBeGreaterThanOrEqual(1);
    expect(unsure.length).toBeLessThanOrEqual(Math.ceil(1000 / config.sweepUnsureEveryMs) + 1);
  });

  it('asks for a slower pace when moving fast or when the looks are blurred', () => {
    const fast = run(sweepLooks({ ms: 2000, fps: 15, speed: 0.9 }));
    expect(fast.steps.at(-1)?.pace).toBe('slower');
    const calm = run(sweepLooks({ ms: 2000, fps: 15, speed: 0.25 }));
    expect(calm.steps.at(-1)?.pace).toBe('ok');
    const smeared = run(
      sweepLooks({ ms: 3000, fps: 15, speed: 0.25, sharp: (k) => (k < 20 ? 0.8 : 0.2) }),
    );
    // A second of blur against the sharp looks before it.
    expect(smeared.steps[32]?.pace).toBe('slower');
  });

  it('measures the looks per second', () => {
    const { steps } = run(sweepLooks({ ms: 3000, fps: 12, speed: 0.2 }));
    expect(steps.at(-1)?.fps).toBeCloseTo(12, 0);
  });

  it('ends by itself when the paper leaves the view', () => {
    const { steps } = run(sweepLooks({ ms: 5000, fps: 10, speed: 0.3, paper: (k) => k < 30 }));
    const end = steps.findIndex((s) => s.end !== null);
    expect(steps[end]?.end).toBe('paper_gone');
    expect(end).toBeGreaterThanOrEqual(30 + 9);
    expect(end).toBeLessThanOrEqual(30 + 11);
  });

  it('ends by itself when the phone stays still at the end, not at the start', () => {
    const stillFirst = run(sweepLooks({ ms: 5000, fps: 10, speed: 0 }));
    expect(stillFirst.steps.some((s) => s.end !== null)).toBe(false);
    const moved = run(sweepLooks({ ms: 5000, fps: 10, speed: 0.4 }));
    const stop = run(sweepLooks({ ms: 5000, fps: 10, speed: 0, start: 5000 }), moved.state);
    expect(stop.steps.find((s) => s.end !== null)?.end).toBe('still');
  });

  it('the kept frames give a covering choice at the end', () => {
    const { state } = run(
      sweepLooks({ ms: 12_000, fps: 15, speed: 0.3, sharp: (k) => 0.3 + (k % 4) / 8 }),
    );
    const chosen = chooseSweepFrames(state.kept, config);
    expect(uncovered(chosen, 0, state.reach)).toBeCloseTo(0, 6);
    expect(chosen.length).toBeLessThan(state.kept.length);
  });
});
