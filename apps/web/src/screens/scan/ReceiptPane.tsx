import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import type { StripPlacement } from '@balance/receipt-reader';
import {
  JOINED_WIDTH,
  joinedLayout,
  type ViewerLine,
  type ViewerPhoto,
} from '../../features/receipt-pictures/viewer';
import { t } from '../../i18n';
import { useMadePictures } from '../receipt-pictures/useViewer';
import { JoinedStrip, lineRectsOf } from '../receipt-pictures/ViewerParts';
import '../../styles/receipt-pane.css';

interface ReceiptPaneProps {
  photos: readonly ViewerPhoto[];
  placements: readonly StripPlacement[] | null;
  /** The read lines, keyed by item: an item read in several places has a line per place. */
  lines: readonly ViewerLine[];
  /** The item open beside the list, and which of its places is shown. */
  openId: string | null;
  placeAt: number;
  /** The item under the pointer, in the list or here. */
  hoverId: string | null;
  onLine: (id: string) => void;
  onHover: (id: string | null) => void;
}

/** How much the receipt is magnified under the mouse. */
const HOVER_ZOOM = 2.5;

/** A point on the receipt, in the units of the joined view. */
interface ZoomAt {
  x: number;
  y: number;
}

/**
 * The view box that magnifies the receipt `HOVER_ZOOM` times around a point, keeping that point
 * under the pointer: the picture keeps its size on screen and the area around the point fills it.
 */
export function zoomedViewBox(at: ZoomAt | null, width: number, height: number): string {
  if (at === null) return `0 0 ${width} ${height}`;
  const keep = 1 - 1 / HOVER_ZOOM;
  return `${at.x * keep} ${at.y * keep} ${width / HOVER_ZOOM} ${height / HOVER_ZOOM}`;
}

/**
 * The whole receipt beside the list on a wide window (boards ScanItemsDesk, DeskItem): the strips
 * joined in receipt order, each read line outlined. The open item's place shown is filled, its
 * other places dashed; the item under the pointer is outlined in the list and here, and the pane
 * scrolls to it. A tap on a line opens its item. With a mouse, the receipt is magnified around
 * the pointer while it is over it (touch keeps the plain view: it scrolls).
 */
export default function ReceiptPane(props: ReceiptPaneProps) {
  const { photos, lines, openId, hoverId } = props;
  const paneRef = useRef<HTMLDivElement>(null);
  const [zoomAt, setZoomAt] = useState<ZoomAt | null>(null);
  const processedOf = useMadePictures(photos, photos[0]?.key);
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
  const joined = useMemo(() => joinedLayout(strips, props.placements), [strips, props.placements]);
  const rects = lineRectsOf('joined', lines, 0, null, joined.strips);

  // The place to show: the hovered item's first place, else the open item's place shown.
  const target = hoverId ?? openId;
  const targetPlace = hoverId === null ? props.placeAt : 0;
  useEffect(() => {
    if (target === null) return;
    const found = paneRef.current?.querySelectorAll(`[data-line="${CSS.escape(target)}"]`);
    found?.[Math.min(targetPlace, found.length - 1)]?.scrollIntoView({ block: 'nearest' });
  }, [target, targetPlace, joined.height]);

  if (joined.height === 0) return null;
  const placeOf = new Map<string, number>();
  const zoomTo = (event: PointerEvent<SVGSVGElement>) => {
    if (event.pointerType !== 'mouse') return;
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return;
    setZoomAt({
      x: ((event.clientX - box.left) / box.width) * JOINED_WIDTH,
      y: ((event.clientY - box.top) / box.height) * joined.height,
    });
  };
  return (
    <div className="receipt-pane" ref={paneRef}>
      <svg
        className={`receipt-pane__svg${zoomAt === null ? '' : ' receipt-pane__svg--zoomed'}`}
        viewBox={zoomedViewBox(zoomAt, JOINED_WIDTH, joined.height)}
        onPointerMove={zoomTo}
        onPointerLeave={() => setZoomAt(null)}
        role="group"
        aria-label={t.pictures.viewer.joinedAlt}
      >
        {joined.strips.map((s) => (
          <JoinedStrip key={s.page} picture={s.picture} y={s.y} height={s.height} />
        ))}
        {rects.map(({ line, boxes }) => {
          const place = placeOf.get(line.key) ?? 0;
          placeOf.set(line.key, place + 1);
          const box = boxes[0];
          if (box === undefined) return null;
          const open = line.key === openId;
          const state = open
            ? place === props.placeAt
              ? ' receipt-pane__line--open'
              : ' receipt-pane__line--place'
            : line.key === hoverId
              ? ' receipt-pane__line--hover'
              : '';
          return (
            <rect
              key={`${line.key}-${place}`}
              className={`receipt-pane__line${state}`}
              data-line={line.key}
              x={box.x}
              y={box.y}
              width={box.w}
              height={box.h}
              role="button"
              tabIndex={0}
              aria-label={t.pictures.viewer.lineButton(line.name || t.common.unnamedLine)}
              onClick={() => props.onLine(line.key)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                props.onLine(line.key);
              }}
              onPointerEnter={() => props.onHover(line.key)}
              onPointerLeave={() => props.onHover(null)}
            />
          );
        })}
      </svg>
    </div>
  );
}
