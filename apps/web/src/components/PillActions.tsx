import type { ReactNode } from 'react';
import '../styles/pill-actions.css';

interface PillAction {
  label: ReactNode;
  /** Left out on the main action of a form: it is then the form's submit button. */
  onClick?: () => void;
  disabled?: boolean;
  /** Red: the way out removes something (Remove, Delete), or the main action deletes. */
  danger?: boolean;
  /** The button's name when the label alone does not say what it does ("Delete Rent"). */
  name?: string;
}

interface PillActionsProps {
  /** The main action, filling the rest of the row. */
  main: PillAction;
  /** The way out or a second step, at its own width before the main action (Clear, Remove, Keep it). */
  way?: PillAction | null;
}

/**
 * The 50px pill buttons that end a filter or edit sheet (boards CategoryBudget, CategoryEdit,
 * Filters): the way out at its own width, then the main action filling the row.
 */
export function PillActions({ main, way }: PillActionsProps) {
  const name = (base: string, action: PillAction) =>
    action.danger === true ? `${base} ${base}--danger` : base;
  return (
    <div className="pill-actions">
      {way === undefined || way === null ? null : (
        <button
          type="button"
          className={name('pill-actions__way', way)}
          disabled={way.disabled}
          aria-label={way.name}
          onClick={way.onClick}
        >
          {way.label}
        </button>
      )}
      <button
        type={main.onClick === undefined ? 'submit' : 'button'}
        className={name('pill-actions__main', main)}
        disabled={main.disabled}
        aria-label={main.name}
        onClick={main.onClick}
      >
        {main.label}
      </button>
    </div>
  );
}
