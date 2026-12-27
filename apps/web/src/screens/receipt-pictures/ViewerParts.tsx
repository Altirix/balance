import { Fragment } from 'react';
import { Magnifier } from '../../components/Magnifier';
import { ReadLine, svgButton } from '../../components/ReadLine';
import { Segments } from '../../components/Segments';
import { useObjectUrl } from '../../components/useObjectUrl';
import { t } from '../../i18n';
import type { PeekPicture } from '../../features/receipt-pictures/peek';
import {
  JOINED_WIDTH,
  boxRect,
  type JoinedStrip as JoinedStripView,
  type ViewBox,
  type ViewerLine,
  type ViewerProcessed,
} from '../../features/receipt-pictures/viewer';
import type { Processed } from './useViewer';

export type ViewerMode = 'original' | 'processed' | 'joined';

const v = t.pictures.viewer;

type Size = { width: number; height: number };
type Rect = ReturnType<typeof boxRect>;
export interface LineRects {
  line: ViewerLine;
  rect: Rect;
  coupon: Rect | null;
}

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

function rectsOf(l: ViewerLine, rect: (box: ViewerLine['box']) => Rect): LineRects {
  return {
    line: l,
    rect: rect(l.box),
    coupon: l.coupon === undefined ? null : rect(l.coupon),
  };
}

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

function stepsOf(mode: ViewerMode, ready: ViewerProcessed | null): string | null {
  if (mode !== 'processed' || ready === null || ready.steps.length === 0) return null;
  return v.stepsLabel(ready.steps.map((s) => v.steps[s] ?? s).join(', '));
}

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
  found,
  onLine,
}: {
  line: ViewerLine;
  box: Rect;
  first: boolean;
  found: boolean;
  onLine: ((key: string) => void) | undefined;
}) {
  const button =
    onLine === undefined || !first
      ? {}
      : svgButton(v.lineButton(line.name || t.common.unnamedLine), () => onLine(line.key));
  const state = found ? 'hover' : null;
  return (
    <ReadLine
      box={box}
      state={state}
      data-testid="receipt-viewer-line"
      data-line={line.key}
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
  ready: ViewerProcessed | null;
  joined: readonly JoinedStripView[];
  lineRects: readonly LineRects[];
  foundKey: string | null;
  onLine: ((key: string) => void) | undefined;
}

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
  foundKey,
  onLine,
}: ViewerPictureProps) {
  // The lens follows the mouse (or a held finger); over a read line it shows the whole line.
  return (
    <Magnifier
      width={content.width}
      height={content.height}
      view={vb}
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
              <LineRect
                line={line}
                box={rect}
                first
                found={line.key === foundKey}
                onLine={onLine}
              />
              {coupon === null ? null : (
                <LineRect line={line} box={coupon} first={false} found={false} onLine={onLine} />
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
      onChange={onMode}
    />
  );
}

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
        <p className="field__hint receipt-viewer__note">{v.outlineNote}</p>
      ) : null}
      {mode === 'processed' && sent ? (
        <p className="field__hint receipt-viewer__note">{v.sentNote}</p>
      ) : null}
      {steps !== null ? <p className="field__hint receipt-viewer__note">{steps}</p> : null}
      {lineButtons ? <p className="field__hint receipt-viewer__note">{v.linesNote}</p> : null}
    </>
  );
}
