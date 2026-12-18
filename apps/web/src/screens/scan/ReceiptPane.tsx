import { useEffect, useMemo, useRef } from 'react';
import type { StripPlacement } from '@balance/receipt-reader';
import {
  JOINED_WIDTH,
  joinedLayout,
  type ViewerLine,
  type ViewerPhoto,
} from '../../features/receipt-pictures/viewer';
import { Magnifier } from '../../components/Magnifier';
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

/**
 * The whole receipt beside the list on a wide window (boards ScanItemsDesk, DeskItem): the strips
 * joined in receipt order, each read line outlined. The open item's place shown is filled, its
 * other places dashed; the item under the pointer is outlined in the list and here, and the pane
 * scrolls to it. A tap on a line opens its item. With a mouse, a magnifying glass follows the
 * pointer, and shows a whole line when it is over one (`Magnifier`).
 */
export default function ReceiptPane(props: ReceiptPaneProps) {
  const { photos, lines, openId, hoverId } = props;
  const paneRef = useRef<HTMLDivElement>(null);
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
  return (
    <div className="receipt-pane" ref={paneRef}>
      <Magnifier
        width={JOINED_WIDTH}
        height={joined.height}
        label={t.pictures.viewer.joinedAlt}
        lines={rects.flatMap(({ boxes }) => boxes.slice(0, 1))}
        overlay={rects.map(({ line, boxes }) => {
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
      >
        {joined.strips.map((s) => (
          <JoinedStrip key={s.page} picture={s.picture} y={s.y} height={s.height} />
        ))}
      </Magnifier>
    </div>
  );
}
