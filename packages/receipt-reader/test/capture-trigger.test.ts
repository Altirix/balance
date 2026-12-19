import { describe, expect, it } from 'vitest';
import {
  CAPTURE_CONFIG,
  initialTriggerState,
  quantile,
  stepTrigger,
  triggerAfterShutter,
  type TriggerLook,
  type TriggerState,
  type TriggerStep,
} from '../src/index';

/*
 * The tolerant trigger of the receipt camera, on looks made up as numbers: a hand that is never
 * still, a dim room, a slow steady scroll, a fast scroll that stops. In each, a photo comes within
 * a bounded time while paper is in view.
 */

const config = CAPTURE_CONFIG;
const FPS = 8;
const BOUND = config.relaxAfterMs + config.relaxSteps * config.relaxStepMs;

function seeded(seed: number): () => number {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

type Scene = (k: number, random: () => number, captured: boolean) => Omit<TriggerLook, 'time'>;

/** Runs a scene for `ms` and returns the times of the photos and every step. */
function run(scene: Scene, ms: number, seed = 1, fps = FPS) {
  const random = seeded(seed);
  let state: TriggerState = initialTriggerState;
  const shots: number[] = [];
  const steps: TriggerStep[] = [];
  for (let k = 0; (k * 1000) / fps <= ms; k += 1) {
    const time = (k * 1000) / fps;
    const step = stepTrigger(state, { time, ...scene(k, random, shots.length > 0) }, config);
    steps.push(step);
    state = step.state;
    if (step.fire) shots.push(time);
  }
  return { shots, steps };
}

const base = { paper: true, framing: null, moved: null, lost: false } as const;

const scenes: Record<string, Scene> = {
  // Hand tremor: motion always a few times the old fixed bar, sharpness jittering.
  'never perfectly still': (k, r) => ({
    ...base,
    motion: k === 0 ? null : 6 + r() * 6,
    sharpness: 0.05 + r() * 0.04,
  }),
  // A dim room: the framing says dark, the print is soft and noisy.
  dim: (k, r) => ({
    ...base,
    framing: 'dark',
    motion: k === 0 ? null : 2 + r() * 3,
    sharpness: 0.02 + r() * 0.02,
  }),
  // A slow steady scroll down: always some motion, sharpness a little lower than when still.
  'slow steady scroll': (k, r, captured) => ({
    ...base,
    motion: k === 0 ? null : 4 + r(),
    sharpness: 0.08 + r() * 0.02,
    moved: captured ? k % 8 >= 4 : null,
  }),
  // A fast scroll for a second (blurred, big motion), then the phone stops.
  'fast scroll then stop': (k, r) => ({
    ...base,
    motion: k === 0 ? null : k < FPS ? 25 + r() * 10 : 1 + r(),
    sharpness: k < FPS ? 0.02 + r() * 0.01 : 0.12 + r() * 0.02,
  }),
};

describe('tolerant trigger', () => {
  it.each(Object.keys(scenes))('takes a first photo within the bound: %s', (name) => {
    for (let seed = 1; seed <= 20; seed += 1) {
      const { shots } = run(scenes[name] as Scene, BOUND + 500, seed);
      expect(shots.length).toBeGreaterThanOrEqual(1);
      expect(shots[0]).toBeLessThanOrEqual(BOUND);
    }
  });

  it('takes a good steady look quickly, without the relaxation', () => {
    const { shots } = run(
      (k, r) => ({ ...base, motion: k === 0 ? null : 1 + r(), sharpness: 0.1 + r() * 0.01 }),
      2000,
    );
    expect(shots[0]).toBeLessThanOrEqual(config.holdWindowMs);
  });

  it('waits for the sharp end after a fast scroll, rather than a blurred look', () => {
    const { shots, steps } = run(scenes['fast scroll then stop'] as Scene, 3000);
    expect(shots[0]).toBeGreaterThanOrEqual(1000);
    // The blurred looks are held back for being blurred or moving.
    const early = steps.slice(1, FPS).map((s) => s.wait);
    expect(early.every((w) => w === 'steady' || w === 'sharp' || w === 'hold')).toBe(true);
  });

  it('one bad look does not start the hold again (k of n)', () => {
    const { shots } = run(
      (k) => ({ ...base, motion: k === 0 ? null : k === 3 ? 40 : 1, sharpness: 0.1 }),
      2000,
    );
    expect(shots[0]).toBeLessThanOrEqual(config.holdWindowMs + 250);
  });

  it('never fires with no paper, and starts the clock again when paper comes back', () => {
    const { shots } = run(
      (k) => ({ ...base, paper: k >= 40, motion: k === 0 ? null : 30, sharpness: 0.01 }),
      5000 + BOUND,
    );
    expect(shots[0]).toBeGreaterThanOrEqual(5000);
    expect(shots[0]).toBeLessThanOrEqual(5000 + BOUND);
  });

  it('relaxes step by step and lets framing pass from the soft step', () => {
    const { steps } = run(
      (k) => ({ ...base, framing: 'flat', motion: k === 0 ? null : 1, sharpness: 0.1 }),
      BOUND,
    );
    const levelAt = (ms: number) => steps[Math.floor((ms * FPS) / 1000)]?.numbers.level;
    expect(levelAt(config.relaxAfterMs - 200)).toBe(0);
    expect(levelAt(config.relaxAfterMs + 10)).toBe(1);
    expect(levelAt(config.relaxAfterMs + config.relaxStepMs + 10)).toBe(2);
    const first = steps.findIndex((s) => s.fire);
    expect(steps[first]?.numbers.level).toBeGreaterThanOrEqual(config.relaxSoftStep);
    // Before the soft step the framing holds it back.
    expect(steps[4]?.wait).toBe('framing');
  });

  it('at the last step takes the sharpest recent look from the ring', () => {
    const sharp = [0.05, 0.05, 0.2, 0.05, 0.05];
    const { steps } = run(
      (k) => ({
        ...base,
        framing: 'flat',
        motion: k === 0 ? null : 1,
        // One very sharp look 1.2 s before the bound, soft ones around it.
        sharpness: (k * 1000) / FPS === BOUND - 1250 ? (sharp[2] as number) : 0.05,
      }),
      BOUND,
    );
    const fired = steps.find((s) => s.fire);
    expect(fired?.frame).toBe('best');
    const bestTime = BOUND - 1250;
    const best = steps.find((s) => s.state.samples.at(-1)?.time === bestTime);
    expect(fired?.bestId).toBe(best?.id);
    expect(best?.keep).toBe(true);
  });

  it('after a photo, a move down takes the next without waiting for stillness', () => {
    const { shots } = run(
      (k, r, captured) => ({
        ...base,
        motion: k === 0 ? null : captured ? 10 + r() * 5 : 1,
        sharpness: 0.1,
        moved: captured ? k > 12 : null,
      }),
      3000,
    );
    expect(shots.length).toBeGreaterThanOrEqual(2);
    expect((shots[1] as number) - (13 * 1000) / FPS).toBeLessThanOrEqual(500);
  });

  it('while lost it waits, then takes one photo placed by reading', () => {
    let state = triggerAfterShutter(initialTriggerState, 0);
    const steps: TriggerStep[] = [];
    for (let t = 0; t <= 6000; t += 125) {
      const step = stepTrigger(
        state,
        { ...base, time: t, motion: 1, sharpness: 0.1, moved: null, lost: true },
        config,
      );
      steps.push(step);
      state = step.state;
    }
    const fired = steps.filter((s) => s.fire);
    expect(fired).toHaveLength(1);
    expect(fired[0]?.placedByReading).toBe(true);
    expect(steps[0]?.wait).toBe('lost');
  });

  it('with auto off never fires, and says the shutter is the way', () => {
    let state = initialTriggerState;
    const waits: (string | null)[] = [];
    for (let t = 0; t <= 6000; t += 125) {
      const step = stepTrigger(
        state,
        { ...base, time: t, motion: 1, sharpness: 0.1 },
        config,
        false,
      );
      expect(step.fire).toBe(false);
      state = step.state;
      waits.push(step.wait);
    }
    // From the second frame on, the trigger waits for a manual capture.
    expect(new Set(waits.slice(1))).toEqual(new Set(['manual']));
  });

  it('quantile', () => {
    expect(quantile([], 0.5)).toBeNull();
    expect(quantile([3, 1, 2], 0.5)).toBe(2);
    expect(quantile([1, 2, 3, 4, 5], 0.8)).toBe(4);
  });
});
