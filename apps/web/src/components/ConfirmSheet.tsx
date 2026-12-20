import { useId, type ReactNode, type RefObject } from 'react';
import { notSaved, useSubmit } from './useSubmit';
import { t } from '../i18n';
import { BottomSheet } from './BottomSheet';
import { useModal } from './useModal';
import '../styles/delete-sheet.css';
import { Notice } from './Notice';

interface ConfirmSheetProps {
  title: string;
  closeLabel: string;
  /** What the step is about, in a card: a name, a line under it, and an amount on the right. */
  name?: string;
  /** The name in mono, as a code or a pair ("Ana → Ben"). */
  mono?: boolean;
  meta?: string;
  amount?: string;
  /** What happens, and what stays. */
  children: ReactNode;
  yes: string;
  yesIcon?: ReactNode;
  /** `danger` (default): the red button of a step that removes; `primary`: a step that goes on. */
  tone?: 'danger' | 'primary';
  /** False keeps the red button off, for example until the group name is typed. */
  ready?: boolean;
  /** The caller's own save is running (its form owns the busy state). */
  busy?: boolean;
  /** Shown when `onYes` throws; the sheet stays open. Left out when the caller shows failures. */
  failed?: string;
  onYes: () => void | Promise<void>;
  onClose: () => void;
  returnRef?: RefObject<HTMLElement | null>;
  /** True when the sheet must leave the page for document.body (a sheet inside a form). */
  portal?: boolean;
}

/**
 * The confirm sheet of a step that removes or hides something (board EditExpenseDelete), or
 * asks once before it goes on (board SettleUpOverConfirm): the thing in a card, what happens, and
 * one button, red unless `tone="primary"`. The × keeps everything as it was.
 */
export function ConfirmSheet(props: ConfirmSheetProps) {
  const uid = useId();
  const confirm = useSubmit(notSaved, () => async () => {
    await props.onYes();
  });
  const busy = confirm.busy || props.busy === true;
  const { rootRef, keepRef, onKeyDown } = useModal(props.onClose, busy, props.returnRef);

  return (
    <BottomSheet
      look="confirm"
      modal={{ rootRef, onKeyDown }}
      role="alertdialog"
      titleId={`${uid}-title`}
      title={props.title}
      describedBy={`${uid}-body`}
      closeLabel={props.closeLabel}
      closeRef={keepRef}
      busy={busy}
      portal={props.portal === true}
      onClose={props.onClose}
    >
      {props.name === undefined ? null : (
        <div className="delete-sheet__card">
          <span className="delete-sheet__text">
            <span
              className={
                props.mono === true
                  ? 'delete-sheet__name delete-sheet__name--mono'
                  : 'delete-sheet__name'
              }
            >
              {props.name}
            </span>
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
      <Notice tone="error" role="alert">
        {confirm.problem === null ? null : props.failed}
      </Notice>
      <button
        type="button"
        className={
          props.tone === 'primary'
            ? 'button button--block delete-sheet__yes'
            : 'button button--block button--danger delete-sheet__yes'
        }
        disabled={busy || props.ready === false}
        onClick={() => confirm.submit()}
      >
        {props.yesIcon}
        {busy ? t.common.saving : props.yes}
      </button>
    </BottomSheet>
  );
}
