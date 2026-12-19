import { AddRow } from '../../components/Card';
import { CategoryRow } from '../../components/CategoryRow';
import { CloseIcon } from '../../components/icons';
import { useCategoryGroups } from '../../features/categories';
import { useExpenseScreenContext } from '../../features/expenses/state';
import { t } from '../../i18n';

const NO_CATEGORIES = { categories: {} };

/** The category a payment detail is for ('' for any), and the row that clears it. Rows of a card. */
export function UseForRows(props: {
  id: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const { id, value, onChange } = props;
  const h = t.members.handles;
  // The group's categories, read here rather than passed down through the payment sheet.
  const state = useExpenseScreenContext()?.state ?? NO_CATEGORIES;
  const groups = useCategoryGroups(state, value);
  return (
    <>
      <CategoryRow
        id={id}
        legend={h.useFor}
        categoryId={value}
        state={state}
        groups={groups}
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
