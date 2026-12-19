import { describe, expect, it } from 'vitest';
import {
  afterCapture,
  CAPTURE_CONFIG,
  createFrameAnalyzer,
  estimateTravel,
  greyInto,
  initialCaptureState,
  framingIssue,
  previewLayout,
  rowProfile,
  sharpness,
  stepCapture,
  trackTravel,
  type CaptureOptions,
  type CaptureState,
  type FrameAnalysis,
  type RgbaFrame,
} from '../src/index';
import { blur, crop, mapPixels, receiptScene, type Rgb } from './capture-support';

/*
 * The guided receipt camera on synthetic pictures: a straight, a turned, and a tilted sheet, a
 * blurred, a dark, a glaring, and a covered one, and pictures moved down the receipt by a known
 * number of rows.
 */

const H = 420;
const config = CAPTURE_CONFIG;
const scene = receiptScene();

/** A look at a still picture: two looks at the same picture, so the motion is 0. */
function look(frame: RgbaFrame): FrameAnalysis {
  const analyzer = createFrameAnalyzer();
  analyzer.analyze(frame);
  return analyzer.analyze(frame);
}

const straight = (): RgbaFrame => crop(scene, 100, H);

describe('paper view', () => {
  it('finds a straight sheet that fills the width well, flat and not turned', () => {
    const a = look(straight());
    expect(a.paper).not.toBeNull();
    expect(a.paper?.fill ?? 0).toBeGreaterThan(0.68);
    expect(a.paper?.fill ?? 0).toBeLessThan(0.82);
    expect(a.paper?.touchesSides).toBe(false);
    expect(Math.abs(a.paper?.skewDegrees ?? 99)).toBeLessThan(2);
    expect(a.paper?.keystone ?? 99).toBeLessThan(0.05);
    expect(a.motion).toBe(0);
    expect(framingIssue(a, config)).toBeNull();
    // The outline is in shares of the picture.
    const [tl, tr, br, bl] = a.paper?.corners ?? [];
    expect(tl?.x ?? 0).toBeCloseTo(40 / 320, 1);
    expect(tr?.x ?? 0).toBeCloseTo(280 / 320, 1);
    expect(br?.y ?? 0).toBeGreaterThan(0.95);
    expect(bl?.x ?? 0).toBeCloseTo(40 / 320, 1);
  });

  it('finds nothing on an empty table', () => {
    const table = mapPixels(straight(), () => [150, 110, 70]);
    const a = look(table);
    expect(a.paper).toBeNull();
    expect(framingIssue(a, config)).toBe('find');
  });

  it('tells a turned sheet', () => {
    const turned = receiptScene({
      height: H,
      left: (y) => 10 + 0.2 * y,
      right: (y) => 230 + 0.2 * y,
    });
    const a = look(turned);
    expect(a.paper?.skewDegrees ?? 0).toBeGreaterThan(9);
    expect(framingIssue(a, config)).toBe('turn');
  });

  it('tells a tilted phone: the sheet is wider at the near end', () => {
    const tilted = receiptScene({
      height: H,
      left: (y) => 70 - 0.08 * y,
      right: (y) => 250 + 0.08 * y,
    });
    const a = look(tilted);
    expect(a.paper?.keystone ?? 0).toBeGreaterThan(config.keystoneMax);
    expect(Math.abs(a.paper?.skewDegrees ?? 99)).toBeLessThan(2);
    expect(framingIssue(a, config)).toBe('flat');
  });

  it('asks to move closer to a small sheet, and back from one past the sides', () => {
    const far = receiptScene({ height: H, left: () => 120, right: () => 200 });
    expect(framingIssue(look(far), config)).toBe('closer');
    const near = receiptScene({ height: H, left: () => -10, right: () => 330 });
    const a = look(near);
    // Paper from side to side: either no edges, or edges at the sides.
    expect(a.paper === null || a.paper.touchesSides || a.paper.fill > config.fillMax).toBe(true);
    // With edges found, the advice is to move back.
    expect(a.paper === null || framingIssue(a, config) === 'back').toBe(true);
  });
});

describe('light, glare, and cover', () => {
  it('tells a dark picture', () => {
    const dark = mapPixels(straight(), ([r, g, b]) => [r * 0.2, g * 0.2, b * 0.2]);
    const a = look(dark);
    expect(a.brightness).toBeLessThan(config.darkLevel);
    expect(framingIssue(a, config)).toBe('dark');
  });

  it('tells a glare spot on grey paper, but not white paper on its own', () => {
    const greyPaper = mapPixels(straight(), (c) => (c[0] === 235 ? ([205, 202, 198] as Rgb) : c));
    expect(look(greyPaper).glare).toBeLessThan(config.glareMax);
    expect(framingIssue(look(greyPaper), config)).toBeNull();
    const glare = mapPixels(greyPaper, (c, x, y) =>
      ((x - 160) / 50) ** 2 + ((y - 200) / 40) ** 2 < 1 ? [255, 255, 255] : c,
    );
    const a = look(glare);
    expect(a.glare).toBeGreaterThan(config.glareMax);
    expect(framingIssue(a, config)).toBe('glare');
    // Paper that is white all over is not glare.
    const white = mapPixels(straight(), (c) => (c[0] === 235 ? ([255, 255, 255] as Rgb) : c));
    expect(look(white).glare).toBe(0);
  });

  it('tells a finger over the paper, and not the print', () => {
    expect(look(straight()).cover).toBe(0);
    const finger = mapPixels(straight(), (c, x, y) =>
      x > 200 && x < 300 && y > 150 && y < 210 ? [205, 145, 115] : c,
    );
    const a = look(finger);
    expect(a.cover).toBeGreaterThan(config.coverMax);
    expect(framingIssue(a, config)).toBe('covered');
  });
});

describe('sharpness and motion', () => {
  it('scores a blurred picture below a sharp one, and blank paper as unknown', () => {
    const sharp = sharpness(greyInto(straight()), config);
    const soft = sharpness(greyInto(blur(straight(), 2, 3)), config);
    // The trigger judges sharpness against the session: the blurred one is under its bar.
    expect(soft ?? 1).toBeLessThan((sharp ?? 0) * config.sharpRatio);
    expect(framingIssue(look(blur(straight(), 2, 3)), config)).toBeNull();
    const blank = mapPixels(crop(scene, 100, 64), () => [235, 232, 228]);
    expect(sharpness(greyInto(blank), config)).toBeNull();
  });

  it('uses the detail crop for sharpness when given', () => {
    const analyzer = createFrameAnalyzer();
    const a = analyzer.analyze(straight(), blur(crop(scene, 200, 100), 2, 3));
    const b = createFrameAnalyzer().analyze(straight(), crop(scene, 200, 100));
    expect(a.sharpness ?? 1).toBeLessThan((b.sharpness ?? 0) * config.sharpRatio);
  });

  it('measures motion between two looks and none for the same picture', () => {
    const analyzer = createFrameAnalyzer();
    expect(analyzer.analyze(straight()).motion).toBeNull();
    expect(analyzer.analyze(straight()).motion).toBe(0);
    const moved = analyzer.analyze(crop(scene, 110, H));
    expect(moved.motion ?? 0).toBeGreaterThan(config.motionMax);
    expect(framingIssue(moved, config)).toBeNull();
    // A pause forgets the last look.
    analyzer.reset();
    expect(analyzer.analyze(straight()).motion).toBeNull();
  });
});

describe('travel between photos', () => {
  const profileAt = (y: number, s = scene) => {
    const frame = crop(s, y, H);
    return rowProfile(greyInto(frame), look(frame).paper?.edges ?? null, config);
  };

  it.each([0, 37, 150, 260, 300])('finds a move of %i rows down the receipt', (d) => {
    const match = estimateTravel(profileAt(100), profileAt(100 + d), { from: -200, to: H }, config);
    expect(match).not.toBeNull();
    expect(Math.abs((match?.shift ?? -999) - d)).toBeLessThanOrEqual(1);
    expect(match?.overlap ?? 0).toBeCloseTo((H - d) / H, 2);
  });

  it('finds a move up, and a move with the paper shifted sideways', () => {
    const up = trackTravel(profileAt(300), profileAt(240), null, config);
    expect(up?.shift).toBe(-60);
    const sideways = receiptScene({ left: () => 60, right: () => 300 });
    const match = trackTravel(profileAt(100), profileAt(220, sideways), 100, config);
    expect(Math.abs((match?.shift ?? 0) - 120)).toBeLessThanOrEqual(1);
  });

  it('finds no match when the photos have too little in common', () => {
    const match = trackTravel(profileAt(100), profileAt(100 + 400), null, config);
    expect(match === null || match.overlap < config.lostOverlap).toBe(true);
  });

  it('finds the move with light that falls off across the paper and sensor noise', () => {
    const shade = (frame: RgbaFrame) =>
      mapPixels(frame, ([r, g, b], x, y) => {
        const f = 0.7 + (0.3 * x) / 320;
        const noise = ((x * 7 + y * 13) % 9) - 4;
        return [r * f + noise, g * f + noise, b * f + noise];
      });
    const a = shade(crop(scene, 100, H));
    const b = shade(crop(scene, 100 + 270, H));
    const pa = rowProfile(greyInto(a), look(a).paper?.edges ?? null, config);
    const pb = rowProfile(greyInto(b), look(b).paper?.edges ?? null, config);
    const match = trackTravel(pa, pb, 250, config);
    expect(Math.abs((match?.shift ?? 0) - 270)).toBeLessThanOrEqual(1);
  });

  it('keeps near its guess when tracking', () => {
    const match = trackTravel(profileAt(100), profileAt(100 + 200), 190, config);
    expect(match?.shift).toBe(200);
  });
});

describe('the shutter', () => {
  const pan: CaptureOptions = { config, auto: true, max: 12 };
  /** Steps of one look repeated every 120 ms from `t0`, up to `until`. */
  function run(state: CaptureState, a: FrameAnalysis, t0: number, until: number, o = pan) {
    let s = state;
    for (let t = t0; t <= until; t += 120) {
      const step = stepCapture(s, a, t, o);
      if (step.capture) return { step, at: t };
      s = step.state;
    }
    return { step: stepCapture(s, a, until, o), at: null };
  }

  it('takes the first photo of a good still picture within half a second', () => {
    const { step, at } = run(initialCaptureState, look(straight()), 1_000, 4_000);
    expect(step.capture).toBe(true);
    expect((at ?? 0) - 1_000).toBeLessThanOrEqual(config.holdWindowMs);
  });

  it('a dark look says so, and with paper in view a photo still comes in bounded time', () => {
    const dark = look(mapPixels(straight(), ([r, g, b]) => [r * 0.25, g * 0.25, b * 0.25]));
    const first = stepCapture(initialCaptureState, dark, 0, pan);
    expect(first.guidance).toBe('dark');
    const { at } = run(initialCaptureState, dark, 0, 10_000);
    const bound = config.relaxAfterMs + config.relaxSteps * config.relaxStepMs;
    expect(at).not.toBeNull();
    expect(at ?? Infinity).toBeLessThanOrEqual(bound + 120);
  });

  it('never takes a photo by itself with auto capture off', () => {
    const { at, step } = run(initialCaptureState, look(straight()), 0, 10_000, {
      ...pan,
      auto: false,
    });
    expect(at).toBeNull();
    expect(step.guidance).toBe('hold');
  });

  it('guides down the receipt and takes the next photo at about a third overlap, still or not', () => {
    const first = afterCapture(initialCaptureState, look(straight()), 0);
    expect(first.taken).toBe(1);
    // Half way: keep going.
    const half = stepCapture(first, look(crop(scene, 100 + 150, H)), 1_000, pan);
    expect(half.guidance).toBe('pan');
    expect(half.capture).toBe(false);
    expect(half.progress ?? 0).toBeGreaterThan(0.4);
    expect(half.progress ?? 1).toBeLessThan(0.7);
    // About 30 percent left, the picture still moving: the photo comes without a wait.
    const analyzer = createFrameAnalyzer();
    analyzer.analyze(crop(scene, 100 + 280, H));
    const moving = analyzer.analyze(crop(scene, 100 + 290, H));
    expect(moving.motion ?? 0).toBeGreaterThan(config.motionMax);
    let s = half.state;
    let shot: ReturnType<typeof stepCapture> | null = null;
    for (let t = 1_120; t < 2_000 && shot === null; t += 120) {
      const step = stepCapture(s, moving, t, pan);
      if (step.capture) shot = step;
      s = step.state;
    }
    expect(shot).not.toBeNull();
    expect(shot?.travel?.overlap ?? 0).toBeLessThan(config.captureOverlapMax);
    expect(shot?.travel?.overlap ?? 0).toBeGreaterThan(config.lostOverlap);
    expect(shot?.progress ?? 0).toBeGreaterThan(0.95);
  });

  it('says the overlap is lost, finds it again, and takes one photo placed by reading', () => {
    const first = afterCapture(initialCaptureState, look(straight()), 0);
    const far = stepCapture(first, look(crop(scene, 100 + 395, H)), 1_000, pan);
    expect(far.guidance).toBe('lost');
    expect(far.capture).toBe(false);
    const back = stepCapture(far.state, look(crop(scene, 100 + 280, H)), 1_120, pan);
    expect(back.guidance).not.toBe('lost');
    const { step, at } = run(first, look(crop(scene, 100 + 395, H)), 1_000, 8_000);
    expect(at).not.toBeNull();
    expect((at ?? 0) - 1_000).toBeGreaterThanOrEqual(config.lostCaptureMs);
    expect(step.trigger.placedByReading).toBe(true);
  });

  it('stops at the most photos', () => {
    const s = stepCapture({ ...initialCaptureState, taken: 12 }, look(straight()), 0, pan);
    expect(s).toMatchObject({ guidance: 'full', capture: false });
  });

  it('retakes a photo in place when it overlaps the one before', () => {
    const before = afterCapture(initialCaptureState, look(straight()), 0);
    const retake: CaptureOptions = { ...pan, mode: 'retake' };
    const { at } = run(before, look(crop(scene, 100 + 120, H)), 1_000, 4_000, retake);
    expect(at).not.toBeNull();
  });
});

describe('preview layout', () => {
  it('puts each photo below the one before by its travel', () => {
    const layout = previewLayout(
      [
        { height: 400, advance: null },
        { height: 400, advance: 0.7 },
        { height: 400, advance: null },
        { height: 400, advance: 1.6 },
      ],
      0.5,
    );
    expect(layout.tops).toEqual([0, 280, 480, 880]);
    expect(layout.height).toBe(1280);
    expect(previewLayout([], 0.7)).toEqual({ tops: [], height: 0 });
  });
});
