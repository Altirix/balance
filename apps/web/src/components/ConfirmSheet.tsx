import { useId, useState, type ReactNode, type RefObject } from 'react';
import { t } from '../i18n';
import { BottomSheet } from './BottomSheet';
import { useModal } from './useModal';
import '../styles/delete-sheet.css';

interface ConfirmSheetProps {
  title: string;
  closeLabel: string;
  /** What the step is about, in a card: a name, a line under it, and an amount on the right. */
  name?: string;
  meta?: string;
  amount?: string;
  /** What happens, and what stays. */
  children: ReactNode;
  yes: string;
  yesIcon?: ReactNode;
  /** False keeps the red button off, for example until the group name is typed. */
  ready?: boolean;
  /** Shown when `onYes` throws; the sheet stays open. */
  failed: string;
  onYes: () => Promise<void>;
  onClose: () => void;
  returnRef?: RefObject<HTMLElement | null>;
}

/**
 * The confirm sheet of a step that removes or hides something (board EditExpenseDelete): the
 * thing in a card, what happens, and one red button. The × keeps everything as it was.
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
      portal={false}
      onClose={props.onClose}
    >
      {props.name === undefined ? null : (
        <div className="delete-sheet__card">
          <span className="delete-sheet__text">
            <span className="delete-sheet__name">{props.name}</span>
            {props.meta === undefined ? null : (
              <span className="delete-sheet__meta">{props.meta}</span>
            )}
          </span>
          {props.amount === undefined ? null : (
            <span className="delete-sheet__amount">{props.amount}</span>
          )}
        </div>
      )}
      <div id={`${uid}-body`} className="delete-sheet__body">
        {props.children}
      </div>
      {failed ? (
        <p role="alert" className="notice notice--error">
          {props.failed}
        </p>
      ) : null}
      <button
        type="button"
        className="button button--block button--danger delete-sheet__yes"
        disabled={busy || props.ready === false}
        onClick={() => void yes()}
      >
        {props.yesIcon}
        {busy ? t.common.saving : props.yes}
      </button>
    </BottomSheet>
  );
}
