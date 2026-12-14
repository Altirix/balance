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

/** A modal bottom sheet: the backdrop, the handle, the title and ×, then the content. */
export function BottomSheet(props: BottomSheetProps) {
  const look = props.look ?? 'filter';
  const base = `${look}-sheet`;
  const busy = props.busy === true;
  const sheet = (
    <div
      className={`${base}-backdrop`}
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
        className={props.className === undefined ? base : `${base} ${props.className}`}
        onKeyDown={props.modal.onKeyDown}
      >
        <span
          className={look === 'cat' ? 'cat-sheet__grab' : 'filter-sheet__handle'}
          aria-hidden="true"
        />
        <div className={`${base}__head`}>
          <h2 id={props.titleId} className={`${base}__title`}>
            {props.title}
          </h2>
          <button
            ref={props.closeRef}
            type="button"
            className={look === 'cat' ? 'icon-button' : 'filter-sheet__close'}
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
