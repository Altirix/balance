import type { ReactNode, Ref } from 'react';
import { createPortal } from 'react-dom';
import { CloseIcon } from './icons';
import type { ModalFocus } from './useModal';

interface BottomSheetProps {
  /** From `useModal`: the dialog's ref and keys. */
  modal: Pick<ModalFocus<HTMLElement>, 'rootRef' | 'onKeyDown'>;
  titleId: string;
  title: ReactNode;
  closeLabel: string;
  closeRef?: Ref<HTMLButtonElement>;
  /** Classes after `filter-sheet`. */
  className?: string;
  /** A save runs: a tap on the backdrop does not close the sheet. */
  busy?: boolean;
  onClose: () => void;
  children: ReactNode;
}

/** A modal bottom sheet: the backdrop, the handle, the title and ×, then the content. */
export function BottomSheet(props: BottomSheetProps) {
  return createPortal(
    <div
      className="filter-sheet-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget && props.busy !== true) props.onClose();
      }}
    >
      <div
        ref={props.modal.rootRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={props.titleId}
        className={
          props.className === undefined ? 'filter-sheet' : `filter-sheet ${props.className}`
        }
        onKeyDown={props.modal.onKeyDown}
      >
        <span className="filter-sheet__handle" aria-hidden="true" />
        <div className="filter-sheet__head">
          <h2 id={props.titleId} className="filter-sheet__title">
            {props.title}
          </h2>
          <button
            ref={props.closeRef}
            type="button"
            className="filter-sheet__close"
            aria-label={props.closeLabel}
            onClick={props.onClose}
          >
            <CloseIcon className="icon" />
          </button>
        </div>
        {props.children}
      </div>
    </div>,
    document.body,
  );
}
