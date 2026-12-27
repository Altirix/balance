import { useCallback, useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { holdPicture, pictureBitmap } from '../../features/receipt-pictures/bitmap';
import {
  fitView,
  panView,
  zoomView,
  ZOOM_STEP,
  type ViewBox,
  type ViewerPhoto,
  type ViewerProcessed,
} from '../../features/receipt-pictures/viewer';

type Size = { width: number; height: number };
export type Processed = ViewerProcessed | null | 'loading';

/** From a decode; null while unknown or not decodable. */
export function useSize(blob: Blob | null, known: Size | null) {
  const [size, setSize] = useState<Size | null>(known);
  const knownW = known?.width ?? 0;
  const knownH = known?.height ?? 0;
  useEffect(() => {
    if (knownW > 0 && knownH > 0) {
      setSize({ width: knownW, height: knownH });
      return;
    }
    setSize(null);
    if (blob === null) return;
    let live = true;
    // Held only while the viewer shows it: closing the viewer lets the decode go.
    const release = holdPicture(blob);
    pictureBitmap(blob).then(
      (b) => {
        if (live && b !== null) setSize({ width: b.width, height: b.height });
      },
      () => undefined,
    );
    return () => {
      live = false;
      release();
    };
  }, [blob, knownW, knownH]);
  return size;
}

/** Made on demand, one at a time, the one in view first; a started job runs to its end. */
export function useMadePictures(
  photos: readonly ViewerPhoto[],
  currentKey: string | undefined,
): (p: ViewerPhoto | undefined) => Processed {
  const [made, setMade] = useState<Readonly<Record<string, Processed>>>({});
  const processedOf = useCallback(
    (p: ViewerPhoto | undefined): Processed => {
      if (p === undefined) return null;
      if (p.processed !== null) return p.processed;
      return made[p.key] ?? (p.make === undefined ? null : 'loading');
    },
    [made],
  );
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );
  const busy = Object.values(made).includes('loading');
  useEffect(() => {
    if (busy) return;
    const todo = photos.filter(
      (p) => p.processed === null && p.make !== undefined && !(p.key in made),
    );
    const next = todo.find((p) => p.key === currentKey) ?? todo[0];
    if (next?.make === undefined) return;
    setMade((m) => ({ ...m, [next.key]: 'loading' }));
    const done = (out: Processed) => {
      if (mounted.current) setMade((m) => ({ ...m, [next.key]: out }));
    };
    next.make().then(done, () => done(null));
  }, [photos, currentKey, made, busy]);
  return processedOf;
}

/** A point on screen, in CSS pixels. */
interface ScreenPoint {
  x: number;
  y: number;
}

export interface PanZoom {
  view: ViewBox | null;
  /** Above 1: closer, about the screen point `at` (the centre when left out). */
  zoom: (factor: number, at?: ScreenPoint) => void;
  pan: (dx: number, dy: number) => void;
  fit: () => void;
  /** A double tap or click: closer about it when fitted, else back to fitted. */
  toggle: (at: ScreenPoint) => void;
  fitted: boolean;
  pointers: {
    onPointerDown: (event: PointerEvent<HTMLDivElement>) => void;
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => void;
    onPointerUp: (event: PointerEvent<HTMLDivElement>) => void;
  };
}

/** Zoom of one wheel event: a mouse notch (about 100px) is about 1.28; a trackpad pinch is finer. */
function wheelFactor(event: WheelEvent): number {
  const px = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY;
  // A trackpad pinch comes as a wheel with Ctrl, in small steps.
  return Math.exp(-px * (event.ctrlKey ? 0.01 : 0.0025));
}

/**
 * `key` names the picture: a new one starts fitted, or at `start`. One pointer drags, two pinch, the wheel (or a
 * trackpad pinch) zooms; a zoom keeps the point under the pointer or between the fingers in place.
 * The picture is an SVG letterboxed in `bodyRef` (preserveAspectRatio meet).
 */
export function usePanZoom(
  content: Size | null,
  key: string,
  bodyRef: RefObject<HTMLDivElement | null>,
  start?: ViewBox,
): PanZoom {
  const [view, setView] = useState<ViewBox | null>(null);
  useEffect(() => {
    setView(content === null ? null : (start ?? fitView(content)));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new picture starts fitted (or at `start`), see above
  }, [key]);

  const width = content?.width ?? 0;
  const height = content?.height ?? 0;
  // The point of the picture at a screen point, for the view `vb`.
  const pictureAt = useCallback(
    (vb: ViewBox, at: ScreenPoint) => {
      const el = bodyRef.current;
      if (el === null) return undefined;
      const box = el.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) return undefined;
      const k = Math.min(box.width / vb.w, box.height / vb.h);
      return {
        x: vb.x + (at.x - box.left - (box.width - vb.w * k) / 2) / k,
        y: vb.y + (at.y - box.top - (box.height - vb.h * k) / 2) / k,
      };
    },
    [bodyRef],
  );
  const zoomAt = useCallback(
    (factor: number, at?: ScreenPoint) =>
      setView((vb) => {
        if (vb === null || width === 0) return vb;
        const point = at === undefined ? undefined : pictureAt(vb, at);
        return zoomView(vb, { width, height }, factor, point);
      }),
    [width, height, pictureAt],
  );

  // The wheel listens outside React: React's is passive, so it could not keep the page from scrolling.
  useEffect(() => {
    const el = bodyRef.current;
    if (el === null || width === 0) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      zoomAt(wheelFactor(event), { x: event.clientX, y: event.clientY });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [bodyRef, width, zoomAt]);

  const pan = (dx: number, dy: number) =>
    setView((vb) => (vb === null || content === null ? vb : panView(vb, content, dx, dy)));
  const fit = () => setView(content === null ? null : fitView(content));
  const fitted = view === null || content === null || view.w >= content.width - 0.5;
  const toggle = (at: ScreenPoint) => (fitted ? zoomAt(ZOOM_STEP * ZOOM_STEP, at) : fit());

  const held = useRef(new Map<number, ScreenPoint>());
  const pinch = useRef<number | null>(null);
  const unitsPerPixel = (): number => {
    const el = bodyRef.current;
    if (el === null || view === null) return 1;
    const w = el.clientWidth || 1;
    const h = el.clientHeight || 1;
    return Math.max(view.w / w, view.h / h);
  };
  const pinchTo = () => {
    const [a, b] = [...held.current.values()];
    if (a === undefined || b === undefined) return;
    const distance = Math.hypot(a.x - b.x, a.y - b.y);
    const between = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (pinch.current !== null && pinch.current > 0) zoomAt(distance / pinch.current, between);
    pinch.current = distance;
  };
  const pointers: PanZoom['pointers'] = {
    onPointerDown: (event) => {
      const { target } = event;
      if (target instanceof Element && target.closest('rect[role="button"]') !== null) return;
      held.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      event.currentTarget.setPointerCapture?.(event.pointerId);
    },
    onPointerMove: (event) => {
      const last = held.current.get(event.pointerId);
      if (last === undefined) return;
      const now = { x: event.clientX, y: event.clientY };
      held.current.set(event.pointerId, now);
      if (held.current.size >= 2) {
        pinchTo();
        return;
      }
      const k = unitsPerPixel();
      pan(-(now.x - last.x) * k, -(now.y - last.y) * k);
    },
    onPointerUp: (event) => {
      held.current.delete(event.pointerId);
      if (held.current.size < 2) pinch.current = null;
    },
  };
  return { view, zoom: zoomAt, pan, fit, toggle, fitted, pointers };
}
