import { AddRow } from '../../components/Card';
import { CategoryRow } from '../../components/CategoryRow';
import { CloseIcon } from '../../components/icons';
import { useExpenseScreenContext } from '../../features/expenses/state';
import { t } from '../../i18n';

interface UseForRowsProps {
  id: string;
  /** A category id, or '' for any payment. */
  value: string;
  onChange: (value: string) => void;
}

const NO_CATEGORIES = { categories: {} };

/**
 * The category a payment detail is for, and the row that clears it: Pay suggests the detail when
 * that category holds most of what is owed. Rows of a card.
 */
export function UseForRows({ id, value, onChange }: UseForRowsProps) {
  const h = t.members.handles;
  // The group's categories, read here rather than passed down through the payment sheet.
  const state = useExpenseScreenContext()?.state ?? NO_CATEGORIES;
  return (
    <>
      <CategoryRow
        id={id}
        legend={h.useFor}
        categoryId={value}
        state={state}
        empty={h.useForNone}
        onCategory={onChange}
      />
      {value === '' ? null : (
        <li className="split-line">
          <AddRow Icon={CloseIcon} label={h.clearUseFor} onClick={() => onChange('')} />
        </li>
      )}
    </>
  );
}
