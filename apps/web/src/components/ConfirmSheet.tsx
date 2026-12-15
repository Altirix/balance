import { useId, useState, type ReactNode, type RefObject } from 'react';
import { t } from '../i18n';
import { BottomSheet } from './BottomSheet';
import { TrashIcon } from './icons';
import { useModal } from './useModal';
import '../styles/category-sheet.css';
import '../styles/delete-sheet.css';

interface ConfirmSheetProps {
  /** The sheet title: "Delete this preset?". */
  title: string;
  /** What goes: its name, and a short muted line under it. */
  name: string;
  meta?: ReactNode;
  /** What the delete does and what stays. */
  body: ReactNode;
  /** The red button: "Delete preset". */
  yes: string;
  /** The × of the sheet: keeps the thing. */
  closeLabel: string;
  /** Runs the delete. A throw shows "not saved" and keeps the sheet open. */
  onYes: () => Promise<void>;
  returnRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}

/**
 * A delete confirm in the look of the Delete expense sheet (board EditExpenseDelete): the thing as
 * a card, what the delete does, and one red button. The × keeps it.
 */
export function ConfirmSheet(props: ConfirmSheetProps) {
  const uid = useId();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const { rootRef, keepRef, onKeyDown } = useModal(props.onClose, busy, props.returnRef);

  async function yes() {
    setBusy(true);
    setFailed(false);
    try {
      await props.onYes();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <BottomSheet
      look="cat"
      modal={{ rootRef, onKeyDown }}
      role="alertdialog"
      titleId={`${uid}-title`}
      title={props.title}
      describedBy={`${uid}-body`}
      closeLabel={props.closeLabel}
      closeRef={keepRef}
      className="delete-sheet"
      busy={busy}
      onClose={props.onClose}
    >
      <div className="delete-sheet__card">
        <span className="delete-sheet__text">
          <span className="delete-sheet__name">{props.name}</span>
          {props.meta === undefined ? null : (
            <span className="delete-sheet__meta">{props.meta}</span>
          )}
        </span>
      </div>
      <p id={`${uid}-body`} className="delete-sheet__body">
        {props.body}
      </p>
      {failed ? (
        <p role="alert" className="notice notice--error">
          {t.common.changeNotSaved}
        </p>
      ) : null}
      <button
        type="button"
        className="button button--block button--danger delete-sheet__yes"
        disabled={busy}
        onClick={() => void yes()}
      >
        <TrashIcon className="icon" />
        {props.yes}
      </button>
    </BottomSheet>
  );
}
