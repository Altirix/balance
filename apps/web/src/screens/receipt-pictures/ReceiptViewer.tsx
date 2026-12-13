import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { StripPlacement } from '@balance/core';
import { useObjectUrl } from '../../components/useObjectUrl';
import { t } from '../../i18n';
import {
  WHEEL_ZOOM_STEP,
  ZOOM_STEP,
  clampView,
  joinedLayout,
  type ViewerLine,
  type ViewerPhoto,
  type ViewerProcessed,
} from '../../features/receipt-pictures/viewer';
import { trapTab, useMadePictures, usePanZoom, useSize, type PanZoom } from './useViewer';
import {
  ModeButtons,
  PhotoNav,
  ViewerPicture,
  ZoomButtons,
  altTextOf,
  contentOf,
  lineRectsOf,
  statusOf,
  ViewerNotes,
  type ViewerMode,
} from './ViewerParts';
import '../../styles/receipt-pictures.css';

/*
 * "What the reader sees" (02 Architecture 13.5): for each photo the original, the processed
 * picture the reader read (or, on the server path, the photo exactly as it will be sent), and all
 * processed strips joined in receipt order by the offsets of the merge (no blending). Pinch,
 * buttons, or keys zoom; a drag or the arrow keys pan. The lines the reader found are outlined
 * on the processed and joined views; a tap on one goes to that line in the list. Everything is
 * drawn in an SVG with attributes only, so the strict style policy holds.
 */

export type { ViewerLine, ViewerMode, ViewerPhoto, ViewerProcessed };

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

function initialModeOf(photo: ViewerPhoto | undefined): ViewerMode {
  return photo?.processed !== null || photo?.make !== undefined ? 'processed' : 'original';
}

/** The keys of the picture: zoom, pan, and the photo before or after. */
function viewKeys(
  panZoom: PanZoom,
  stepPhotos: boolean,
  go: (delta: number) => void,
): Record<string, () => void> {
  const { view, zoom, pan, fit } = panZoom;
  const step = view === null ? 0 : view.w / 8;
  return {
    '+': () => zoom(ZOOM_STEP),
    '=': () => zoom(ZOOM_STEP),
    '-': () => zoom(1 / ZOOM_STEP),
    '0': fit,
    ArrowLeft: () => (stepPhotos ? go(-1) : pan(-step, 0)),
    ArrowRight: () => (stepPhotos ? go(1) : pan(step, 0)),
    ArrowUp: () => pan(0, -step),
    ArrowDown: () => pan(0, step),
    PageUp: () => go(-1),
    PageDown: () => go(1),
  };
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
  const current = photos[index];
  const processedOf = useMadePictures(photos, current?.key);
  const hasJoined = kind !== 'server' && photos.some((p) => processedOf(p) !== null);
  const [mode, setMode] = useState<ViewerMode>(initialMode ?? initialModeOf(current));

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
  const content = useMemo(
    () => contentOf(mode, joined.height, ready, originalSize),
    [mode, joined.height, ready, originalSize],
  );
  const contentKey = `${mode}:${index}:${content?.width ?? 0}x${content?.height ?? 0}`;
  const panZoom = usePanZoom(content, contentKey, bodyRef);
  const { view, zoom, fit, fitted } = panZoom;

  function go(next: number) {
    if (next >= 0 && next < photos.length) setIndex(next);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key === 'Tab') {
      trapTab(event, rootRef.current);
      return;
    }
    const target = event.target as Element;
    if (target.tagName === 'BUTTON' || target.getAttribute('role') === 'button') return;
    const keys = viewKeys(panZoom, fitted && mode !== 'joined', (delta) => go(index + delta));
    const action = keys[event.key];
    if (action === undefined) return;
    event.preventDefault();
    action();
  }

  if (current === undefined) return null;
  const sent = kind === 'server';
  // The lines the reader found. None on the server path: the server reads the photo itself.
  const lineRects = sent ? [] : lineRectsOf(mode, lines, index, ready, joined.strips);
  const altText = altTextOf(mode, index + 1, sent);
  const status = statusOf(mode, content, processed, current.original !== null, originalSize);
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
        <ModeButtons
          mode={mode}
          hasOriginal={current.original !== null}
          hasJoined={hasJoined}
          sent={sent}
          onMode={setMode}
        />
        <ViewerNotes
          mode={mode}
          sent={sent}
          ready={ready}
          lineButtons={lineRects.length > 0 && onLine !== undefined}
        />
        <div
          className="receipt-viewer__body"
          ref={bodyRef}
          tabIndex={0}
          aria-label={altText}
          {...panZoom.pointers}
          onPointerCancel={panZoom.pointers.onPointerUp}
          onWheel={(event) => zoom(event.deltaY < 0 ? WHEEL_ZOOM_STEP : 1 / WHEEL_ZOOM_STEP)}
        >
          {status !== null || vb === null || content === null ? (
            <p className="receipt-viewer__status" role="status">
              {status ?? v.loading}
            </p>
          ) : (
            <ViewerPicture
              mode={mode}
              vb={vb}
              content={content}
              altText={altText}
              originalUrl={originalUrl}
              processedUrl={processedUrl}
              ready={ready}
              joined={joined.strips}
              lineRects={lineRects}
              onLine={onLine}
            />
          )}
        </div>
        <ZoomButtons zoom={zoom} fit={fit} />
        {mode !== 'joined' ? <PhotoNav index={index} total={photos.length} go={go} /> : null}
      </div>
    </div>
  );
}
