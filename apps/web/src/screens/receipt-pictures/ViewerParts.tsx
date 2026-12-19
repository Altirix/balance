import { Fragment, type KeyboardEvent } from 'react';
import { Magnifier } from '../../components/Magnifier';
import { Segments } from '../../components/Segments';
import { useObjectUrl } from '../../components/useObjectUrl';
import { t } from '../../i18n';
import type { PeekPicture } from '../../features/receipt-pictures/peek';
import {
  JOINED_WIDTH,
  ZOOM_STEP,
  boxRect,
  type JoinedStrip as JoinedStripView,
  type ViewBox,
  type ViewerLine,
  type ViewerProcessed,
} from '../../features/receipt-pictures/viewer';
import type { Processed } from './useViewer';

/*
 * What the receipt viewer (`ReceiptViewer`) draws and says, from its state.
 */

export type ViewerMode = 'original' | 'processed' | 'joined';

const v = t.pictures.viewer;

type Size = { width: number; height: number };
type Rect = ReturnType<typeof boxRect>;
export interface LineRects {
  line: ViewerLine;
  rect: Rect;
  /** The box of the line's coupon, or null when it has none. */
  coupon: Rect | null;
}

/** The content box of the view, in SVG units. */
export function contentOf(
  mode: ViewerMode,
  joinedHeight: number,
  ready: ViewerProcessed | null,
  originalSize: Size | null,
): Size | null {
  if (mode === 'joined')
    return joinedHeight > 0 ? { width: JOINED_WIDTH, height: joinedHeight } : null;
  if (mode === 'processed') {
    return ready === null ? null : { width: ready.picture.width, height: ready.picture.height };
  }
  return originalSize;
}

/** The rectangles of a line: its own box, then its coupon's when it has one. */
function rectsOf(l: ViewerLine, rect: (box: ViewerLine['box']) => Rect): LineRects {
  return {
    line: l,
    rect: rect(l.box),
    coupon: l.coupon === undefined ? null : rect(l.coupon),
  };
}

/** The outlines of the lines the reader found, on the processed picture or the joined view. */
export function lineRectsOf(
  mode: ViewerMode,
  lines: readonly ViewerLine[],
  index: number,
  ready: ViewerProcessed | null,
  joined: readonly JoinedStripView[],
): LineRects[] {
  if (mode === 'processed' && ready !== null) {
    const { width, height } = ready.picture;
    return lines
      .filter((l) => l.page === index)
      .map((l) => rectsOf(l, (b) => boxRect(b, width, height)));
  }
  if (mode !== 'joined') return [];
  return lines.flatMap((l) => {
    const strip = joined.find((s) => s.page === l.page);
    if (strip === undefined) return [];
    return [rectsOf(l, (b) => boxRect(b, JOINED_WIDTH, strip.height, strip.y))];
  });
}

export function altTextOf(mode: ViewerMode, n: number, sent: boolean): string {
  if (mode === 'joined') return v.joinedAlt;
  if (mode === 'original') return v.originalAlt(n);
  return sent ? v.sentAlt(n) : v.processedAlt(n);
}

/** Why there is no picture to show yet, or null when there is one. */
export function statusOf(
  mode: ViewerMode,
  content: Size | null,
  processed: Processed,
  hasOriginal: boolean,
  originalSize: Size | null,
): string | null {
  if (content !== null) return null;
  if (mode === 'joined') return v.joinedNone;
  if (processed === 'loading' && mode === 'processed') return v.loading;
  if (mode === 'original' && hasOriginal && originalSize === null) return v.loading;
  return v.noPicture;
}

/** The preparation steps of the processed picture, as a note, or null. */
function stepsOf(mode: ViewerMode, ready: ViewerProcessed | null): string | null {
  if (mode !== 'processed' || ready === null || ready.steps.length === 0) return null;
  return v.stepsLabel(ready.steps.map((s) => v.steps[s] ?? s).join(', '));
}

/** One strip of the joined view: its picture as an SVG image. */
export function JoinedStrip({
  picture,
  y,
  height,
}: {
  picture: PeekPicture;
  y: number;
  height: number;
}) {
  const url = useObjectUrl(picture.image);
  if (url === null) return null;
  return (
    <image href={url} x={0} y={y} width={JOINED_WIDTH} height={height} preserveAspectRatio="none" />
  );
}

function FullImage({ url, content }: { url: string | null; content: Size }) {
  if (url === null) return null;
  return (
    <image
      href={url}
      x={0}
      y={0}
      width={content.width}
      height={content.height}
      preserveAspectRatio="none"
    />
  );
}

/** Where the paper was found, over the original photo. */
function PaperOutline({ ready, content }: { ready: ViewerProcessed; content: Size }) {
  if (ready.outline == null) return null;
  return (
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
  );
}

function LineRect({
  line,
  box,
  first,
  onLine,
}: {
  line: ViewerLine;
  box: Rect;
  first: boolean;
  onLine: ((key: string) => void) | undefined;
}) {
  const button =
    onLine === undefined || !first
      ? {}
      : {
          role: 'button',
          tabIndex: 0,
          'aria-label': v.lineButton(line.name === '' ? t.common.unnamedLine : line.name),
          onClick: () => onLine(line.key),
          onKeyDown: (event: KeyboardEvent<SVGRectElement>) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              onLine(line.key);
            }
          },
        };
  return (
    <rect
      className="receipt-viewer__line"
      data-testid="receipt-viewer-line"
      data-line={line.key}
      x={box.x}
      y={box.y}
      width={box.w}
      height={box.h}
      {...button}
    />
  );
}

interface ViewerPictureProps {
  mode: ViewerMode;
  vb: ViewBox;
  content: Size;
  altText: string;
  originalUrl: string | null;
  processedUrl: string | null;
  /** The processed picture of the photo, for the outline on the original. */
  ready: ViewerProcessed | null;
  joined: readonly JoinedStripView[];
  lineRects: readonly LineRects[];
  onLine: ((key: string) => void) | undefined;
}

/**
 * The picture of the view in an SVG, with the line outlines over it and, with a mouse, the
 * magnifying glass (which shows a whole read line when over one).
 */
export function ViewerPicture({
  mode,
  vb,
  content,
  altText,
  originalUrl,
  processedUrl,
  ready,
  joined,
  lineRects,
  onLine,
}: ViewerPictureProps) {
  return (
    <Magnifier
      width={content.width}
      height={content.height}
      view={{ x: vb.x, y: vb.y, w: vb.w, h: vb.h }}
      className="receipt-viewer__svg"
      label={altText}
      testId="receipt-viewer-svg"
      lines={lineRects.map(({ rect }) => rect)}
      overlay={
        <>
          {mode === 'original' && ready !== null ? (
            <PaperOutline ready={ready} content={content} />
          ) : null}
          {lineRects.map(({ line, rect, coupon }) => (
            <Fragment key={line.key}>
              <LineRect line={line} box={rect} first onLine={onLine} />
              {coupon === null ? null : (
                <LineRect line={line} box={coupon} first={false} onLine={onLine} />
              )}
            </Fragment>
          ))}
        </>
      }
    >
      {mode === 'original' ? <FullImage url={originalUrl} content={content} /> : null}
      {mode === 'processed' ? <FullImage url={processedUrl} content={content} /> : null}
      {mode === 'joined'
        ? joined.map((s) => (
            <JoinedStrip key={s.page} picture={s.picture} y={s.y} height={s.height} />
          ))
        : null}
    </Magnifier>
  );
}

interface ModeButtonsProps {
  mode: ViewerMode;
  hasOriginal: boolean;
  hasJoined: boolean;
  sent: boolean;
  onMode: (mode: ViewerMode) => void;
}

/** Original, processed (or as sent) and joined, as the shared segmented row. */
export function ModeButtons({ mode, hasOriginal, hasJoined, sent, onMode }: ModeButtonsProps) {
  const options: ViewerMode[] = [
    ...(hasOriginal ? (['original'] as const) : []),
    'processed',
    ...(hasJoined ? (['joined'] as const) : []),
  ];
  const names: Record<ViewerMode, string> = {
    original: v.original,
    processed: sent ? v.sent : v.processed,
    joined: v.joined,
  };
  return (
    <Segments
      label={v.modes}
      options={options}
      value={mode}
      name={(m) => names[m]}
      className="receipt-viewer__modes"
      onChange={onMode}
    />
  );
}

export function ZoomButtons({ zoom, fit }: { zoom: (factor: number) => void; fit: () => void }) {
  return (
    <div className="zoom-view__row">
      <button
        type="button"
        className="button button--secondary"
        onClick={() => zoom(1 / ZOOM_STEP)}
      >
        {v.zoomOut}
      </button>
      <button type="button" className="button button--secondary" onClick={fit}>
        {v.zoomReset}
      </button>
      <button type="button" className="button button--secondary" onClick={() => zoom(ZOOM_STEP)}>
        {v.zoomIn}
      </button>
    </div>
  );
}

/** Previous, the counter, and next. */
export function PhotoNav({
  index,
  total,
  go,
}: {
  index: number;
  total: number;
  go: (next: number) => void;
}) {
  return (
    <div className="zoom-view__row">
      <button
        type="button"
        className="button button--secondary"
        disabled={index === 0}
        onClick={() => go(index - 1)}
      >
        {v.previous}
      </button>
      <p className="zoom-view__counter" aria-live="polite">
        {v.counter(index + 1, total)}
      </p>
      <button
        type="button"
        className="button button--secondary"
        disabled={index >= total - 1}
        onClick={() => go(index + 1)}
      >
        {v.next}
      </button>
    </div>
  );
}

/** The notes over the picture: the outline, the photo as sent, the steps, and the line buttons. */
export function ViewerNotes({
  mode,
  sent,
  ready,
  lineButtons,
}: {
  mode: ViewerMode;
  sent: boolean;
  ready: ViewerProcessed | null;
  lineButtons: boolean;
}) {
  const steps = stepsOf(mode, ready);
  return (
    <>
      {mode === 'original' && ready?.outline != null ? (
        <p className="receipt-viewer__note">{v.outlineNote}</p>
      ) : null}
      {mode === 'processed' && sent ? <p className="receipt-viewer__note">{v.sentNote}</p> : null}
      {steps !== null ? <p className="receipt-viewer__note">{steps}</p> : null}
      {lineButtons ? <p className="receipt-viewer__note">{v.linesNote}</p> : null}
    </>
  );
}
