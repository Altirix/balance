import { useEffect, useMemo, useRef } from 'react';
import type { StripPlacement } from '@balance/receipt-reader';
import {
  JOINED_WIDTH,
  joinedOf,
  type ViewerLine,
  type ViewerPhoto,
} from '../../features/receipt-pictures/viewer';
import { Magnifier } from '../../components/Magnifier';
import { t } from '../../i18n';
import { useMadePictures } from '../receipt-pictures/useViewer';
import { JoinedStrip, lineRectsOf, svgButton } from '../receipt-pictures/ViewerParts';
import '../../styles/receipt-pane.css';

/**
 * The whole receipt beside the list on a wide window (boards ScanItemsDesk, DeskItem): the open
 * item's place shown is filled, its other places dashed, the hovered item outlined and scrolled
 * to. A tap away from a line opens what the reader sees (`onOpen`).
 */
export function ReceiptPane(props: {
  photos: readonly ViewerPhoto[];
  placements: readonly StripPlacement[] | null;
  /** An item read in several places has a line per place. */
  lines: readonly ViewerLine[];
  openId: string | null;
  placeAt: number;
  hoverId: string | null;
  onLine: (id: string) => void;
  onOpen?: (() => void) | undefined;
  onHover: (id: string | null) => void;
}) {
  const { photos, lines, openId, hoverId } = props;
  // By `<line key>-<place>`, to scroll to.
  const outlines = useRef(new Map<string, SVGRectElement>());
  const processedOf = useMadePictures(photos, photos[0]?.key);
  const joined = useMemo(
    () => joinedOf(photos, processedOf, props.placements),
    [photos, processedOf, props.placements],
  );
  const rects = lineRectsOf('joined', lines, 0, null, joined.strips);

  const target = hoverId ?? openId;
  const targetPlace = hoverId === null ? props.placeAt : 0;
  useEffect(() => {
    if (target === null) return;
    let outline: SVGRectElement | undefined;
    for (let place = targetPlace; place >= 0 && outline === undefined; place -= 1) {
      outline = outlines.current.get(`${target}-${place}`);
    }
    outline?.scrollIntoView({ block: 'nearest' });
  }, [target, targetPlace, joined.height]);

  if (joined.height === 0) return null;
  const placeOf = new Map<string, number>();
  return (
    <div className="receipt-pane">
      <Magnifier
        width={JOINED_WIDTH}
        height={joined.height}
        label={t.pictures.viewer.joinedAlt}
        lines={rects.map(({ rect }) => rect)}
        overlay={[
          props.onOpen === undefined ? null : (
            <rect
              key="open"
              className="receipt-pane__open"
              x={0}
              y={0}
              width={JOINED_WIDTH}
              height={joined.height}
              {...svgButton(t.pictures.viewer.open, props.onOpen)}
            />
          ),
          ...rects.map(({ line, rect: box }) => {
            const place = placeOf.get(line.key) ?? 0;
            placeOf.set(line.key, place + 1);
            const key = `${line.key}-${place}`;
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
                key={key}
                ref={(el) => {
                  if (el === null) outlines.current.delete(key);
                  else outlines.current.set(key, el);
                }}
                className={`receipt-pane__line${state}`}
                data-line={line.key}
                x={box.x}
                y={box.y}
                width={box.w}
                height={box.h}
                {...svgButton(t.pictures.viewer.lineButton(line.name || t.common.unnamedLine), () =>
                  props.onLine(line.key),
                )}
                onPointerEnter={() => props.onHover(line.key)}
                onPointerLeave={() => props.onHover(null)}
              />
            );
          }),
        ]}
      >
        {joined.strips.map((s) => (
          <JoinedStrip key={s.page} picture={s.picture} y={s.y} height={s.height} />
        ))}
      </Magnifier>
    </div>
  );
}
