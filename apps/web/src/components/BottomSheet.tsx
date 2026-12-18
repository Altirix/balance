import { useContext, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { CloseIcon } from './icons';
import { ScreenBar } from './HeaderSlot';
import { t } from '../i18n';
import { SheetAsPage } from './SheetAsPage';
import type { ModalFocus } from './useModal';
import '../styles/sheet.css';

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
  /** A sheet that closes by its backdrop or a swipe: the × is there for screen readers only. */
  hideClose?: boolean;
  /** Classes after the look's own class. */
  className?: string;
  /** A save runs: the backdrop does not close the sheet, and the `cat` × is disabled. */
  busy?: boolean;
  /** False when the caller already renders the sheet in a portal or inside the page. */
  portal?: boolean;
  onClose: () => void;
  children: ReactNode;
}

/** Class names of each look: `cat` is the tall sheet with a fixed height (styles/sheet.css). */
const LOOKS = {
  filter: {
    backdrop: 'sheet-backdrop',
    sheet: 'sheet',
    close: 'sheet__close',
  },
  cat: {
    backdrop: 'sheet-backdrop sheet-backdrop--tall',
    sheet: 'sheet sheet--tall',
    close: 'icon-button',
  },
};

/**
 * A modal bottom sheet: the backdrop, the handle, the title and ×, then the content. Where it is
 * drawn as a page (`SheetAsPage`), the title goes to the screen's bar and Back closes it.
 */
export function BottomSheet(props: BottomSheetProps) {
  const asPage = useContext(SheetAsPage);
  const look = props.look ?? 'filter';
  const c = LOOKS[look];
  const busy = props.busy === true;
  // Drawn as a page: × and the title in the screen's bar, as PageHeader draws them in a panel.
  if (asPage)
    return (
      <section
        aria-labelledby={props.titleId}
        aria-describedby={props.describedBy}
        className={
          props.className === undefined ? 'sheet-page stack' : `sheet-page stack ${props.className}`
        }
      >
        <ScreenBar>
          <button
            type="button"
            className="icon-button icon-button--framed screen-bar__back"
            aria-label={t.common.close}
            disabled={busy}
            onClick={props.onClose}
          >
            <CloseIcon />
          </button>
          <h1 id={props.titleId} className="page-header__title">
            {props.title}
          </h1>
        </ScreenBar>
        {props.children}
      </section>
    );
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
        <span className="sheet__grab" aria-hidden="true" />
        <div className="sheet__head">
          <h2 id={props.titleId} className="sheet__title">
            {props.title}
          </h2>
          <button
            ref={props.closeRef}
            type="button"
            className={props.hideClose === true ? 'sr-only' : c.close}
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
