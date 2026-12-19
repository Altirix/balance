import {
  addStats,
  afterCapture,
  ANALYSIS_INTERVAL_MS,
  ANALYSIS_WIDTH,
  CAPTURE_CONFIG,
  chooseSweepFrames,
  copyProfile,
  createFrameAnalyzer,
  DETAIL_SIDE,
  emptyCaptureStats,
  framingIssue,
  GUIDANCE_STABLE_LOOKS,
  initialCaptureState,
  initialSweepState,
  setStatsFacts,
  statsSummary,
  stepCapture,
  stepSweepLook,
  type CaptureState,
  type CaptureStats,
  type FrameAnalysis,
  type GuidanceCode,
  type RowProfile,
  type SharePoint,
  type SweepEnd,
  type SweepPace,
  type SweepState,
  type TravelMatch,
} from '@balance/receipt-reader';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CAPTURE_VIBRATE_MS,
  FPS_WINDOW_MS,
  PREVIEW_WIDTH,
  SHUTTER_FLASH_MS,
  SWEEP_FPS_GRACE_MS,
  SWEEP_LOOK_MS,
} from './config';
import type { CameraPiece } from './preview';
import {
  CameraError,
  type CameraErrorCode,
  type CameraSession,
  type CameraSource,
  type HeldFrame,
  type StreamSettings,
} from './source';

/*
 * The live loop of the receipt camera. On each new video frame (or a few times a second where the
 * browser does not say when one comes) it reads a small picture and asks core what it sees.
 *
 * - Sweep (the main way for a long receipt): after Start, every look is scored and the sharpest
 *   frame of each stretch of travel is held; at the end core chooses the fewest that cover the
 *   receipt, and they go on like photos.
 * - Photos: core's tolerant trigger says when to take a photo; the shutter button always works.
 *
 * No look happens while the tab is hidden: the camera is then stopped, and started again when the
 * tab comes back. The camera stops on unmount, so leaving the screen or the route turns it off.
 * The numbers for "Details" stay in memory and are copied only when the member asks.
 */

/** What to capture: the next photos down the receipt, or one photo in place of another. */
export type ScanTarget = { kind: 'pan' } | { kind: 'retake'; index: number };

export type CameraMode = 'sweep' | 'photos';

/** A photo just taken, before it has an ID. */
export type CapturedPhoto = Required<Omit<CameraPiece, 'id'>>;

export interface ScannerOptions {
  source: CameraSource;
  /** True while the live view is on screen. False stops the camera. */
  active: boolean;
  target: ScanTarget;
  mode: CameraMode;
  /** Profiles of the photos so far, in order (to measure the travel from the right one). */
  profiles: readonly (RowProfile | null)[];
  auto: boolean;
  max: number;
  onPhoto: (photo: CapturedPhoto, target: ScanTarget) => void;
  /** The frames a sweep chose, in order. */
  onSweep: (photos: CapturedPhoto[]) => void;
  /** The phone looks too slowly to follow a sweep: the screen goes to photos. */
  onSlow: () => void;
  onError: (code: CameraErrorCode) => void;
}

/** The numbers of the last look, for "Details". A missing or null number is not shown. */
export interface CameraDetails {
  readonly mode?: CameraMode;
  readonly fps?: number | null;
  readonly stream?: string;
  readonly analysis?: string;
  readonly focus?: string | null;
  readonly sharpness?: number | null;
  readonly sharpBase?: number | null;
  readonly sharpMin?: number | null;
  readonly motion?: number | null;
  readonly motionMax?: number | null;
  readonly level?: number | null;
  readonly goodShare?: number | null;
  /** What held the last look back (a guidance or trigger code), or null. */
  readonly reason?: string | null;
  readonly kept?: number | null;
  readonly dropped?: number | null;
  readonly travel?: number | null;
  readonly speed?: number | null;
  readonly sharpRange?: readonly [number, number] | null;
}

interface SweepView {
  phase: 'ready' | 'recording' | 'finishing';
  /** Frames held so far. */
  kept: number;
  pace: SweepPace;
  /** True while the travel is not followed: keep going, frames are still kept. */
  lost: boolean;
  /** Small pictures of the held frames, top first, for the strip. */
  previews: readonly { id: number; preview: Blob }[];
}

export interface ScannerView {
  status: 'starting' | 'live' | 'paused';
  guidance: GuidanceCode | null;
  /** Paper outline as shares of the picture, or null. */
  outline: readonly SharePoint[] | null;
  /** Width and height of the analysed picture (the shape of the video), or null. */
  size: { width: number; height: number } | null;
  /** Share of the way to the next photo, or null. */
  progress: number | null;
  /** Share of the way to the automatic photo (0 to 1), for the ring, or null. */
  ring: number | null;
  /** True for a moment after a photo. */
  flash: boolean;
  busy: boolean;
  /** Last event to announce: a photo taken (its number) or a failed photo. */
  event:
    | { kind: 'taken'; n: number; retake: boolean; at: number }
    | { kind: 'failed'; at: number }
    | null;
  torch: { supported: boolean; on: boolean };
  setTorch: (on: boolean) => void;
  shutter: () => void;
  sweep: SweepView;
  startSweep: () => void;
  finishSweep: () => void;
  /** The stream is narrower than core's `minStreamWidth`: print may come out soft. */
  lowResolution: boolean;
  details: CameraDetails | null;
  /** The short text of "Copy numbers". */
  numbers: () => string;
  videoRef: (el: HTMLVideoElement | null) => void;
}

const hidden = (): boolean => typeof document !== 'undefined' && document.hidden;

const isSweeping = (o: ScannerOptions): boolean => o.mode === 'sweep' && o.target.kind === 'pan';

/** A short vibration where the phone has one. */
function buzz(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(CAPTURE_VIBRATE_MS);
    }
  } catch {
    // Some browsers refuse it without a tap first: nothing to do.
  }
}

/** Looks per second over the window, once there are enough looks to say. */
function fpsOf(times: readonly number[], now: number): number | null {
  const [first] = times;
  return times.length >= 4 && first !== undefined
    ? ((times.length - 1) * 1000) / (now - first)
    : null;
}

const streamText = (s: StreamSettings): string => `${s.width}x${s.height}`;

/** One frame held during a sweep. */
interface SweepHeld {
  frame: HeldFrame | null;
  still: Blob | null;
  preview: Blob | null;
  profile: RowProfile | null;
  encoding: boolean;
  /** Settles when the copy of the frame is made (or failed). */
  copied: Promise<void>;
}

const emptySweep: SweepView = { phase: 'ready', kept: 0, pace: 'ok', lost: false, previews: [] };

export function useCameraScanner(options: ScannerOptions): ScannerView {
  const { source, active, target, mode } = options;
  const [visible, setVisible] = useState(() => !hidden());
  const [session, setSession] = useState<CameraSession | null>(null);
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const [guidance, setGuidance] = useState<GuidanceCode | null>(null);
  const [outline, setOutline] = useState<readonly SharePoint[] | null>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [ring, setRing] = useState<number | null>(null);
  // A photo being taken (the buttons wait, the screen flashes), then the end of its flash.
  const [shot, setShot] = useState<'idle' | 'taking' | 'flash'>('idle');
  const [event, setEvent] = useState<ScannerView['event']>(null);
  const [torchOn, setTorchOn] = useState(false);
  const [sweep, setSweep] = useState<SweepView>(emptySweep);
  const [details, setDetails] = useState<CameraDetails | null>(null);
  // The short side of the stream in pixels, 0 while unknown.
  const [streamSide, setStreamSide] = useState(0);

  // The latest options for the loop, which must not restart on every render.
  const latest = useRef(options);
  latest.current = options;
  const state = useRef<CaptureState>(initialCaptureState);
  const lastLook = useRef<FrameAnalysis | null>(null);
  const lastTravel = useRef<TravelMatch | null>(null);
  const working = useRef(false);
  const stable = useRef<{ code: GuidanceCode | null; looks: number }>({ code: null, looks: 0 });
  const analyzer = useRef(createFrameAnalyzer());
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const targetKey = target.kind === 'pan' ? 'pan' : `retake-${target.index}`;
  // The sharpest recent look of the trigger, held at full size in case it is the one taken.
  const best = useRef<{ id: number; frame: HeldFrame; profile: RowProfile } | null>(null);
  const phase = useRef<SweepView['phase']>('ready');
  const sweepState = useRef<SweepState>(initialSweepState);
  const sweepStart = useRef(0);
  const held = useRef(new Map<number, SweepHeld>());
  const queue = useRef<Promise<void>>(Promise.resolve());
  const stats = useRef<CaptureStats>(emptyCaptureStats);
  const lookTimes = useRef<number[]>([]);

  // The tab hidden or the page put away: the camera goes off.
  useEffect(() => {
    const update = () => setVisible(!hidden());
    const away = () => setVisible(false);
    document.addEventListener('visibilitychange', update);
    window.addEventListener('pagehide', away);
    window.addEventListener('pageshow', update);
    return () => {
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('pagehide', away);
      window.removeEventListener('pageshow', update);
      if (flashTimer.current !== null) clearTimeout(flashTimer.current);
    };
  }, []);

  /** Lets every held frame go, and the sweep starts again. */
  const dropSweep = useCallback(() => {
    for (const h of held.current.values()) h.frame?.close();
    held.current.clear();
    sweepState.current = initialSweepState;
    phase.current = 'ready';
    setSweep(emptySweep);
  }, []);

  const dropBest = useCallback(() => {
    best.current?.frame.close();
    best.current = null;
  }, []);

  // Open the camera while the live view is on screen and the tab is visible.
  useEffect(() => {
    if (!active || !visible) return;
    let cancelled = false;
    let opened: CameraSession | null = null;
    source.open().then(
      (s) => {
        if (cancelled) {
          s.stop();
          return;
        }
        opened = s;
        setSession(s);
      },
      (error: unknown) => {
        if (cancelled) return;
        latest.current.onError(error instanceof CameraError ? error.code : 'failed');
      },
    );
    return () => {
      cancelled = true;
      opened?.stop();
      setSession(null);
      setTorchOn(false);
      setOutline(null);
      setProgress(null);
      setRing(null);
      dropSweep();
      dropBest();
    };
  }, [active, visible, source, dropSweep, dropBest]);

  useEffect(() => {
    session?.attach(video);
    return () => session?.attach(null);
  }, [session, video]);

  const capture = useCallback(
    async (
      look: FrameAnalysis | null,
      travel: TravelMatch | null,
      how: { bestId?: number | null; placedByReading?: boolean } = {},
    ) => {
      const s = session;
      if (s === null || working.current) return;
      working.current = true;
      setShot('taking');
      const t = latest.current.target;
      const kept = best.current;
      const useBest = how.bestId != null && kept !== null && kept.id === how.bestId;
      // Copied now: the next look reuses the buffer of the profile.
      const profile = useBest ? kept.profile : look === null ? null : copyProfile(look.profile);
      const placedByReading = how.placedByReading === true;
      const advance =
        look !== null && travel !== null && !placedByReading ? travel.shift / look.height : null;
      try {
        const preview = await (useBest
          ? kept.frame.preview(PREVIEW_WIDTH)
          : s.takePreview(PREVIEW_WIDTH));
        const still = await (useBest ? kept.frame.still() : s.takeStill());
        const n = t.kind === 'pan' ? state.current.taken + 1 : t.index + 1;
        if (t.kind === 'pan') {
          state.current =
            look === null
              ? { ...initialCaptureState, taken: state.current.taken + 1 }
              : afterCapture(state.current, look, performance.now());
        }
        latest.current.onPhoto({ still, preview, advance, profile, placedByReading }, t);
        setEvent({ kind: 'taken', n, retake: t.kind === 'retake', at: Date.now() });
        stats.current = addStats(stats.current, {}, [
          how.bestId === undefined ? 'shutter' : 'auto',
        ]);
        buzz();
      } catch {
        setEvent({ kind: 'failed', at: Date.now() });
      } finally {
        dropBest();
        working.current = false;
        setShot('flash');
        analyzer.current.reset();
        if (flashTimer.current !== null) clearTimeout(flashTimer.current);
        flashTimer.current = setTimeout(
          () => setShot((s) => (s === 'flash' ? 'idle' : s)),
          SHUTTER_FLASH_MS,
        );
      }
    },
    [session, dropBest],
  );

  /** Encodes the held frames that are no longer the newest, one at a time. */
  const encodeHeld = useCallback((all: boolean) => {
    const tail = sweepState.current.tailId;
    for (const [id, h] of held.current) {
      if (h.frame === null || h.encoding || (!all && id === tail)) continue;
      h.encoding = true;
      queue.current = queue.current.then(async () => {
        const frame = h.frame;
        if (frame === null) return;
        try {
          h.preview = await frame.preview(PREVIEW_WIDTH);
          h.still = await frame.still();
        } catch {
          h.still = null;
        } finally {
          frame.close();
          h.frame = null;
        }
        if (held.current.get(id) === h && h.preview !== null) {
          const preview = h.preview;
          setSweep((v) =>
            v.phase === 'ready' ? v : { ...v, previews: [...v.previews, { id, preview }] },
          );
        }
      });
    }
  }, []);

  /** The end of a sweep: the chosen frames go on as photos. */
  const finish = useCallback(
    async (why: SweepEnd | 'done') => {
      if (phase.current !== 'recording') return;
      phase.current = 'finishing';
      setSweep((v) => ({ ...v, phase: 'finishing' }));
      stats.current = addStats(stats.current, {}, [`end ${why}`]);
      // The sweep often ends on the look that kept the newest frame, the bottom of the receipt,
      // while its copy is still being made: wait for every copy, then encode them all.
      await Promise.all([...held.current.values()].map((h) => h.copied));
      encodeHeld(true);
      await queue.current;
      const o = latest.current;
      const room = Math.max(1, o.max - o.profiles.length);
      // Only frames that have a still can be chosen, so a failed copy never leaves a gap.
      const chosen = chooseSweepFrames(
        sweepState.current.kept.filter((f) => held.current.get(f.id)?.still != null),
        CAPTURE_CONFIG,
        Math.min(room, CAPTURE_CONFIG.sweepMaxKept),
      );
      const photos: CapturedPhoto[] = [];
      let lastTravel: number | null = null;
      for (const f of chosen) {
        const h = held.current.get(f.id);
        if (h?.still == null) continue;
        photos.push({
          still: h.still,
          preview: h.preview,
          advance: f.travel !== null && lastTravel !== null ? f.travel - lastTravel : null,
          profile: h.profile,
          placedByReading: f.travel === null,
        });
        lastTravel = f.travel;
      }
      stats.current = setStatsFacts(stats.current, {
        'sweep chosen': photos.length,
        'sweep kept': sweepState.current.kept.length,
      });
      dropSweep();
      if (photos.length > 0) buzz();
      o.onSweep(photos);
    },
    [encodeHeld, dropSweep],
  );

  /** One look of a sweep while recording. */
  const sweepLook = useCallback(
    (s: CameraSession, look: FrameAnalysis, framing: GuidanceCode | null, now: number) => {
      const step = stepSweepLook(sweepState.current, look, framing === null, now, CAPTURE_CONFIG);
      const st = step.state;
      sweepState.current = st;
      for (const id of step.release) {
        held.current.get(id)?.frame?.close();
        held.current.delete(id);
      }
      if (step.keep) {
        const h: SweepHeld = {
          frame: null,
          still: null,
          preview: null,
          profile: st.profile,
          encoding: false,
          copied: Promise.resolve(),
        };
        held.current.set(step.id, h);
        h.copied = s.holdFrame().then(
          (frame) => {
            if (held.current.get(step.id) === h && phase.current !== 'ready') {
              h.frame = frame;
              encodeHeld(false);
            } else frame?.close();
          },
          () => {
            held.current.delete(step.id);
          },
        );
      }
      encodeHeld(false);
      const kept = st.kept.length;
      setSweep((v) => ({
        phase: v.phase,
        kept,
        pace: step.pace,
        lost: st.lost,
        previews: v.previews.filter((p) => held.current.has(p.id)),
      }));
      stats.current = addStats(
        stats.current,
        { 'sweep speed': step.speed, 'sweep fps': step.fps },
        [st.lost ? 'sweep lost' : `sweep ${step.pace}`],
      );
      setDetails((d) => ({
        ...d,
        mode: 'sweep',
        kept,
        dropped: st.dropped,
        travel: st.reach,
        speed: step.speed,
        sharpRange:
          st.sharpMin === null || st.sharpMax === null ? null : [st.sharpMin, st.sharpMax],
        reason: st.lost ? 'lost' : step.pace === 'slower' ? 'slower' : framing,
      }));
      const slow =
        now - sweepStart.current >= SWEEP_FPS_GRACE_MS &&
        step.fps !== null &&
        step.fps < CAPTURE_CONFIG.sweepMinFps;
      if (slow) {
        stats.current = addStats(stats.current, {}, ['sweep too slow']);
        dropSweep();
        latest.current.onSlow();
        return;
      }
      if (step.end !== null) finish(step.end).catch(reportError);
    },
    [encodeHeld, finish, dropSweep],
  );

  // The loop: one look per new frame (at most one each `SWEEP_LOOK_MS` in a sweep, else each
  // `ANALYSIS_INTERVAL_MS`), none while hidden or taking a photo.
  useEffect(() => {
    if (session === null) return;
    const cam = session;
    const { target: start, profiles } = latest.current;
    const taken = start.kind === 'pan' ? profiles.length : start.index;
    state.current = {
      ...initialCaptureState,
      taken,
      anchor: taken > 0 ? (profiles[taken - 1] ?? null) : null,
    };
    stable.current = { code: null, looks: 0 };
    analyzer.current.reset();
    let cancel: (() => void) | null = null;
    let stopped = false;
    let last = Number.NEGATIVE_INFINITY;
    const settingsNow = cam.settings();
    // Narrower than core's `minStreamWidth`: print may come out soft.
    const shortSide = Math.min(settingsNow.width, settingsNow.height);
    setStreamSide(shortSide);
    stats.current = setStatsFacts(stats.current, {
      stream: streamText(settingsNow),
      focus: settingsNow.focus ?? 'not said',
      'frame callback': settingsNow.frameCallback,
      exposure: settingsNow.exposure,
      torch: cam.torch,
    });
    const gap = () => (isSweeping(latest.current) ? SWEEP_LOOK_MS : ANALYSIS_INTERVAL_MS);
    const schedule = () => {
      if (!stopped) cancel = cam.onFrame(tick, gap());
    };
    /** A look in a sweep: guidance only, and the look goes to the sweep while recording. */
    const sweepTick = (look: FrameAnalysis, fps: number | null, now: number) => {
      const framing = framingIssue(look, CAPTURE_CONFIG);
      setGuidance(framing ?? 'hold');
      setRing(null);
      setProgress(null);
      stats.current = addStats(stats.current, {
        sharpness: look.sharpness,
        motion: look.motion,
        brightness: look.brightness,
        fps,
      });
      setDetails((d) => ({
        ...d,
        mode: 'sweep',
        fps,
        stream: streamText(cam.settings()),
        analysis: `${look.width}x${look.height}`,
        sharpness: look.sharpness,
        motion: look.motion,
        reason: d?.reason ?? framing,
      }));
      if (phase.current === 'recording') sweepLook(cam, look, framing, now);
    };
    /** This look is the sharpest recent one: hold its frame, in case the trigger takes it. */
    const holdBest = (id: number, look: FrameAnalysis) => {
      const profile = copyProfile(look.profile);
      void cam.holdFrame().then(
        (frame) => {
          if (frame === null) return;
          if (stopped || working.current) {
            frame.close();
            return;
          }
          best.current?.frame.close();
          best.current = { id, frame, profile };
        },
        () => undefined,
      );
    };
    /** A look in photo mode: step the capture state, maybe take the photo. */
    const photoTick = (look: FrameAnalysis, fps: number | null, now: number) => {
      const o = latest.current;
      const step = stepCapture(state.current, look, now, {
        config: CAPTURE_CONFIG,
        auto: o.auto,
        max: o.max,
        mode: o.target.kind,
      });
      state.current = step.state;
      lastTravel.current = step.travel;
      const trig = step.trigger;
      const n = trig.numbers;
      if (trig.keep) holdBest(trig.id, look);
      // Guidance shows once the same code held for `GUIDANCE_STABLE_LOOKS` looks.
      const st = stable.current;
      st.looks = st.code === step.guidance ? st.looks + 1 : 1;
      st.code = step.guidance;
      if (st.looks >= GUIDANCE_STABLE_LOOKS) setGuidance(step.guidance);
      setProgress(step.progress);
      setRing(o.auto ? trig.progress : null);
      stats.current = addStats(
        stats.current,
        {
          sharpness: look.sharpness,
          motion: look.motion,
          brightness: look.brightness,
          fps,
          'sharp baseline': n.sharpBase,
          'motion baseline': n.motionBase,
          level: n.level,
        },
        [trig.fire ? 'fire' : (trig.wait ?? 'none')],
      );
      const camera = cam.settings();
      setDetails({
        mode: 'photos',
        fps,
        stream: streamText(camera),
        analysis: `${look.width}x${look.height}`,
        focus: camera.focus,
        sharpness: look.sharpness,
        sharpBase: n.sharpBase,
        sharpMin: n.sharpMin,
        motion: look.motion,
        motionMax: n.motionMax,
        level: n.level,
        goodShare: n.goodShare,
        reason: trig.fire ? null : (trig.wait ?? null),
        travel: step.travel === null ? null : step.travel.shift / look.height,
      });
      if (step.capture) {
        capture(look, step.travel, {
          bestId: trig.frame === 'best' ? trig.bestId : null,
          placedByReading: trig.placedByReading,
        }).catch(reportError);
      }
    };
    function tick() {
      if (stopped) return;
      const now = performance.now();
      const frame =
        now - last < gap() * 0.8 || hidden() || working.current
          ? null
          : cam.readFrame(ANALYSIS_WIDTH);
      if (frame === null) {
        schedule();
        return;
      }
      last = now;
      const times = lookTimes.current.filter((x) => now - x <= FPS_WINDOW_MS);
      times.push(now);
      lookTimes.current = times;
      const look = analyzer.current.analyze(frame, cam.readDetail(DETAIL_SIDE));
      lastLook.current = look;
      setOutline(look.paper?.corners ?? null);
      setSize((old) =>
        old !== null && old.width === look.width && old.height === look.height
          ? old
          : { width: look.width, height: look.height },
      );
      if (isSweeping(latest.current)) sweepTick(look, fpsOf(times, now), now);
      else photoTick(look, fpsOf(times, now), now);
      schedule();
    }
    schedule();
    return () => {
      stopped = true;
      cancel?.();
    };
    // The loop starts again for a new camera or a new target only: the rest is read from `latest`.
  }, [session, targetKey, capture, sweepLook]);

  // A change of mode: a sweep under way is dropped.
  useEffect(() => {
    if (mode === 'photos') dropSweep();
    else dropBest();
  }, [mode, dropSweep, dropBest]);

  const shutter = useCallback(() => {
    capture(lastLook.current, lastTravel.current).catch(reportError);
  }, [capture]);

  const startSweep = useCallback(() => {
    if (session === null || phase.current !== 'ready') return;
    dropSweep();
    phase.current = 'recording';
    sweepStart.current = performance.now();
    setSweep({ ...emptySweep, phase: 'recording' });
    stats.current = addStats(stats.current, {}, ['sweep start']);
  }, [session, dropSweep]);

  const finishSweep = useCallback(() => {
    finish('done').catch(reportError);
  }, [finish]);

  const setTorch = useCallback(
    (on: boolean) => {
      session?.setTorch(on).then(
        () => setTorchOn(on),
        () => setTorchOn(false),
      );
    },
    [session],
  );

  const numbers = useCallback(
    () =>
      statsSummary(
        setStatsFacts(stats.current, { mode: latest.current.mode, auto: latest.current.auto }),
      ),
    [],
  );

  return {
    status: !visible && active ? 'paused' : session === null ? 'starting' : 'live',
    guidance: session === null ? null : guidance,
    outline,
    size,
    progress,
    ring,
    flash: shot !== 'idle',
    busy: shot === 'taking',
    event,
    torch: { supported: session?.torch === true, on: torchOn },
    setTorch,
    shutter,
    sweep,
    startSweep,
    finishSweep,
    lowResolution: session !== null && streamSide > 0 && streamSide < CAPTURE_CONFIG.minStreamWidth,
    details,
    numbers,
    videoRef: setVideo,
  };
}
