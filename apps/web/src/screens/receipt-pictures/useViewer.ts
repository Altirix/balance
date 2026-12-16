import { useCallback, useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { holdPicture, pictureBitmap } from '../../features/receipt-pictures/bitmap';
import {
  fitView,
  panView,
  zoomView,
  type ViewBox,
  type ViewerPhoto,
  type ViewerProcessed,
} from '../../features/receipt-pictures/viewer';

/*
 * The state of the receipt viewer (`ReceiptViewer`): pictures made on demand, sizes from a
 * decode, and the pan and zoom of the view with its pointers.
 */

type Size = { width: number; height: number };
export type Processed = ViewerProcessed | null | 'loading';

/** Natural size of a picture (from a decode), or null while unknown or not decodable. */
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
    void pictureBitmap(blob).then((b) => {
      if (live && b !== null) setSize({ width: b.width, height: b.height });
    });
    return () => {
      live = false;
      release();
    };
  }, [blob, knownW, knownH]);
  return size;
}

/**
 * Pictures made on demand, one at a time, the one in view first. A job that started runs to its
 * end even when the list is drawn again; its result is dropped only after the viewer closes.
 * Returns the processed picture of a photo: known, made, still loading, or null for none.
 */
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
    void next
      .make()
      .catch(() => null)
      .then((out) => {
        if (mounted.current) setMade((m) => ({ ...m, [next.key]: out }));
      });
  }, [photos, currentKey, made, busy]);
  return processedOf;
}

export interface PanZoom {
  view: ViewBox | null;
  zoom: (factor: number) => void;
  pan: (dx: number, dy: number) => void;
  fit: () => void;
  /** True when the whole width is in view. */
  fitted: boolean;
  pointers: {
    onPointerDown: (event: PointerEvent<HTMLDivElement>) => void;
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => void;
    onPointerUp: (event: PointerEvent<HTMLDivElement>) => void;
  };
}

/**
 * Pan and zoom of a content box. `key` names the picture: a new one starts fitted. On the body,
 * one pointer drags and two pinch.
 */
export function usePanZoom(
  content: Size | null,
  key: string,
  bodyRef: RefObject<HTMLDivElement | null>,
): PanZoom {
  const [view, setView] = useState<ViewBox | null>(null);
  useEffect(() => {
    setView(content === null ? null : fitView(content));
    // A new picture or view starts fitted.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new picture starts fitted, see above
  }, [key]);

  const zoom = (factor: number) =>
    setView((vb) => (vb === null || content === null ? vb : zoomView(vb, content, factor)));
  const pan = (dx: number, dy: number) =>
    setView((vb) => (vb === null || content === null ? vb : panView(vb, content, dx, dy)));
  const fit = () => setView(content === null ? null : fitView(content));
  const fitted = view === null || content === null || view.w >= content.width - 0.5;

  const held = useRef(new Map<number, { x: number; y: number }>());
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
    if (pinch.current !== null && pinch.current > 0) zoom(distance / pinch.current);
    pinch.current = distance;
  };
  const pointers: PanZoom['pointers'] = {
    onPointerDown: (event) => {
      if ((event.target as Element).closest('rect[role="button"]') !== null) return;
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
  return { view, zoom, pan, fit, fitted, pointers };
}

const FOCUSABLE =
  'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"]), rect[tabindex="0"]';

/** Keeps Tab inside the dialog: from the last item to the first, and back with Shift. */
export function trapTab(
  event: { shiftKey: boolean; preventDefault: () => void },
  root: HTMLElement | null,
) {
  const items = [...(root?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
  const first = items[0];
  const last = items[items.length - 1];
  if (first === undefined || last === undefined) return;
  const edge = event.shiftKey ? first : last;
  if (document.activeElement !== edge) return;
  event.preventDefault();
  (event.shiftKey ? last : first).focus();
}
