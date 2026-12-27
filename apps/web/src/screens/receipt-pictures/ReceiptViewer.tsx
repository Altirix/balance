import { useMemo, useState, type ComponentProps } from 'react';
import type { StripPlacement } from '@balance/receipt-reader';
import { PhotosSheet } from '../../components/PhotosSheet';
import { useObjectUrl } from '../../components/useObjectUrl';
import { t } from '../../i18n';
import {
  joinedOf,
  viewAt,
  type ViewerLine,
  type ViewerPhoto,
} from '../../features/receipt-pictures/viewer';
import { useMadePictures, useSize } from './useViewer';
import {
  ModeButtons,
  ViewerPicture,
  altTextOf,
  contentOf,
  lineRectsOf,
  statusOf,
  ViewerNotes,
  type ViewerMode,
} from './ViewerParts';
import { ZoomBody } from './ZoomBody';
import '../../styles/receipt-pictures.css';

/*
 * "What the reader sees" (02 Architecture 13.5), as the Photos sheet of a scanned or kept
 * receipt: the original, the processed picture (on the server path, the photo as it will be
 * sent), and the strips joined in receipt order, over a page that zooms in place. Drawn in an
 * SVG with attributes only, so the strict style policy holds.
 */

export type { ViewerLine };

type SheetProps = ComponentProps<typeof PhotosSheet>;

interface Props {
  photos: readonly ViewerPhoto[];
  /** Null: the strips are stacked in list order. */
  placements: readonly StripPlacement[] | null;
  lines: readonly ViewerLine[];
  /** The line of the item a search found: marked, and the picture opens close to it. */
  foundKey?: string | null;
  /** `server`: the processed view is the photo as it will be sent; no joined view. */
  kind: 'device' | 'server' | 'stored';
  initialMode?: ViewerMode;
  /** The photo that shows, from 0. */
  index: number;
  onIndex: (index: number) => void;
  /** Absent: the lines are drawn but not buttons. */
  onLine?: ((key: string) => void) | undefined;
  /** The scan's Retake, Remove and Add a photo; left out to show the pictures only. */
  edit?: SheetProps['edit'];
  confirm?: SheetProps['confirm'];
  notice?: SheetProps['notice'];
  onClose: () => void;
}

function initialModeOf(photo: ViewerPhoto | undefined): ViewerMode {
  return photo?.processed !== null || photo?.make !== undefined ? 'processed' : 'original';
}

export function ReceiptViewer(props: Props) {
  const { photos, placements, lines, kind, index, onLine } = props;
  const v = t.pictures.viewer;
  const current = photos[index];
  const processedOf = useMadePictures(photos, current?.key);
  const hasJoined = kind !== 'server' && photos.some((p) => processedOf(p) !== null);
  const [mode, setMode] = useState<ViewerMode>(props.initialMode ?? initialModeOf(current));
  const processed = processedOf(current);
  const ready = processed !== null && processed !== 'loading' ? processed : null;
  const originalSize = useSize(
    current?.original ?? null,
    ready === null ? null : { width: ready.photoWidth, height: ready.photoHeight },
  );
  const originalUrl = useObjectUrl(mode === 'original' ? (current?.original ?? null) : null);
  const processedUrl = useObjectUrl(mode === 'processed' ? (ready?.picture.image ?? null) : null);
  const joined = useMemo(
    () => joinedOf(photos, processedOf, placements),
    [photos, processedOf, placements],
  );
  const content = useMemo(
    () => contentOf(mode, joined.height, ready, originalSize),
    [mode, joined.height, ready, originalSize],
  );
  if (current === undefined) return null;
  const sent = kind === 'server';
  // None on the server path: the server reads the photo itself.
  const lineRects = sent ? [] : lineRectsOf(mode, lines, index, ready, joined.strips);
  const foundRect = lineRects.find(({ line }) => line.key === props.foundKey)?.rect;
  const altText = altTextOf(mode, index + 1, sent);
  const status = statusOf(mode, content, processed, current.original !== null, originalSize);

  return (
    <PhotosSheet
      count={photos.length}
      index={index}
      onIndex={props.onIndex}
      confirm={props.confirm}
      notice={props.notice}
      {...(props.edit === undefined ? {} : { edit: props.edit })}
      onClose={props.onClose}
      head={
        <div className="receipt-viewer" data-testid="receipt-viewer" data-mode={mode}>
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
        </div>
      }
    >
      {status !== null || content === null ? (
        <p role="status">{status ?? v.loading}</p>
      ) : (
        <ZoomBody
          content={content}
          viewKey={`${mode}:${index}:${content.width}x${content.height}`}
          start={foundRect === undefined ? undefined : viewAt(content, foundRect)}
        >
          {(vb) => (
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
              foundKey={props.foundKey ?? null}
              onLine={onLine}
            />
          )}
        </ZoomBody>
      )}
    </PhotosSheet>
  );
}
