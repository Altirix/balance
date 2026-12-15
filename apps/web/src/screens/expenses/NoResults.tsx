import { t } from '../../i18n';
import { SearchIcon } from '../../components/icons';
import type { NoResults as NoResultsText } from '../../features/expenses/query';
import { EmptyState } from '../../components/EmptyState';

interface NoResultsProps {
  says: NoResultsText;
  /** The "Filter instead?" card shows above: one quiet line instead (board SearchBOver). */
  offered: boolean;
  onClear: () => void;
}

/**
 * The list when nothing matches (boards ExpensesNoResults, ExpensesSearchMistakes, SearchBOver):
 * a search tile, "Nothing matches", what the search looked for or what is wrong, and a link-style
 * button that clears the search.
 */
export function NoResults({ says, offered, onClear }: NoResultsProps) {
  const e = t.search.empty;
  if (offered && says.kind === 'text') {
    return (
      <>
        <p className="expense-list__count" role="status">
          {t.expenses.list.resultCount(0)}
        </p>
        <p className="expense-empty__line">{says.text}</p>
      </>
    );
  }
  return (
    <EmptyState
      icon={<SearchIcon className="icon" />}
      title={e.title}
      text={says.text}
      action={
        <button type="button" className="button button--secondary" onClick={onClear}>
          {e.clear}
        </button>
      }
    />
  );
}
