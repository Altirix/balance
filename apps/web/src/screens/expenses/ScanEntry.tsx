import { Link, useLocation } from '../../app/router';
import { ScanIcon } from '../../components/icons';
import { parkForm, type ExpenseForm } from '../../features/expenses/form-draft';
import { originState } from '../../features/navigation/up';
import { SCAN_ROUTE } from '../../features/scan/constants';
import { t } from '../../i18n';

/**
 * Scan from the form: the "Scan" pill in the header, or the "Scan the receipt" row on the Items
 * tab (board AddExpenseItemsNew). Both keep the form as typed, to come back to.
 */
export function ScanEntry(props: { groupId: string; form: ExpenseForm; row?: boolean }) {
  const location = useLocation();
  // The scan merges the form it was opened from: this entry names it.
  const state = { ...originState(location), parkedKey: location.key };
  const park = () => parkForm(location.key, props.groupId, props.form);
  if (props.row === true) {
    return (
      <Link className="add-row" to={SCAN_ROUTE} state={state} onClick={park}>
        <ScanIcon className="icon" />
        {t.sheets.items.scan}
      </Link>
    );
  }
  return (
    <>
      <Link
        className="page-header__pill"
        to={SCAN_ROUTE}
        state={state}
        aria-label={t.common.scanReceipt}
        aria-describedby="scan-entry-hint"
        onClick={park}
      >
        <ScanIcon className="icon" />
        {t.expenses.scanEntry.pill}
      </Link>
      <span id="scan-entry-hint" className="sr-only">
        {t.expenses.scanEntry.hint}
      </span>
    </>
  );
}

/** On the form of a scan, the pill goes back to its Scanned receipt. */
export function ScanBackPill({ onBack }: { onBack: () => void }) {
  return (
    <button type="button" className="page-header__pill" onClick={onBack}>
      <ScanIcon className="icon" />
      {t.expenses.scanEntry.pill}
    </button>
  );
}
