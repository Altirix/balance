import { useId, useRef, type ChangeEvent, type KeyboardEvent, type ReactNode } from 'react';
import { t } from '../i18n';
import { BottomSheet } from './BottomSheet';
import { ExpandIcon, PlusIcon, TrashIcon } from './icons';
import { useModal } from './useModal';
import '../styles/photos-sheet.css';

const v = t.attachments.viewer;

/** How far a finger moves sideways, in px, before it turns the page. */
const SWIPE_PX = 40;

interface Edit {
  busy: boolean;
  full: boolean;
  onRetake: (file: File) => void;
  /** Set for a PDF: Download PDF takes the place of Retake photo N. */
  onDownload?: (() => void) | undefined;
  onRemove: () => void;
  onAdd: (files: File[]) => void;
  /** File types the add picker offers; photos only when left out. */
  accept?: string;
}

interface PhotosSheetProps {
  count: number;
  /** The photo that shows, from 0. */
  index: number;
  onIndex: (index: number) => void;
  /** The page: the picture of the photo at `index`. */
  children: ReactNode;
  /**
   * Set while a PDF shows: the pager reads "Page 1 of 3" and turns its pages before the next
   * photo. `back` and `forward` say whether a turn that way goes anywhere.
   */
  pager?: { counter: string; back: boolean; forward: boolean; onTurn: (step: -1 | 1) => void };
  /** Shown in place of the buttons, such as "Remove this photo?" with its answers. */
  confirm?: ReactNode;
  /** Under the buttons: why the last change did not work. */
  notice?: ReactNode;
  /** Leave out to show the photos only (the demo group). */
  edit?: Edit;
  /**
   * Opens the page in the receipt viewer (the scan): a tap on it or the Enlarge button over it.
   * Left out where the page zooms in place (an expense's photos) or there is nothing to enlarge.
   */
  onEnlarge?: (() => void) | undefined;
  onClose: () => void;
}

/**
 * The Photos sheet (boards ExpensePhotos, ScanItemsPhotos): one photo per page, "‹ 1 of 2 ›",
 * a swipe or the arrow keys to turn (an expense's page zooms in place, the scan's has Enlarge),
 * then Retake photo N, Remove and Add a photo. On a phone it
 * closes with a swipe down or the backdrop, so the × is kept for screen readers only.
 */
export function PhotosSheet(props: PhotosSheetProps) {
  const { count, index, edit } = props;
  const uid = useId();
  const modal = useModal(props.onClose, false);
  const swipeFrom = useRef<number | null>(null);
  // A swipe that turned the page is not also a tap that enlarges it.
  const swiped = useRef(false);
  const enlarge = useRef<HTMLButtonElement>(null);

  const { pager, onEnlarge } = props;
  const can = (step: -1 | 1) =>
    pager === undefined
      ? index + step >= 0 && index + step < count
      : step < 0
        ? pager.back
        : pager.forward;
  const turn = (step: -1 | 1) => {
    if (!can(step)) return;
    if (pager === undefined) props.onIndex(index + step);
    else pager.onTurn(step);
  };
  const turns: Record<string, -1 | 1> = { ArrowLeft: -1, ArrowRight: 1 };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = turns[event.key];
    if (step === undefined) return modal.onKeyDown(event);
    event.preventDefault();
    turn(step);
  };

  return (
    <BottomSheet
      look="viewer"
      modal={{ rootRef: modal.rootRef, onKeyDown }}
      titleId={`${uid}-title`}
      title={t.attachments.section.title}
      closeLabel={t.common.done}
      closeRef={modal.keepRef}
      hideClose
      onClose={props.onClose}
    >
      <div
        className={`photos-sheet__page${onEnlarge === undefined ? '' : ' photos-sheet__page--zoom'}`}
        onPointerDown={(event) => (swipeFrom.current = event.clientX)}
        onPointerUp={(event) => {
          const moved = event.clientX - (swipeFrom.current ?? event.clientX);
          swipeFrom.current = null;
          // A drag the page handled itself (a pan while zoomed in) is not a swipe.
          swiped.current = !event.defaultPrevented && Math.abs(moved) >= SWIPE_PX;
          if (swiped.current) turn(moved > 0 ? -1 : 1);
        }}
        onClick={(event) => {
          if (onEnlarge === undefined || swiped.current || event.defaultPrevented) return;
          if ((event.target as Element).closest('button') !== null) return;
          // Focus comes back to Enlarge when the full-screen view closes, as after its press.
          enlarge.current?.focus();
          onEnlarge();
        }}
      >
        {props.children}
        {onEnlarge === undefined ? null : (
          <button
            ref={enlarge}
            type="button"
            className="icon-button icon-button--framed photos-sheet__enlarge"
            aria-label={v.enlarge}
            onClick={onEnlarge}
          >
            <ExpandIcon className="icon" />
          </button>
        )}
      </div>
      {can(-1) || can(1) || pager !== undefined ? (
        <div className="photos-sheet__pager">
          <button
            type="button"
            aria-label={v.previous}
            disabled={!can(-1)}
            onClick={() => turn(-1)}
          >
            ‹
          </button>
          <p aria-live="polite">{pager?.counter ?? v.counter(index + 1, count)}</p>
          <button
            type="button"
            aria-label={t.common.next}
            disabled={!can(1)}
            onClick={() => turn(1)}
          >
            ›
          </button>
        </div>
      ) : null}
      {edit === undefined ? null : (props.confirm ?? <EditButtons n={index + 1} {...edit} />)}
      {props.notice}
    </BottomSheet>
  );
}

/** The picked files of an input, which is then cleared so the same file can be picked again. */
function takeFiles(event: ChangeEvent<HTMLInputElement>): File[] {
  const picked = [...(event.target.files ?? [])];
  event.target.value = '';
  return picked;
}

/** Retake photo N and Remove side by side, then Add a photo across, with their file inputs. */
function EditButtons(props: Edit & { n: number }) {
  const { n, busy, full, onRetake, onDownload, onRemove, onAdd, accept } = props;
  const retake = useRef<HTMLInputElement>(null);
  const add = useRef<HTMLInputElement>(null);
  return (
    <div className="photos-sheet__actions">
      {onDownload === undefined ? (
        <button
          type="button"
          className="card-button"
          disabled={busy}
          onClick={() => retake.current?.click()}
        >
          {v.retake(n)}
        </button>
      ) : (
        <button type="button" className="card-button" onClick={onDownload}>
          {t.attachments.pdf.download}
        </button>
      )}
      <button
        type="button"
        className="card-button card-button--danger"
        disabled={busy}
        onClick={onRemove}
      >
        <TrashIcon className="icon" />
        {v.remove}
      </button>
      <button
        type="button"
        className="card-button photos-sheet__add"
        disabled={busy || full}
        onClick={() => add.current?.click()}
      >
        <PlusIcon className="icon" />
        {t.attachments.section.add}
      </button>
      <input
        ref={retake}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        data-testid="photo-retake-input"
        onChange={(event) => {
          const [file] = takeFiles(event);
          if (file !== undefined) onRetake(file);
        }}
      />
      <input
        ref={add}
        type="file"
        accept={accept ?? 'image/*'}
        multiple
        hidden
        data-testid="photo-sheet-add-input"
        onChange={(event) => {
          const picked = takeFiles(event);
          if (picked.length > 0) onAdd(picked);
        }}
      />
    </div>
  );
}
