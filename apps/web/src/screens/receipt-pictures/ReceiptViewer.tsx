import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import type { StripPlacement } from '@balance/core';
import { t } from '../../i18n';
import { pictureBitmap } from '../../features/receipt-pictures/bitmap';
import type { PeekPicture } from '../../features/receipt-pictures/peek';
import {
  JOINED_WIDTH,
  WHEEL_ZOOM_STEP,
  ZOOM_STEP,
  boxRect,
  clampView,
  fitView,
  joinedLayout,
  panView,
  zoomView,
  type ViewBox,
  type ViewerLine,
  type ViewerPhoto,
  type ViewerProcessed,
} from '../../features/receipt-pictures/viewer';
import '../../styles/receipt-pictures.css';

/*
 * "What the reader sees" (02 Architecture 13.5): for each photo the original, the processed
 * picture the reader read (or, on the server path, the photo exactly as it will be sent), and all
 * processed strips joined in receipt order by the offsets of the merge (no blending). Pinch,
 * buttons, or keys zoom; a drag or the arrow keys pan. The lines the reader found are outlined
 * on the processed and joined views; a tap on one goes to that line in the list. Everything is
 * drawn in an SVG with attributes only, so the strict style policy holds.
 */

export type { ViewerLine, ViewerPhoto, ViewerProcessed };

export type ViewerMode = 'original' | 'processed' | 'joined';

interface Props {
  photos: readonly ViewerPhoto[];
  /** Where each strip sits in the joined view. Null: the strips are stacked in list order. */
  placements: readonly StripPlacement[] | null;
  lines: readonly ViewerLine[];
  /** `server`: the processed view is the photo as it will be sent; there is no joined view. */
  kind: 'device' | 'server' | 'stored';
  initialIndex?: number;
  initialMode?: ViewerMode;
  /** A tap on a line: the screen goes to it. Absent: the lines are drawn but not buttons. */
  onLine?: (key: string) => void;
  onClose: () => void;
}

const FOCUSABLE =
  'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"]), rect[tabindex="0"]';

/** Object URL of a blob while it is shown. */
function useObjectUrl(blob: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (blob === null || typeof URL.createObjectURL !== 'function') {
      setUrl(null);
      return;
    }
    const made = URL.createObjectURL(blob);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [blob]);
  return url;
}

/** Natural size of a picture (from a decode), or null while unknown or not decodable. */
function useSize(blob: Blob | null, known: { width: number; height: number } | null) {
  const [size, setSize] = useState<{ width: number; height: number } | null>(known);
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
    void pictureBitmap(blob).then((b) => {
      if (live && b !== null) setSize({ width: b.width, height: b.height });
    });
    return () => {
      live = false;
    };
  }, [blob, knownW, knownH]);
  return size;
}

/** One strip of the joined view: its picture as an SVG image. */
function JoinedStrip({ picture, y, height }: { picture: PeekPicture; y: number; height: number }) {
  const url = useObjectUrl(picture.image);
  if (url === null) return null;
  return (
    <image href={url} x={0} y={y} width={JOINED_WIDTH} height={height} preserveAspectRatio="none" />
  );
}

export function ReceiptViewer({
  photos,
  placements,
  lines,
  kind,
  initialIndex = 0,
  initialMode,
  onLine,
  onClose,
}: Props) {
  const v = t.pictures.viewer;
  const titleId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(Math.min(initialIndex, Math.max(0, photos.length - 1)));
  const [made, setMade] = useState<Readonly<Record<string, ViewerProcessed | null | 'loading'>>>(
    {},
  );
  const processedOf = useCallback(
    (p: ViewerPhoto | undefined): ViewerProcessed | null | 'loading' => {
      if (p === undefined) return null;
      if (p.processed !== null) return p.processed;
      return made[p.key] ?? (p.make === undefined ? null : 'loading');
    },
    [made],
  );
  const current = photos[index];
  const hasJoined = kind !== 'server' && photos.some((p) => processedOf(p) !== null);
  const [mode, setMode] = useState<ViewerMode>(
    initialMode ??
      (current?.processed !== null || current?.make !== undefined ? 'processed' : 'original'),
  );

  // Pictures made on demand, one at a time, the one in view first. A job that started runs to
  // its end even when the list is drawn again; its result is dropped only after the viewer closes.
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
    const next = todo.find((p) => p.key === current?.key) ?? todo[0];
    if (next === undefined || next.make === undefined) return;
    setMade((m) => ({ ...m, [next.key]: 'loading' }));
    void next
      .make()
      .catch(() => null)
      .then((out) => {
        if (mounted.current) setMade((m) => ({ ...m, [next.key]: out }));
      });
  }, [photos, current?.key, made, busy]);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => {
      if (opener !== null && opener.isConnected) opener.focus();
    };
  }, []);

  const processed = processedOf(current);
  const ready = processed !== null && processed !== 'loading' ? processed : null;
  const originalSize = useSize(
    current?.original ?? null,
    ready === null ? null : { width: ready.photoWidth, height: ready.photoHeight },
  );
  const originalUrl = useObjectUrl(mode === 'original' ? (current?.original ?? null) : null);
  const processedUrl = useObjectUrl(mode === 'processed' ? (ready?.picture.image ?? null) : null);

  const strips = useMemo(
    () =>
      photos.map((p, page) => {
        const done = processedOf(p);
        return done === null || done === 'loading'
          ? null
          : { page, picture: done.picture, aspect: done.picture.height / done.picture.width };
      }),
    [photos, processedOf],
  );
  const joined = useMemo(() => joinedLayout(strips, placements), [strips, placements]);

  // The content box of the view, in SVG units.
  const content = useMemo((): { width: number; height: number } | null => {
    if (mode === 'joined') {
      return joined.height > 0 ? { width: JOINED_WIDTH, height: joined.height } : null;
    }
    if (mode === 'processed') {
      return ready === null ? null : { width: ready.picture.width, height: ready.picture.height };
    }
    return originalSize;
  }, [mode, joined.height, ready, originalSize]);

  const [view, setView] = useState<ViewBox | null>(null);
  const contentKey = `${mode}:${index}:${content?.width ?? 0}x${content?.height ?? 0}`;
  useEffect(() => {
    setView(content === null ? null : fitView(content));
    // A new picture or view starts fitted.
  }, [contentKey]);

  const zoom = (factor: number) =>
    setView((vb) => (vb === null || content === null ? vb : zoomView(vb, content, factor)));
  const pan = (dx: number, dy: number) =>
    setView((vb) => (vb === null || content === null ? vb : panView(vb, content, dx, dy)));
  const fitted = view === null || content === null || view.w >= content.width - 0.5;

  function go(next: number) {
    if (next >= 0 && next < photos.length) setIndex(next);
  }

  // Pointers on the picture: one drags, two pinch.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<number | null>(null);
  const unitsPerPixel = (): number => {
    const el = bodyRef.current;
    if (el === null || view === null) return 1;
    const w = el.clientWidth || 1;
    const h = el.clientHeight || 1;
    return Math.max(view.w / w, view.h / h);
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if ((event.target as Element).closest('rect[role="button"]') !== null) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const last = pointers.current.get(event.pointerId);
    if (last === undefined) return;
    const now = { x: event.clientX, y: event.clientY };
    pointers.current.set(event.pointerId, now);
    if (pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      if (a === undefined || b === undefined) return;
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch.current !== null && pinch.current > 0) zoom(distance / pinch.current);
      pinch.current = distance;
      return;
    }
    const k = unitsPerPixel();
    pan(-(now.x - last.x) * k, -(now.y - last.y) * k);
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
  };

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key === 'Tab') {
      const items = [...(rootRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
      const first = items[0];
      const last = items[items.length - 1];
      if (first === undefined || last === undefined) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
      return;
    }
    const target = event.target as Element;
    if (target.tagName === 'BUTTON' || target.getAttribute('role') === 'button') return;
    const step = view === null ? 0 : view.w / 8;
    const keys: Record<string, () => void> = {
      '+': () => zoom(ZOOM_STEP),
      '=': () => zoom(ZOOM_STEP),
      '-': () => zoom(1 / ZOOM_STEP),
      '0': () => setView(content === null ? null : fitView(content)),
      ArrowLeft: () => (fitted && mode !== 'joined' ? go(index - 1) : pan(-step, 0)),
      ArrowRight: () => (fitted && mode !== 'joined' ? go(index + 1) : pan(step, 0)),
      ArrowUp: () => pan(0, -step),
      ArrowDown: () => pan(0, step),
      PageUp: () => go(index - 1),
      PageDown: () => go(index + 1),
    };
    const action = keys[event.key];
    if (action === undefined) return;
    event.preventDefault();
    action();
  }

  if (current === undefined) return null;
  const n = index + 1;
  const total = photos.length;
  const sent = kind === 'server';
  const shown = mode === 'joined' ? null : current;
  const boxesOf = (l: ViewerLine) => [l.box, ...(l.coupon === undefined ? [] : [l.coupon])];
  // The lines the reader found. None on the server path: the server reads the photo itself.
  const lineRects = sent
    ? []
    : mode === 'processed' && ready !== null
      ? lines
          .filter((l) => l.page === index)
          .map((l) => ({
            line: l,
            boxes: boxesOf(l).map((b) => boxRect(b, ready.picture.width, ready.picture.height)),
          }))
      : mode === 'joined'
        ? lines.flatMap((l) => {
            const strip = joined.strips.find((s) => s.page === l.page);
            if (strip === undefined) return [];
            const boxes = boxesOf(l).map((b) => boxRect(b, JOINED_WIDTH, strip.height, strip.y));
            return [{ line: l, boxes }];
          })
        : [];
  const altText =
    mode === 'joined'
      ? v.joinedAlt
      : mode === 'original'
        ? v.originalAlt(n)
        : sent
          ? v.sentAlt(n)
          : v.processedAlt(n);
  const status =
    content === null
      ? mode === 'joined'
        ? v.joinedNone
        : processed === 'loading' && mode === 'processed'
          ? v.loading
          : mode === 'original' && current.original !== null && originalSize === null
            ? v.loading
            : v.noPicture
      : null;
  const steps =
    mode === 'processed' && ready !== null && ready.steps.length > 0
      ? v.stepsLabel(ready.steps.map((s) => v.steps[s] ?? s).join(', '))
      : null;
  const vb = view === null ? null : clampView(view, content ?? { width: 1, height: 1 });

  return (
    <div className="receipt-viewer" role="presentation" onKeyDown={onKeyDown}>
      <div
        className="receipt-viewer__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={rootRef}
        data-testid="receipt-viewer"
        data-mode={mode}
      >
        <div className="receipt-viewer__bar">
          <h2 id={titleId} className="receipt-viewer__title">
            {sent ? v.titleSent : v.title}
          </h2>
          <button type="button" className="receipt-viewer__button" ref={closeRef} onClick={onClose}>
            {v.close}
          </button>
        </div>
        <div className="receipt-viewer__modes" role="group" aria-label={v.modes}>
          {current.original !== null ? (
            <button
              type="button"
              className="receipt-viewer__button"
              aria-pressed={mode === 'original'}
              onClick={() => setMode('original')}
            >
              {v.original}
            </button>
          ) : null}
          <button
            type="button"
            className="receipt-viewer__button"
            aria-pressed={mode === 'processed'}
            onClick={() => setMode('processed')}
          >
            {sent ? v.sent : v.processed}
          </button>
          {hasJoined ? (
            <button
              type="button"
              className="receipt-viewer__button"
              aria-pressed={mode === 'joined'}
              onClick={() => setMode('joined')}
            >
              {v.joined}
            </button>
          ) : null}
        </div>
        {mode === 'original' && ready?.outline != null ? (
          <p className="receipt-viewer__note">{v.outlineNote}</p>
        ) : null}
        {mode === 'processed' && sent ? <p className="receipt-viewer__note">{v.sentNote}</p> : null}
        {steps !== null ? <p className="receipt-viewer__note">{steps}</p> : null}
        {lineRects.length > 0 && onLine !== undefined ? (
          <p className="receipt-viewer__note">{v.linesNote}</p>
        ) : null}
        <div
          className="receipt-viewer__body"
          ref={bodyRef}
          tabIndex={0}
          aria-label={altText}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onWheel={(event) => zoom(event.deltaY < 0 ? WHEEL_ZOOM_STEP : 1 / WHEEL_ZOOM_STEP)}
        >
          {status !== null || vb === null || content === null ? (
            <p className="receipt-viewer__status" role="status">
              {status ?? v.loading}
            </p>
          ) : (
            <svg
              className="receipt-viewer__svg"
              viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
              preserveAspectRatio="xMidYMid meet"
              // An image hides its children from screen readers: with line buttons it is a group.
              role={lineRects.length > 0 && onLine !== undefined ? 'group' : 'img'}
              aria-label={altText}
              data-testid="receipt-viewer-svg"
            >
              {mode === 'original' && originalUrl !== null ? (
                <image
                  href={originalUrl}
                  x={0}
                  y={0}
                  width={content.width}
                  height={content.height}
                  preserveAspectRatio="none"
                />
              ) : null}
              {mode === 'original' && ready?.outline != null && shown !== null ? (
                <polygon
                  className="receipt-viewer__outline"
                  data-testid="receipt-viewer-outline"
                  points={ready.outline
                    .map(
                      (pt) =>
                        `${(pt.x * content.width) / (ready.photoWidth || 1)},${(pt.y * content.height) / (ready.photoHeight || 1)}`,
                    )
                    .join(' ')}
                />
              ) : null}
              {mode === 'processed' && processedUrl !== null ? (
                <image
                  href={processedUrl}
                  x={0}
                  y={0}
                  width={content.width}
                  height={content.height}
                  preserveAspectRatio="none"
                />
              ) : null}
              {mode === 'joined'
                ? joined.strips.map((s) => (
                    <JoinedStrip key={s.page} picture={s.picture} y={s.y} height={s.height} />
                  ))
                : null}
              {lineRects.map(({ line, boxes }) =>
                boxes.map((b, k) => (
                  <rect
                    key={`${line.key}-${k}`}
                    className="receipt-viewer__line"
                    data-testid="receipt-viewer-line"
                    data-line={line.key}
                    x={b.x}
                    y={b.y}
                    width={b.w}
                    height={b.h}
                    {...(onLine === undefined || k > 0
                      ? {}
                      : {
                          role: 'button',
                          tabIndex: 0,
                          'aria-label': v.lineButton(line.name === '' ? v.unnamed : line.name),
                          onClick: () => onLine(line.key),
                          onKeyDown: (event: KeyboardEvent<SVGRectElement>) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              onLine(line.key);
                            }
                          },
                        })}
                  />
                )),
              )}
            </svg>
          )}
        </div>
        <div className="receipt-viewer__zoom">
          <button
            type="button"
            className="receipt-viewer__button"
            onClick={() => zoom(1 / ZOOM_STEP)}
          >
            {v.zoomOut}
          </button>
          <button
            type="button"
            className="receipt-viewer__button"
            onClick={() => setView(content === null ? null : fitView(content))}
          >
            {v.zoomReset}
          </button>
          <button type="button" className="receipt-viewer__button" onClick={() => zoom(ZOOM_STEP)}>
            {v.zoomIn}
          </button>
        </div>
        {mode !== 'joined' ? (
          <div className="receipt-viewer__nav">
            <button
              type="button"
              className="receipt-viewer__button"
              disabled={index === 0}
              onClick={() => go(index - 1)}
            >
              {v.previous}
            </button>
            <p className="receipt-viewer__counter" aria-live="polite">
              {v.counter(n, total)}
            </p>
            <button
              type="button"
              className="receipt-viewer__button"
              disabled={index >= total - 1}
              onClick={() => go(index + 1)}
            >
              {v.next}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
