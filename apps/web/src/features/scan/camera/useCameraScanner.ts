import {
  afterCapture,
  CAPTURE_CONFIG,
  copyProfile,
  createFrameAnalyzer,
  initialCaptureState,
  stepCapture,
  type CaptureState,
  type FrameAnalysis,
  type GuidanceCode,
  type RowProfile,
  type SharePoint,
  type TravelMatch,
} from '@balance/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ANALYSIS_INTERVAL_MS,
  ANALYSIS_WIDTH,
  DETAIL_SIDE,
  GUIDANCE_STABLE_LOOKS,
  PREVIEW_WIDTH,
  SHUTTER_FLASH_MS,
} from './config';
import { CameraError, type CameraErrorCode, type CameraSession, type CameraSource } from './source';

/*
 * The live loop of the receipt camera (02 Architecture 13.3). A few times a second it reads a
 * small picture, asks core what it sees and what to tell the member, and takes a still when core
 * says so. No look happens while the tab is hidden: the camera is then stopped, and started again
 * when the tab comes back. The camera stops on unmount, so leaving the screen or the route turns
 * it off.
 */

/** What to capture: the next photos down the receipt, or one photo in place of another. */
export type ScanTarget = { kind: 'pan' } | { kind: 'retake'; index: number };

/** A photo just taken, before it has an ID. */
export interface CapturedPhoto {
  still: Blob;
  preview: Blob | null;
  advance: number | null;
  profile: RowProfile | null;
}

export interface ScannerOptions {
  source: CameraSource;
  /** True while the live view is on screen. False stops the camera. */
  active: boolean;
  target: ScanTarget;
  /** Profiles of the photos so far, in order (to measure the travel from the right one). */
  profiles: readonly (RowProfile | null)[];
  auto: boolean;
  max: number;
  onPhoto: (photo: CapturedPhoto, target: ScanTarget) => void;
  onError: (code: CameraErrorCode) => void;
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
  /** Ref for the video element of the live view. */
  videoRef: (el: HTMLVideoElement | null) => void;
}

function startState(target: ScanTarget, profiles: readonly (RowProfile | null)[]): CaptureState {
  const taken = target.kind === 'pan' ? profiles.length : target.index;
  return {
    ...initialCaptureState,
    taken,
    anchor: taken > 0 ? (profiles[taken - 1] ?? null) : null,
  };
}

const hidden = (): boolean => typeof document !== 'undefined' && document.hidden;

export function useCameraScanner(options: ScannerOptions): ScannerView {
  const { source, active, target } = options;
  const [visible, setVisible] = useState(() => !hidden());
  const [session, setSession] = useState<CameraSession | null>(null);
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const [guidance, setGuidance] = useState<GuidanceCode | null>(null);
  const [outline, setOutline] = useState<readonly SharePoint[] | null>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [flash, setFlash] = useState(false);
  const [busy, setBusy] = useState(false);
  const [event, setEvent] = useState<ScannerView['event']>(null);
  const [torchOn, setTorchOn] = useState(false);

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
    };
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
    };
  }, [active, visible, source]);

  useEffect(() => {
    session?.attach(video);
    return () => session?.attach(null);
  }, [session, video]);

  const capture = useCallback(
    async (look: FrameAnalysis | null, travel: TravelMatch | null) => {
      const s = session;
      if (s === null || working.current) return;
      working.current = true;
      setBusy(true);
      setFlash(true);
      const t = latest.current.target;
      // Copied now: the next look reuses the buffer of the profile.
      const profile = look === null ? null : copyProfile(look.profile);
      const advance = look !== null && travel !== null ? travel.shift / look.height : null;
      try {
        const preview = await s.takePreview(PREVIEW_WIDTH);
        const still = await s.takeStill();
        const n = t.kind === 'pan' ? state.current.taken + 1 : t.index + 1;
        if (t.kind === 'pan') {
          state.current =
            look === null
              ? { ...initialCaptureState, taken: state.current.taken + 1 }
              : afterCapture(state.current, look);
        }
        latest.current.onPhoto({ still, preview, advance, profile }, t);
        setEvent({ kind: 'taken', n, retake: t.kind === 'retake', at: Date.now() });
      } catch {
        setEvent({ kind: 'failed', at: Date.now() });
      } finally {
        working.current = false;
        setBusy(false);
        analyzer.current.reset();
        if (flashTimer.current !== null) clearTimeout(flashTimer.current);
        flashTimer.current = setTimeout(() => setFlash(false), SHUTTER_FLASH_MS);
      }
    },
    [session],
  );

  // The loop: one look every `ANALYSIS_INTERVAL_MS`, none while hidden or taking a photo.
  useEffect(() => {
    if (session === null) return;
    state.current = startState(latest.current.target, latest.current.profiles);
    stable.current = { code: null, looks: 0 };
    analyzer.current.reset();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    const tick = () => {
      if (stopped) return;
      if (!hidden() && !working.current) {
        const frame = session.readFrame(ANALYSIS_WIDTH);
        if (frame !== null) {
          const look = analyzer.current.analyze(frame, session.readDetail(DETAIL_SIDE));
          const o = latest.current;
          const step = stepCapture(state.current, look, performance.now(), {
            config: CAPTURE_CONFIG,
            auto: o.auto,
            max: o.max,
            mode: o.target.kind === 'retake' ? 'retake' : 'pan',
          });
          state.current = step.state;
          lastLook.current = look;
          lastTravel.current = step.travel;
          const st = stable.current;
          st.looks = st.code === step.guidance ? st.looks + 1 : 1;
          st.code = step.guidance;
          if (st.looks >= GUIDANCE_STABLE_LOOKS) setGuidance(step.guidance);
          setOutline(look.paper?.corners ?? null);
          setSize((old) =>
            old !== null && old.width === look.width && old.height === look.height
              ? old
              : { width: look.width, height: look.height },
          );
          setProgress(step.progress);
          if (step.capture) void capture(look, step.travel);
        }
      }
      timer = setTimeout(tick, ANALYSIS_INTERVAL_MS);
    };
    timer = setTimeout(tick, ANALYSIS_INTERVAL_MS);
    return () => {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
    };
    // The loop starts again for a new camera or a new target only: the rest is read from `latest`.
  }, [session, targetKey, capture]);

  useEffect(
    () => () => {
      if (flashTimer.current !== null) clearTimeout(flashTimer.current);
    },
    [],
  );

  const shutter = useCallback(() => {
    void capture(lastLook.current, lastTravel.current);
  }, [capture]);

  const setTorch = useCallback(
    (on: boolean) => {
      if (session === null) return;
      session.setTorch(on).then(
        () => setTorchOn(on),
        () => setTorchOn(false),
      );
    },
    [session],
  );

  return {
    status: !visible && active ? 'paused' : session === null ? 'starting' : 'live',
    guidance: session === null ? null : guidance,
    outline,
    size,
    progress,
    flash,
    busy,
    event,
    torch: { supported: session?.torch === true, on: torchOn },
    setTorch,
    shutter,
    videoRef: setVideo,
  };
}
