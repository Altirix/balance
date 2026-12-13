import { ChevronRightIcon } from '../../components/icons';

interface AccountRowProps {
  label: string;
  hint: string;
  onClick: () => void;
  disabled?: boolean;
}

/** One action row of the account screen: a label, a hint under it, and a chevron. */
export function AccountRow({ label, hint, onClick, disabled = false }: AccountRowProps) {
  return (
    <li>
      <button type="button" className="account-row" disabled={disabled} onClick={onClick}>
        <span className="account-row__text">
          <span className="account-row__label">{label}</span>
          <span className="account-row__hint">{hint}</span>
        </span>
        <ChevronRightIcon className="icon account-row__chevron" />
      </button>
    </li>
  );
}
