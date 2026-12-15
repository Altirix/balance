import { useId, useRef, type ChangeEvent, type KeyboardEvent, type ReactNode } from 'react';
import { t } from '../i18n';
import { BottomSheet } from './BottomSheet';
import { PlusIcon, TrashIcon } from './icons';
import { useModal } from './useModal';
import '../styles/photos-sheet.css';

const v = t.attachments.viewer;

/** How far a finger moves sideways, in px, before it turns the page. */
const SWIPE_PX = 40;

interface Edit {
  busy: boolean;
  /** No room for another photo. */
  full: boolean;
  onRetake: (file: File) => void;
  onRemove: () => void;
  onAdd: (files: File[]) => void;
}

interface PhotosSheetProps {
  count: number;
  /** The photo that shows, from 0. */
  index: number;
  onIndex: (index: number) => void;
  /** The page: the picture of the photo at `index`. */
  children: ReactNode;
  /** Shown in place of the buttons, such as "Remove this photo?" with its answers. */
  confirm?: ReactNode;
  /** Under the buttons: why the last change did not work. */
  notice?: ReactNode;
  /** Leave out to show the photos only (the demo group). */
  edit?: Edit;
  onClose: () => void;
}

/**
 * The Photos sheet (boards ExpensePhotos, ScanItemsPhotos): one photo per page, "‹ 1 of 2 ›",
 * a swipe or the arrow keys to turn, then Retake photo N, Remove and Add a photo. On a phone it
 * closes with a swipe down or the backdrop, so the × is kept for screen readers only.
 */
export function PhotosSheet(props: PhotosSheetProps) {
  const { count, index, edit } = props;
  const uid = useId();
  const modal = useModal(props.onClose, false);
  const swipeFrom = useRef<number | null>(null);

  const go = (next: number) => {
    if (next >= 0 && next < count) props.onIndex(next);
  };
  const turns: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1 };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const turn = turns[event.key];
    if (turn === undefined) return modal.onKeyDown(event);
    event.preventDefault();
    go(index + turn);
  };

  return (
    <BottomSheet
      look="cat"
      modal={{ rootRef: modal.rootRef, onKeyDown }}
      titleId={`${uid}-title`}
      title={t.attachments.section.title}
      closeLabel={t.common.done}
      closeRef={modal.keepRef}
      hideClose
      className="photos-sheet"
      onClose={props.onClose}
    >
      <div
        className="photos-sheet__page"
        onPointerDown={(event) => (swipeFrom.current = event.clientX)}
        onPointerUp={(event) => {
          const moved = event.clientX - (swipeFrom.current ?? event.clientX);
          swipeFrom.current = null;
          if (Math.abs(moved) >= SWIPE_PX) go(index - Math.sign(moved));
        }}
      >
        {props.children}
      </div>
      {count > 1 ? (
        <div className="photos-sheet__pager">
          <button
            type="button"
            aria-label={v.previous}
            disabled={index === 0}
            onClick={() => go(index - 1)}
          >
            ‹
          </button>
          <p aria-live="polite">{v.counter(index + 1, count)}</p>
          <button
            type="button"
            aria-label={t.common.next}
            disabled={index === count - 1}
            onClick={() => go(index + 1)}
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
function EditButtons({ n, busy, full, onRetake, onRemove, onAdd }: Edit & { n: number }) {
  const retake = useRef<HTMLInputElement>(null);
  const add = useRef<HTMLInputElement>(null);
  return (
    <div className="photos-sheet__actions">
      <button
        type="button"
        className="card-button"
        disabled={busy}
        onClick={() => retake.current?.click()}
      >
        {v.retake(n)}
      </button>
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
        accept="image/*"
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
