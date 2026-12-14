import type { ReactNode, Ref } from 'react';
import { createPortal } from 'react-dom';
import { CloseIcon } from './icons';
import type { ModalFocus } from './useModal';

interface BottomSheetProps {
  /** From `useModal`: the dialog's ref and keys. */
  modal: Pick<ModalFocus<HTMLElement>, 'rootRef' | 'onKeyDown'>;
  /** `filter`: the sheets of the filter row and the date sheets; `cat`: the category sheet look. */
  look?: 'filter' | 'cat';
  /** `alertdialog` for a sheet that confirms a delete or an overpayment. */
  role?: 'dialog' | 'alertdialog';
  titleId: string;
  title: ReactNode;
  describedBy?: string;
  closeLabel: string;
  closeRef?: Ref<HTMLButtonElement>;
  /** Classes after the look's own class. */
  className?: string;
  /** A save runs: the backdrop does not close the sheet, and the `cat` × is disabled. */
  busy?: boolean;
  /** False when the caller already renders the sheet in a portal or inside the page. */
  portal?: boolean;
  onClose: () => void;
  children: ReactNode;
}

/** Class names of each look. */
const LOOKS = {
  filter: {
    backdrop: 'filter-sheet-backdrop',
    sheet: 'filter-sheet',
    grab: 'filter-sheet__handle',
    head: 'filter-sheet__head',
    title: 'filter-sheet__title',
    close: 'filter-sheet__close',
  },
  cat: {
    backdrop: 'cat-sheet-backdrop',
    sheet: 'cat-sheet',
    grab: 'cat-sheet__grab',
    head: 'cat-sheet__head',
    title: 'cat-sheet__title',
    close: 'icon-button',
  },
};

/** A modal bottom sheet: the backdrop, the handle, the title and ×, then the content. */
export function BottomSheet(props: BottomSheetProps) {
  const look = props.look ?? 'filter';
  const c = LOOKS[look];
  const busy = props.busy === true;
  const sheet = (
    <div
      className={c.backdrop}
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) props.onClose();
      }}
    >
      <div
        ref={props.modal.rootRef}
        role={props.role ?? 'dialog'}
        aria-modal="true"
        aria-labelledby={props.titleId}
        aria-describedby={props.describedBy}
        className={props.className === undefined ? c.sheet : `${c.sheet} ${props.className}`}
        onKeyDown={props.modal.onKeyDown}
      >
        <span className={c.grab} aria-hidden="true" />
        <div className={c.head}>
          <h2 id={props.titleId} className={c.title}>
            {props.title}
          </h2>
          <button
            ref={props.closeRef}
            type="button"
            className={c.close}
            aria-label={props.closeLabel}
            disabled={look === 'cat' && busy}
            onClick={props.onClose}
          >
            <CloseIcon className="icon" />
          </button>
        </div>
        {props.children}
      </div>
    </div>
  );
  return props.portal === false ? sheet : createPortal(sheet, document.body);
}
