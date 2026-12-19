import type { ReactNode } from 'react';

interface Action {
  label: ReactNode;
  /** Left out on the main action of a form: it is then the form's submit button. */
  onClick?: () => void;
  disabled?: boolean;
}

interface SheetActionsProps {
  primary: Action & { danger?: boolean };
  /** Cancel, Back or Not now, after the main action. */
  secondary?: Action & { autoFocus?: boolean };
}

/** The buttons at the end of a sheet, card or form: the main action, then the way out. */
export function SheetActions({ primary, secondary }: SheetActionsProps) {
  return (
    <div className="button-row">
      <button
        type={primary.onClick === undefined ? 'submit' : 'button'}
        className={primary.danger === true ? 'button button--danger' : 'button'}
        disabled={primary.disabled}
        onClick={primary.onClick}
      >
        {primary.label}
      </button>
      {secondary === undefined ? null : (
        <button
          type="button"
          className="button button--secondary"
          disabled={secondary.disabled}
          autoFocus={secondary.autoFocus}
          onClick={secondary.onClick}
        >
          {secondary.label}
        </button>
      )}
    </div>
  );
}
