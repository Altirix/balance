import { useState } from 'react';
import type { ProjectionState } from '@balance/core';
import {
  linePlaces,
  RECEIPT_BOX_SCALE,
  type ReceiptLinePosition,
  type ReceiptPicture,
} from '@balance/schema';
import { t } from '../../i18n';
import { positionBoxes } from '../../features/scan/keep-pictures';
import type { ViewerLine, ViewerPhoto } from '../../features/receipt-pictures/viewer';
import { PLACES_CONTEXT } from '../../features/receipt-pictures/peek';
import { PlaceSwipe } from '../expenses/PlaceSwipe';
import { PeekCanvas, type PeekTarget } from './PeekCanvas';
import { ReceiptViewer } from './ReceiptViewer';
import { useStoredPictures, type StoredPicture } from './useStoredPictures';

function storedPeekTarget(
  pictures: readonly StoredPicture[],
  position: ReceiptLinePosition | null | undefined,
): PeekTarget | null {
  if (position === null || position === undefined) return null;
  const picture = pictures[position.picture];
  if (picture === undefined || picture === null) return null;
  return { picture, index: position.picture, ...positionBoxes(position) };
}

export interface StoredSource {
  groupId: string;
  state: ProjectionState;
  pictures: readonly ReceiptPicture[];
}

/** The places of a saved line on its item sheet, swiped through like a scan's combined item. */
export function StoredPlaces(props: {
  source: StoredSource;
  line: { position?: ReceiptLinePosition; positions?: readonly ReceiptLinePosition[] };
}) {
  const { pictures } = useStoredPictures(props.source.groupId, props.source.state, {
    receipt_pictures: props.source.pictures,
  });
  return <PicturePlaces pictures={pictures} places={linePlaces(props.line)} />;
}

/** The cut-outs of a line's places from these pictures: several are swiped through. */
export function PicturePlaces({
  pictures,
  places,
}: {
  pictures: readonly StoredPicture[];
  places: readonly ReceiptLinePosition[];
}) {
  if (places.length === 0) return null;
  return (
    <PlaceSwipe
      count={places.length}
      peekAt={(i) => {
        const target = storedPeekTarget(pictures, places[i]);
        if (target === null) return null;
        return (
          <PeekCanvas
            target={places.length > 1 ? { ...target, context: PLACES_CONTEXT } : target}
          />
        );
      }}
    />
  );
}

export interface StoredLine {
  id: string;
  label: string;
  position: ReceiptLinePosition | null;
}

/** "See the receipt picture": shown only when at least one picture is here. */
export function StoredReceiptViewer({
  pictures,
  tops,
  lines,
  foundKey,
}: {
  pictures: readonly StoredPicture[];
  tops: readonly number[];
  lines: readonly StoredLine[];
  /** The line a search found: the picture opens at it. */
  foundKey: string | null;
}) {
  // The picture open in the sheet; null while it is closed.
  const [at, setAt] = useState<number | null>(null);
  const ready = pictures.some((p) => p !== null && p !== 'loading');
  if (!ready) return null;
  const photos: ViewerPhoto[] = pictures.map((p, i) => ({
    key: `stored-${i}`,
    original: null,
    processed:
      p === null || p === 'loading'
        ? null
        : { picture: p, outline: null, photoWidth: p.width, photoHeight: p.height, steps: [] },
  }));
  const placements = pictures.flatMap((p, i) =>
    p === null || p === 'loading' ? [] : [{ page: i, top: (tops[i] ?? 0) / RECEIPT_BOX_SCALE }],
  );
  const viewerLines: ViewerLine[] = lines.flatMap((l) =>
    l.position === null
      ? []
      : [{ key: l.id, name: l.label, page: l.position.picture, ...positionBoxes(l.position) }],
  );
  return (
    <>
      <button
        type="button"
        className="button button--secondary receipt-viewer-open"
        data-testid="receipt-pictures-open"
        onClick={() => setAt(0)}
      >
        {t.pictures.detail.view}
      </button>
      {at === null ? null : (
        <ReceiptViewer
          photos={photos}
          placements={placements}
          lines={viewerLines}
          foundKey={foundKey}
          kind="stored"
          initialMode="joined"
          index={at}
          onIndex={setAt}
          onClose={() => setAt(null)}
        />
      )}
    </>
  );
}
